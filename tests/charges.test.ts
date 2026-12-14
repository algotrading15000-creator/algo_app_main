import { describe, expect, it } from 'vitest';
import {
  calculateTradeCharges,
  createDefaultChargeConfig,
  emptySegmentRates,
  UNVERIFIED_CHARGE_NOTE,
} from '../src/shared/charges.ts';
import type { ChargeConfig } from '../src/shared/paperTypes.ts';

describe('Brokerage & statutory charge calculator', () => {
  it('ships default zero placeholder rates flagged UNVERIFIED', () => {
    const cfg = createDefaultChargeConfig();
    expect(cfg.verified).toBe(false);
    expect(cfg.note).toBe(UNVERIFIED_CHARGE_NOTE);
    const breakdown = calculateTradeCharges({
      config: cfg,
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      price: 1000,
      quantityUnits: 100,
    });
    expect(breakdown.total).toBe(0);
    expect(breakdown.turnover).toBe(100000);
  });

  it('computes FLAT_PER_ORDER fixture with hand-calculated values', () => {
    // Turnover = 500 * 100 = 50,000
    // Brokerage = 20 (flat)
    // STT (sell only) = 0.025% of 50,000 = 12.50
    // Exchange tx = 0.003% of 50,000 = 1.50
    // SEBI fee = 0.0001% of 50,000 = 0.05
    // Stamp duty (buy only) = 0 on SELL
    // GST = 18% of (20 + 1.50 + 0.05 = 21.55) = 3.879 -> 3.88
    // Other = 1.00 flat
    // Total = 20 + 12.50 + 1.50 + 0.05 + 0 + 3.88 + 1.00 = 38.93
    const cfg: ChargeConfig = {
      preset: 'FLAT_PER_ORDER',
      verified: true,
      note: 'test fixture',
      segments: {
        EQUITY_INTRADAY: {
          ...emptySegmentRates(),
          brokerageFlatPerOrder: 20,
          sttCttBuyPct: 0,
          sttCttSellPct: 0.025,
          exchangeTxPct: 0.003,
          sebiTurnoverPct: 0.0001,
          stampDutyBuyPct: 0.003,
          stampDutySellPct: 0,
          gstPct: 18,
          otherChargesFlat: 1,
        },
        EQUITY_DELIVERY: emptySegmentRates(),
        FUTURES: emptySegmentRates(),
        OPTIONS: emptySegmentRates(),
      },
    };

    const sell = calculateTradeCharges({
      config: cfg,
      segment: 'EQUITY_INTRADAY',
      side: 'SELL',
      price: 500,
      quantityUnits: 100,
    });
    expect(sell.turnover).toBe(50000);
    expect(sell.brokerage).toBe(20);
    expect(sell.sttCtt).toBe(12.5);
    expect(sell.exchangeTxCharge).toBe(1.5);
    expect(sell.sebiTurnoverFee).toBe(0.05);
    expect(sell.stampDuty).toBe(0);
    expect(sell.gst).toBe(3.88);
    expect(sell.otherCharges).toBe(1);
    expect(sell.total).toBe(38.93);

    const buy = calculateTradeCharges({
      config: cfg,
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      price: 500,
      quantityUnits: 100,
    });
    expect(buy.sttCtt).toBe(0);
    expect(buy.stampDuty).toBe(1.5);
  });

  it('caps PERCENT_WITH_CAP brokerage correctly', () => {
    const cfg: ChargeConfig = {
      preset: 'PERCENT_WITH_CAP',
      verified: true,
      note: 'cap fixture',
      segments: {
        EQUITY_INTRADAY: {
          ...emptySegmentRates(),
          brokeragePct: 0.1,
          brokerageCapPerOrder: 20,
        },
        EQUITY_DELIVERY: emptySegmentRates(),
        FUTURES: emptySegmentRates(),
        OPTIONS: emptySegmentRates(),
      },
    };
    // 0.1% of 10,000 = 10 (< cap 20)
    const small = calculateTradeCharges({
      config: cfg,
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      price: 100,
      quantityUnits: 100,
    });
    expect(small.brokerage).toBe(10);

    // 0.1% of 1,00,000 = 100 (> cap 20 -> capped at 20)
    const large = calculateTradeCharges({
      config: cfg,
      segment: 'EQUITY_INTRADAY',
      side: 'BUY',
      price: 1000,
      quantityUnits: 100,
    });
    expect(large.brokerage).toBe(20);
  });

  it('supports CUSTOM flat + percent brokerage', () => {
    const cfg: ChargeConfig = {
      preset: 'CUSTOM',
      verified: true,
      note: 'custom fixture',
      segments: {
        EQUITY_INTRADAY: emptySegmentRates(),
        EQUITY_DELIVERY: emptySegmentRates(),
        FUTURES: {
          ...emptySegmentRates(),
          brokerageFlatPerOrder: 10,
          brokeragePct: 0.01,
          brokerageCapPerOrder: 25,
        },
        OPTIONS: emptySegmentRates(),
      },
    };
    // Turnover = 2,00,000 -> pct = 20 (under 25 cap) + flat 10 = 30
    const res = calculateTradeCharges({
      config: cfg,
      segment: 'FUTURES',
      side: 'BUY',
      price: 2000,
      quantityUnits: 100,
    });
    expect(res.brokerage).toBe(30);
  });
});
