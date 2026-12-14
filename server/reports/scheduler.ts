import cron, { type ScheduledTask } from 'node-cron';
import type { ReportLogEntry, ReportsStatusResponse } from '../../src/shared/paperTypes.ts';
import type { DataSource } from '../../src/shared/types.ts';
import {
  formatISTDate,
  getISTParts,
  getSessionBoundsUtc,
  isTradingDayIST,
  istDateTimeToUtcMs,
} from '../../src/shared/time.ts';
import { getResendConfig } from '../config.ts';
import { PaperStore } from '../db/paperStore.ts';
import { PaperBroker } from '../paper/paperBroker.ts';
import { logger } from '../logger.ts';
import {
  generateDailyPdfReport,
  type DailyReportFeedHealth,
  type DailyReportPayload,
} from './pdfReport.ts';
import { EmailService } from './emailService.ts';

export interface ReportServiceDeps {
  store: PaperStore;
  broker: PaperBroker;
  reportsDir: string;
  emailService?: EmailService;
  getHolidayDates: () => Set<string>;
  getDataSource: () => DataSource;
  getFeedHealth: () => DailyReportFeedHealth;
  now?: () => number;
}

function parseClockMinutes(hhmm: string): number {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 15 * 60 + 45;
  return Math.max(0, Math.min(23, Number(m[1]))) * 60 + Math.max(0, Math.min(59, Number(m[2])));
}

function clockToCron(hhmm: string): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  const hour = m ? Math.max(0, Math.min(23, Number(m[1]))) : 15;
  const minute = m ? Math.max(0, Math.min(59, Number(m[2]))) : 45;
  return `${minute} ${hour} * * *`;
}

export class ReportService {
  private readonly store: PaperStore;
  private readonly broker: PaperBroker;
  private readonly reportsDir: string;
  private readonly emailService: EmailService;
  private readonly getHolidayDates: () => Set<string>;
  private readonly getDataSource: () => DataSource;
  private readonly getFeedHealth: () => DailyReportFeedHealth;
  private readonly nowFn: () => number;
  private task: ScheduledTask | null = null;
  private inFlight = false;

  constructor(deps: ReportServiceDeps) {
    this.store = deps.store;
    this.broker = deps.broker;
    this.reportsDir = deps.reportsDir;
    this.emailService = deps.emailService ?? new EmailService();
    this.getHolidayDates = deps.getHolidayDates;
    this.getDataSource = deps.getDataSource;
    this.getFeedHealth = deps.getFeedHealth;
    this.nowFn = deps.now ?? (() => Date.now());
  }

  start(): void {
    this.reschedule();
  }

  stop(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }

  reschedule(): void {
    this.stop();
    const emailSettings = this.store.getEmailSettings();
    const expr = clockToCron(emailSettings.sendTimeIst);
    this.task = cron.schedule(
      expr,
      () => {
        this.runScheduledForToday().catch((err) => {
          logger.error('reports', `Scheduled report failed: ${(err as Error).message}`);
        });
      },
      { timezone: 'Asia/Kolkata' }
    );
    logger.info(
      'reports',
      `Daily PDF report cron scheduled at ${emailSettings.sendTimeIst} IST (${expr}, Asia/Kolkata).`
    );
  }

