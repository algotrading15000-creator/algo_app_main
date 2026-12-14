import fs from 'fs';
import { Resend } from 'resend';
import {
  formatDateKeyIST,
  formatINR,
  formatPercent,
  formatSignedINR,
  formatTimeIST,
} from '../../src/shared/format.ts';
import type { RiskEventRecord } from '../../src/shared/paperTypes.ts';
import { getResendConfig } from '../config.ts';

export interface EmailSendRequest {
  to: string[];
  subject: string;
  html: string;
  attachment?: {
    filename: string;
    content: Buffer;
  };
}

export interface EmailSendResult {
  id: string;
}

export type EmailSenderFn = (
  req: EmailSendRequest,
  config: { apiKey: string; fromEmail: string }
) => Promise<EmailSendResult>;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildDailyReportSubject(dateIst: string): string {
  return `AlgoQuant daily report, ${formatDateKeyIST(dateIst)}`;
}

export function buildDailyReportEmailHtml(params: {
  dateIst: string;
  dayPnl: number;
  dayPnlPct: number;
  tradeCount: number;
  winRatePct: number;
  closingEquity: number;
  riskEvents?: RiskEventRecord[];
  hasOverride?: boolean;
}): string {
  const pnlColor = params.dayPnl >= 0 ? '#059669' : '#dc2626';
  const events = params.riskEvents ?? [];
  const overrideCount = events.filter((e) => e.eventType === 'OVERRIDE').length;
  const hasOverride = params.hasOverride ?? overrideCount > 0;
  const overrideBanner = hasOverride
    ? `<div style="background:#7f1d1d;border:1px solid #dc2626;color:#fecaca;padding:10px 14px;border-radius:6px;font-weight:700;font-size:12px;margin-bottom:16px;">RISK OVERRIDE DAY — Circuit breaker overridden ${escapeHtml(String(Math.max(1, overrideCount)))} time${overrideCount === 1 ? '' : 's'} today</div>`
    : '';

  const riskRowsHtml =
    events.length === 0
      ? `<p style="margin:6px 0 0 0;font-size:12px;color:#787b86;">No locks, overrides, or risk events recorded.</p>`
      : `<ul style="margin:6px 0 0 0;padding-left:18px;font-size:12px;color:#d1d4dc;">${events
          .map((ev) => {
            const color =
              ev.eventType === 'LOCK' ||
              ev.eventType === 'OVERRIDE' ||
              ev.eventType === 'KILL_SWITCH' ||
              ev.eventType === 'MAX_DAILY_LOSS'
                ? '#f87171'
                : ev.eventType === 'AUTO_UNLOCK'
                  ? '#34d399'
                  : '#94a3b8';
            const meta: string[] = [];
            if (typeof ev.pnlAtEvent === 'number') {
              meta.push(`P&amp;L ${escapeHtml(formatSignedINR(ev.pnlAtEvent))}`);
            }
            if (typeof ev.streakCount === 'number' && ev.streakCount > 0) {
              meta.push(`Streak ${escapeHtml(String(ev.streakCount))}`);
            }
            const metaStr = meta.length > 0 ? ` <span style="color:#787b86;">(${meta.join(', ')})</span>` : '';
            return `<li style="margin-bottom:4px;"><strong style="color:${color};">[${escapeHtml(formatTimeIST(ev.createdAtUtc))}] ${escapeHtml(ev.eventType)}:</strong> ${escapeHtml(ev.message)}${metaStr}</li>`;
          })
          .join('')}</ul>`;

  return `
<!doctype html>
<html>
  <body style="font-family:Arial,Helvetica,sans-serif;background:#0f0f0f;color:#d1d4dc;padding:24px;margin:0;">
    <div style="max-width:560px;margin:0 auto;background:#161616;border:1px solid #2a2a2a;border-radius:10px;padding:24px;">
      ${overrideBanner}
      <h1 style="margin:0 0 6px 0;font-size:18px;color:#ffffff;">AlgoQuant Daily Paper Trading Report</h1>
      <p style="margin:0 0 20px 0;font-size:13px;color:#787b86;">${escapeHtml(formatDateKeyIST(params.dateIst))}</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <tr>
          <td style="padding:10px;border:1px solid #2a2a2a;background:#1c1c1c;color:#94a3b8;">Day P&amp;L</td>
          <td style="padding:10px;border:1px solid #2a2a2a;background:#1c1c1c;font-weight:700;color:${pnlColor};text-align:right;">
            ${escapeHtml(formatSignedINR(params.dayPnl))} (${escapeHtml(formatPercent(params.dayPnlPct))})
          </td>
        </tr>
        <tr>
          <td style="padding:10px;border:1px solid #2a2a2a;color:#94a3b8;">Trades Executed</td>
          <td style="padding:10px;border:1px solid #2a2a2a;color:#f1f5f9;font-weight:600;text-align:right;">${escapeHtml(String(params.tradeCount))}</td>
        </tr>
        <tr>
          <td style="padding:10px;border:1px solid #2a2a2a;background:#1c1c1c;color:#94a3b8;">Win Rate</td>
          <td style="padding:10px;border:1px solid #2a2a2a;background:#1c1c1c;color:#f1f5f9;font-weight:600;text-align:right;">${escapeHtml(params.winRatePct.toFixed(1))}%</td>
        </tr>
        <tr>
          <td style="padding:10px;border:1px solid #2a2a2a;color:#94a3b8;">Closing Equity</td>
          <td style="padding:10px;border:1px solid #2a2a2a;color:#f1f5f9;font-weight:700;text-align:right;">${escapeHtml(formatINR(params.closingEquity))}</td>
        </tr>
      </table>
      <div style="margin-top:18px;padding-top:14px;border-top:1px solid #2a2a2a;">
        <h2 style="margin:0;font-size:13px;color:#ffffff;text-transform:uppercase;letter-spacing:0.04em;">Risk events</h2>
        ${riskRowsHtml}
      </div>
      <p style="margin:18px 0 0 0;font-size:12px;color:#787b86;">The full PDF report is attached to this email.</p>
      <p style="margin:10px 0 0 0;font-size:11px;color:#52525b;">Paper trading simulation. Not real trades.</p>
    </div>
  </body>
</html>`.trim();
}

