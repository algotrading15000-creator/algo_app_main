# NSE Market Data Desk

Local-first NSE market data verification tool built with React, Vite, TypeScript, Express, SQLite (`better-sqlite3`), and TradingView Lightweight Charts.

This phase focuses strictly on verifying the Angel One SmartAPI connection, instrument master, historical candle ingestion, local SQLite storage, live WebSocket tick streaming, candle building, and data quality checks. It contains **no** order placement code, **no** trading strategies, and **no** cloud services.

## Quick Setup

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Set `DATA_SOURCE=ANGEL` (default) for live Angel One SmartAPI data, or `DATA_SOURCE=MOCK` explicitly for local mock data. The app **never** switches between `ANGEL` and `MOCK` automatically.

## Environment Variables (`.env`)

Copy `.env.example` to `.env` and fill in your credentials:

| Variable | Description |
| --- | --- |
| `DATA_SOURCE` | Exactly `ANGEL` (default) or `MOCK`. Never switches automatically. |
| `ANGEL_API_KEY` | SmartAPI app key (Market Data app) |
| `ANGEL_CLIENT_CODE` | Angel One client ID |
| `ANGEL_MPIN` | Account MPIN used with `loginByPassword` |
| `ANGEL_TOTP_SECRET` | Base32 TOTP secret used to generate 6-digit codes server-side |
| `RESEND_API_KEY` | Resend API key for sending daily paper trading PDF report emails |
| `REPORT_FROM_EMAIL` | Verified sender email address in Resend (e.g., `reports@yourdomain.com`) |
| `REPORTS_DIR` | Output directory for daily PDF reports (default: `data/reports`) |

Credentials stay strictly on the Node.js backend, are never logged (scrubbed by the structured logger), and are never sent to the browser.

## Daily PDF Report & Resend Email Setup

1. Create an account at [resend.com](https://resend.com) and verify a sending domain (or use Resend's onboarding sender for testing).
2. Generate an API key in the Resend dashboard and set `RESEND_API_KEY` and `REPORT_FROM_EMAIL` in `.env`.
3. Restart the dev server (`npm run dev`).
4. Open **Settings → Daily Report Email (Resend)**, add recipient email addresses, pick your send time in IST (default `3:45 PM IST`), toggle **Enable daily scheduled email**, and click **Send test email**.
5. Generated PDFs are saved locally as `AlgoQuant-Daily-Report-YYYY-MM-DD.pdf` under `./data/reports` and can be downloaded, regenerated, or resent from the **Reports** screen.

## Paper Trading & Global Time/Money Format

- **Paper Trading** is simulation-only (zero live order placement code, zero strategy code). Open it from the sidebar / menu drawer or via the **Trade** button in the Chart top toolbar.
- Brokerage and statutory charges ship as **zero placeholder rates** marked `UNVERIFIED: copy from your broker's brokerage calculator` — enter your broker's real rates in **Settings → Brokerage & Statutory Charges** before marking them verified.
- All timestamps across the UI, Lightweight Charts time axis, crosshair, PDF reports, emails, and logs are formatted in **12-hour IST (`Asia/Kolkata`) with uppercase `AM`/`PM`** via `src/shared/format.ts`, and money uses `₹` with Indian digit grouping.

## Running the Connection Test

1. Start the server with `npm run dev`.
2. Open **Connection Test** in the left navigation bar.
3. Click **Run all checks**.
4. Review pass/fail status and exact error details for:
   - Environment variables present
   - Login (client code + MPIN + generated TOTP)
   - Profile fetch
   - Instrument master loaded (cached daily in `data/OpenAPIScripMaster.json`)
   - Historical fetch of 5 days of Nifty 50 5m candles (stored in SQLite)
   - WebSocket connected
   - First tick received

## Running Unit Tests

```bash
npm test
```

Tests cover:
- `CandleBuilder` NSE session boundaries (`09:15–15:30 IST`), closing rules, and incomplete forming candles.
- Historical date-range chunking against Angel One SmartAPI per-request limits.
- Data quality checker (duplicates, out-of-order timestamps, missing session candles skipping weekends/holidays, non-positive prices, high < low, large intraday gaps).

## Project Structure

- `server.ts` — Express server + `/ws/live` WebSocket bridge + Vite middleware.
- `server/db/` — Swappable repository interface (`repository.ts`) and SQLite implementation (`sqliteRepository.ts`).
- `server/providers/` — `MockProvider` and `AngelSmartApiClient` (REST + SmartWebSocket V2).
- `src/shared/` — Shared types, IST/UTC session helpers, chunker, `CandleBuilder`, and data quality analyzer.
- `data/nse-holidays.json` — Editable NSE trading holiday calendar.
- `src/strategies/`, `src/strategies/_template/`, `src/smc-core/` — Intentionally empty placeholder folders for later phases.

## Known Angel One TODOs to Verify Live

- `loginByPassword` vs `loginByMPIN` if your account requires the newer MPIN login endpoint.
- Exact `instrumenttype` string for NSE indices in `OpenAPIScripMaster.json` (currently filtered on `AMXIDX`).
- Exact 1-minute historical record cap (chunking uses 25 calendar days to stay safely under Angel One's documented 8,000-row cap).
- SmartWebSocket V2 Quote mode (mode 2) cumulative volume byte offset (live feed currently subscribes in LTP mode 1).
- Post-close (`15:30:00+` IST) tick behavior for closing auction adjustments.
