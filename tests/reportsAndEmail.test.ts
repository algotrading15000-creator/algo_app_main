import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaperStore } from '../server/db/paperStore.ts';
import { PaperBroker } from '../server/paper/paperBroker.ts';
import { EmailService, type EmailSendRequest } from '../server/reports/emailService.ts';
import { ReportService } from '../server/reports/scheduler.ts';
import { istDateTimeToUtcMs } from '../src/shared/time.ts';

const tempDirs: string[] = [];

function setupReportEnv(opts?: {
  nowUtc?: number;
  dataSource?: 'ANGEL';
  holidays?: Set<string>;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-report-test-'));
  tempDirs.push(dir);
  const reportsDir = path.join(dir, 'reports');
  const store = new PaperStore(path.join(dir, 'test.sqlite'));
  let nowUtc = opts?.nowUtc ?? istDateTimeToUtcMs('2026-12-11', 15, 50); // Friday 3:50 PM IST
  const sentEmails: EmailSendRequest[] = [];

  process.env.RESEND_API_KEY = 're_test_mock_key_12345';
  process.env.REPORT_FROM_EMAIL = 'reports@example.com';

  const mockSender = vi.fn(async (req: EmailSendRequest) => {
    sentEmails.push(req);
    return { id: `mock-email-${sentEmails.length}` };
  });

  const broker = new PaperBroker({
    store,
    getDataSource: () => opts?.dataSource ?? 'ANGEL',
    getHolidayDates: () => opts?.holidays ?? new Set<string>(),
    now: () => nowUtc,
  });

  const reportService = new ReportService({
    store,
    broker,
    reportsDir,
    emailService: new EmailService(mockSender),
    getHolidayDates: () => opts?.holidays ?? new Set<string>(),
    getDataSource: () => opts?.dataSource ?? 'ANGEL',
    getFeedHealth: () => ({
      dataSource: opts?.dataSource ?? 'ANGEL',
      wsConnected: false,
      lastTickUtc: nowUtc,
      gapCount: 0,
      statusMessage: 'Test status',
    }),
    now: () => nowUtc,
  });

  return {
    dir,
    reportsDir,
    store,
    reportService,
    mockSender,
    sentEmails,
    setNow: (utc: number) => {
      nowUtc = utc;
    },
  };
}

afterEach(() => {
  delete process.env.RESEND_API_KEY;
  delete process.env.REPORT_FROM_EMAIL;
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Daily PDF Report & Resend Email Scheduler', () => {
  it('generates a non-empty PDF file containing required report sections', async () => {
    const { store, reportService } = setupReportEnv({ dataSource: 'ANGEL' });
    const { entry } = await reportService.generateReport('2026-12-11', 'manual');

    expect(entry.fileName).toBe('AlgoQuant-Daily-Report-2026-12-11.pdf');
    expect(fs.existsSync(entry.filePath)).toBe(true);

    const bytes = fs.readFileSync(entry.filePath);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    store.close();
  });

  it('sends once via mocked Resend and prevents duplicate scheduled sends for the same date', async () => {
    const { store, reportService, sentEmails } = setupReportEnv({
      nowUtc: istDateTimeToUtcMs('2026-12-11', 15, 50), // Friday
    });

    store.saveEmailSettings({
      enabled: true,
      recipients: ['trader@example.com'],
      sendTimeIst: '15:45',
    });

    const first = await reportService.runScheduledForToday();
    expect(first.skipped).toBe(false);
    expect(sentEmails.length).toBe(1);
    expect(sentEmails[0].subject).toBe('AlgoQuant daily report, 11 Dec 2026');
    expect(sentEmails[0].attachment?.filename).toBe('AlgoQuant-Daily-Report-2026-12-11.pdf');
    expect(sentEmails[0].html).toContain('Risk events');

    const second = await reportService.runScheduledForToday();
    expect(second.skipped).toBe(true);
    expect(sentEmails.length).toBe(1);
    store.close();
  });

  it('skips scheduled sends on weekends and NSE holidays', async () => {
    // Saturday
    const sat = setupReportEnv({
      nowUtc: istDateTimeToUtcMs('2026-12-12', 15, 50),
    });
    sat.store.saveEmailSettings({
      enabled: true,
      recipients: ['trader@example.com'],
      sendTimeIst: '15:45',
    });
    const satRes = await sat.reportService.runScheduledForToday();
    expect(satRes.skipped).toBe(true);
    expect(sat.sentEmails.length).toBe(0);
    sat.store.close();

    // Weekday holiday
    const hol = setupReportEnv({
      nowUtc: istDateTimeToUtcMs('2026-12-11', 15, 50),
      holidays: new Set(['2026-12-11']),
    });
    hol.store.saveEmailSettings({
      enabled: true,
      recipients: ['trader@example.com'],
      sendTimeIst: '15:45',
    });
    const holRes = await hol.reportService.runScheduledForToday();
    expect(holRes.skipped).toBe(true);
    expect(hol.sentEmails.length).toBe(0);
    hol.store.close();
  });
});