export const defaultResendSender: EmailSenderFn = async (req, config) => {
  const client = new Resend(config.apiKey);
  const response = await client.emails.send({
    from: config.fromEmail,
    to: req.to,
    subject: req.subject,
    html: req.html,
    attachments: req.attachment
      ? [
          {
            filename: req.attachment.filename,
            content: req.attachment.content,
          },
        ]
      : undefined,
  });

  if (response.error) {
    throw new Error(response.error.message || 'Resend rejected the email request.');
  }
  return { id: response.data?.id ?? 'unknown' };
};

export class EmailService {
  private readonly sender: EmailSenderFn;

  constructor(sender: EmailSenderFn = defaultResendSender) {
    this.sender = sender;
  }

  async sendDailyReportEmail(params: {
    dateIst: string;
    recipients: string[];
    pdfPath: string;
    pdfFileName: string;
    dayPnl: number;
    dayPnlPct: number;
    tradeCount: number;
    winRatePct: number;
    closingEquity: number;
    riskEvents?: RiskEventRecord[];
    hasOverride?: boolean;
  }): Promise<EmailSendResult> {
    const cfg = getResendConfig();
    if (!cfg.apiKey || !cfg.fromEmail) {
      throw new Error(
        'Email is not configured. Set RESEND_API_KEY and REPORT_FROM_EMAIL in .env and restart the server.'
      );
    }
    if (params.recipients.length === 0) {
      throw new Error('No email recipients configured in Settings.');
    }
    if (!fs.existsSync(params.pdfPath)) {
      throw new Error(`Report PDF not found: ${params.pdfFileName}`);
    }

    const content = fs.readFileSync(params.pdfPath);
    return this.sender(
      {
        to: params.recipients,
        subject: buildDailyReportSubject(params.dateIst),
        html: buildDailyReportEmailHtml({
          dateIst: params.dateIst,
          dayPnl: params.dayPnl,
          dayPnlPct: params.dayPnlPct,
          tradeCount: params.tradeCount,
          winRatePct: params.winRatePct,
          closingEquity: params.closingEquity,
          riskEvents: params.riskEvents,
          hasOverride: params.hasOverride,
        }),
        attachment: {
          filename: params.pdfFileName,
          content,
        },
      },
      { apiKey: cfg.apiKey, fromEmail: cfg.fromEmail }
    );
  }

  async sendTestEmail(recipients: string[]): Promise<EmailSendResult> {
    const cfg = getResendConfig();
    if (!cfg.apiKey || !cfg.fromEmail) {
      throw new Error(
        'Email is not configured. Set RESEND_API_KEY and REPORT_FROM_EMAIL in .env and restart the server.'
      );
    }
    if (recipients.length === 0) {
      throw new Error('Please add at least one recipient email address.');
    }

    const html = `
<!doctype html>
<html>
  <body style="font-family:Arial,Helvetica,sans-serif;background:#0f0f0f;color:#d1d4dc;padding:24px;margin:0;">
    <div style="max-width:520px;margin:0 auto;background:#161616;border:1px solid #2a2a2a;border-radius:10px;padding:24px;">
      <h2 style="margin:0 0 8px 0;font-size:17px;color:#10b981;">AlgoQuant Email Test Successful</h2>
      <p style="margin:0;font-size:13px;color:#d1d4dc;">Your daily paper trading PDF report email integration is working correctly.</p>
      <p style="margin:16px 0 0 0;font-size:11px;color:#52525b;">Paper trading simulation. Not real trades.</p>
    </div>
  </body>
</html>`.trim();

    return this.sender(
      {
        to: recipients,
        subject: 'AlgoQuant test email',
        html,
      },
      { apiKey: cfg.apiKey, fromEmail: cfg.fromEmail }
    );
  }
}