  private async buildPayload(dateIst: string): Promise<DailyReportPayload> {
    const nowUtc = this.nowFn();

    const summary = await this.broker.getFunds();
    const accountId = summary.account.id;
    const dayStartUtc = istDateTimeToUtcMs(dateIst, 0, 0, 0, 0);
    const dayEndUtc = istDateTimeToUtcMs(dateIst, 23, 59, 59, 999);
    const trades = this.store.getTrades(accountId, { fromUtc: dayStartUtc, toUtc: dayEndUtc });
    const openPositions = await this.broker.getPositions();
    const riskEvents = this.store.getRiskEventsByDate(dateIst);
    const equitySnapshots = this.store.getEquitySnapshotsForDate(accountId, dateIst);

    const dayRealizedPnl = trades.reduce((sum, t) => sum + t.netPnl, 0);
    const dayCharges = trades.reduce((sum, t) => sum + t.totalCharges, 0);
    const dayUnrealizedPnl =
      dateIst === formatISTDate(nowUtc)
        ? summary.unrealizedPnl
        : equitySnapshots.length > 0
          ? equitySnapshots[equitySnapshots.length - 1].unrealizedPnl
          : 0;

    const dayPnl = dayRealizedPnl + dayUnrealizedPnl;
    const closingEquity = summary.equity;
    const dayStartingEquity =
      equitySnapshots.length > 0
        ? equitySnapshots[0].equity
        : Math.max(1, closingEquity - dayPnl);
    const dayPnlPct = dayStartingEquity > 0 ? (dayPnl / dayStartingEquity) * 100 : 0;

    const feedHealth = this.getFeedHealth();
    // Keep session bounds referenced for consistency check
    void getSessionBoundsUtc(dateIst);

    const overrideCount = riskEvents.filter((ev) => ev.eventType === 'OVERRIDE').length;
    const hasOverride = overrideCount > 0;

    return {
      dateIst,
      generatedAtUtc: nowUtc,
      summary,
      dayStartingEquity,
      closingEquity,
      dayPnl,
      dayPnlPct,
      dayRealizedPnl,
      dayUnrealizedPnl,
      dayCharges,
      trades,
      openPositions,
      riskEvents,
      overrideCount,
      hasOverride,
      equitySnapshots,
      feedHealth,
    };
  }

  async generateReport(
    dateIst: string,
    mode: 'scheduled' | 'manual' = 'manual'
  ): Promise<{ entry: ReportLogEntry; payload: DailyReportPayload; winRatePct: number }> {
    const payload = await this.buildPayload(dateIst);
    const { fileName, filePath, stats } = await generateDailyPdfReport(payload, this.reportsDir);
    const existing = this.store.getReportLog(dateIst);

    const entry: ReportLogEntry = {
      dateIst,
      fileName,
      filePath,
      generatedAtUtc: payload.generatedAtUtc,
      sentAtUtc: existing?.sentAtUtc ?? null,
      sendStatus: existing?.sentAtUtc ? 'sent' : 'generated',
      sendError: existing?.sentAtUtc ? null : existing?.sendError ?? null,
      recipients: existing?.recipients ?? this.store.getEmailSettings().recipients,
      mode,
      fileExists: true,
    };

    this.store.upsertReportLog(entry);
    return { entry, payload, winRatePct: stats.winRatePct };
  }

  async sendReport(
    dateIst: string,
    mode: 'scheduled' | 'manual' = 'manual',
    overrideRecipients?: string[]
  ): Promise<{ entry: ReportLogEntry; skipped: boolean; reason?: string }> {
    if (this.inFlight && mode === 'scheduled') {
      return {
        entry: this.store.getReportLog(dateIst)!,
        skipped: true,
        reason: 'Report job already running.',
      };
    }

    // Duplicate-send guard for scheduled sends
    if (mode === 'scheduled') {
      const existing = this.store.getReportLog(dateIst);
      if (existing?.sentAtUtc) {
        return {
          entry: existing,
          skipped: true,
          reason: `Scheduled report for ${dateIst} was already sent.`,
        };
      }
    }

    const emailSettings = this.store.getEmailSettings();
    const recipients = overrideRecipients?.length ? overrideRecipients : emailSettings.recipients;

    this.inFlight = true;
    try {
      const { entry, payload, winRatePct } = await this.generateReport(dateIst, mode);
      if (recipients.length === 0) {
        const msg = 'No recipients configured for report email.';
        this.store.saveEmailSettings({
          lastSendStatus: 'failed',
          lastSendError: msg,
        });
        const updated: ReportLogEntry = {
          ...entry,
          sendStatus: 'failed',
          sendError: msg,
          recipients: [],
        };
        this.store.upsertReportLog(updated);
        return { entry: updated, skipped: false, reason: msg };
      }

      await this.emailService.sendDailyReportEmail({
        dateIst,
        recipients,
        pdfPath: entry.filePath,
        pdfFileName: entry.fileName,
        dayPnl: payload.dayPnl,
        dayPnlPct: payload.dayPnlPct,
        tradeCount: payload.trades.length,
        winRatePct,
        closingEquity: payload.closingEquity,
        riskEvents: payload.riskEvents,
        hasOverride: payload.hasOverride,
      });

      const sentAtUtc = this.nowFn();
      const sentEntry: ReportLogEntry = {
        ...entry,
        sentAtUtc,
        sendStatus: 'sent',
        sendError: null,
        recipients,
      };
      this.store.upsertReportLog(sentEntry);
      this.store.saveEmailSettings({
        lastSendStatus: 'sent',
        lastSendError: null,
        lastSentAtUtc: sentAtUtc,
      });

      return { entry: sentEntry, skipped: false };
    } catch (err) {
      const message = (err as Error).message || 'Failed to send daily report email.';
      const existing = this.store.getReportLog(dateIst);
      const failedEntry: ReportLogEntry = existing
        ? {
            ...existing,
            sendStatus: existing.sentAtUtc ? 'sent' : 'failed',
            sendError: message,
            recipients,
          }
        : {
            dateIst,
            fileName: `AlgoQuant-Daily-Report-${dateIst}.pdf`,
            filePath: '',
            generatedAtUtc: this.nowFn(),
            sentAtUtc: null,
            sendStatus: 'failed',
            sendError: message,
            recipients,
            mode,
            fileExists: false,
          };
      this.store.upsertReportLog(failedEntry);
      this.store.saveEmailSettings({
        lastSendStatus: 'failed',
        lastSendError: message,
      });
      throw err;
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Executes the scheduled report for the current IST timestamp ONLY if:
   * - email is enabled
   * - today is an NSE trading day (skips weekends & holidays)
   * - report for today has not already been sent
   */
  async runScheduledForToday(): Promise<{ skipped: boolean; reason?: string }> {
    const nowUtc = this.nowFn();
    const emailSettings = this.store.getEmailSettings();
    if (!emailSettings.enabled) {
      return { skipped: true, reason: 'Scheduled email reports are disabled.' };
    }

    const holidays = this.getHolidayDates();
    if (!isTradingDayIST(nowUtc, holidays)) {
      return { skipped: true, reason: 'Skipped: today is a weekend or NSE market holiday.' };
    }

    const dateIst = formatISTDate(nowUtc);
    const existing = this.store.getReportLog(dateIst);
    if (existing?.sentAtUtc) {
      return { skipped: true, reason: `Skipped: report for ${dateIst} already sent.` };
    }

    const result = await this.sendReport(dateIst, 'scheduled');
    return { skipped: result.skipped, reason: result.reason };
  }

  async sendTestEmail(recipients?: string[]): Promise<{ ok: true; id: string }> {
    const list =
      recipients && recipients.length > 0 ? recipients : this.store.getEmailSettings().recipients;
    try {
      const res = await this.emailService.sendTestEmail(list);
      this.store.saveEmailSettings({
        lastSendStatus: 'sent',
        lastSendError: null,
        lastSentAtUtc: this.nowFn(),
      });
      return { ok: true, id: res.id };
    } catch (err) {
      this.store.saveEmailSettings({
        lastSendStatus: 'failed',
        lastSendError: (err as Error).message,
      });
      throw err;
    }
  }

  checkMissedReportToday(): boolean {
    const nowUtc = this.nowFn();
    const holidays = this.getHolidayDates();
    if (!isTradingDayIST(nowUtc, holidays)) return false;

    const emailSettings = this.store.getEmailSettings();
    const scheduledMins = parseClockMinutes(emailSettings.sendTimeIst);
    const nowMins = getISTParts(nowUtc).minutesOfDay;
    if (nowMins < scheduledMins) return false;

    const dateIst = formatISTDate(nowUtc);
    const existing = this.store.getReportLog(dateIst);
    return !existing?.sentAtUtc;
  }

  getStatus(): ReportsStatusResponse {
    const resend = getResendConfig();
    const emailSettings = this.store.getEmailSettings();
    return {
      reports: this.store.listReportLogs(),
      missedReportToday: this.checkMissedReportToday(),
      todayDateIst: formatISTDate(this.nowFn()),
      scheduledSendTimeIst: emailSettings.sendTimeIst,
      emailEnabled: emailSettings.enabled,
      resendConfigured: resend.apiKeyConfigured && resend.fromEmailConfigured,
    };
  }
}
