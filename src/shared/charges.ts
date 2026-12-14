import type {
  ChargeBreakdown,
  ChargeConfig,
  ChargePresetId,
  OrderSide,
  SegmentChargeRates,
  TradeSegment,
} from './paperTypes.ts';

export const UNVERIFIED_CHARGE_NOTE =
  "UNVERIFIED: copy from your broker's brokerage calculator";

export function emptySegmentRates(): SegmentChargeRates {
  return {
    brokerageFlatPerOrder: 0,
    brokeragePct: 0,
    brokerageCapPerOrder: 0,
    sttCttBuyPct: 0,
    sttCttSellPct: 0,
    exchangeTxPct: 0,
    sebiTurnoverPct: 0,
    stampDutyBuyPct: 0,
    stampDutySellPct: 0,
    gstPct: 0,
    otherChargesFlat: 0,
    otherChargesPct: 0,
  };
}

/**
 * Intentionally ships with zero placeholder rates marked UNVERIFIED.
 * Never invents broker/statutory rates in code — user must copy from their broker's calculator.
 */
export function createDefaultChargeConfig(): ChargeConfig {
  return {
    preset: 'ZERO',
    verified: false,
    note: UNVERIFIED_CHARGE_NOTE,
    segments: {
      EQUITY_INTRADAY: emptySegmentRates(),
      EQUITY_DELIVERY: emptySegmentRates(),
      FUTURES: emptySegmentRates(),
      OPTIONS: emptySegmentRates(),
    },
  };
}

/**
 * Build preset templates keeping statutory rates untouched from current config
 * (or zero if none set) so no rates are ever invented in code.
 */
export function applyChargePreset(
  current: ChargeConfig,
  preset: ChargePresetId
): ChargeConfig {
  const nextSegments = {
    EQUITY_INTRADAY: { ...current.segments.EQUITY_INTRADAY },
    EQUITY_DELIVERY: { ...current.segments.EQUITY_DELIVERY },
    FUTURES: { ...current.segments.FUTURES },
    OPTIONS: { ...current.segments.OPTIONS },
  };

  if (preset === 'ZERO') {
    for (const seg of Object.keys(nextSegments) as TradeSegment[]) {
      nextSegments[seg].brokerageFlatPerOrder = 0;
      nextSegments[seg].brokeragePct = 0;
      nextSegments[seg].brokerageCapPerOrder = 0;
    }
  } else if (preset === 'FLAT_PER_ORDER') {
    for (const seg of Object.keys(nextSegments) as TradeSegment[]) {
      nextSegments[seg].brokeragePct = 0;
      nextSegments[seg].brokerageCapPerOrder = 0;
      if (nextSegments[seg].brokerageFlatPerOrder === 0) {
        nextSegments[seg].brokerageFlatPerOrder = 0;
      }
    }
  } else if (preset === 'PERCENT_WITH_CAP') {
    for (const seg of Object.keys(nextSegments) as TradeSegment[]) {
      nextSegments[seg].brokerageFlatPerOrder = 0;
    }
  }

  return {
    ...current,
    preset,
    verified: preset === 'CUSTOM' ? current.verified : false,
    note: current.verified ? current.note : UNVERIFIED_CHARGE_NOTE,
    segments: nextSegments,
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Pure trade-leg charge calculator driven strictly by data in ChargeConfig.
 * Zero hardcoded broker or statutory tax rates.
 */
export function calculateTradeCharges(params: {
  config: ChargeConfig;
  segment: TradeSegment;
  side: OrderSide;
  price: number;
  quantityUnits: number;
}): ChargeBreakdown {
  const rates = params.config.segments[params.segment];
  const turnover = round2(Math.max(0, params.price) * Math.max(0, params.quantityUnits));

  // Brokerage: supports flat per order, percent of turnover (with optional cap), or both in custom mode
  let brokerage = 0;
  if (params.config.preset === 'ZERO') {
    brokerage = 0;
  } else if (params.config.preset === 'FLAT_PER_ORDER') {
    brokerage = rates.brokerageFlatPerOrder;
  } else if (params.config.preset === 'PERCENT_WITH_CAP') {
    const pctAmt = (turnover * rates.brokeragePct) / 100;
    brokerage =
      rates.brokerageCapPerOrder > 0
        ? Math.min(pctAmt, rates.brokerageCapPerOrder)
        : pctAmt;
  } else {
    const pctAmt = (turnover * rates.brokeragePct) / 100;
    const cappedPct =
      rates.brokerageCapPerOrder > 0
        ? Math.min(pctAmt, rates.brokerageCapPerOrder)
        : pctAmt;
    brokerage = rates.brokerageFlatPerOrder + cappedPct;
  }
  brokerage = round2(brokerage);

  const sttCttPct = params.side === 'BUY' ? rates.sttCttBuyPct : rates.sttCttSellPct;
  const sttCtt = round2((turnover * sttCttPct) / 100);

  const exchangeTxCharge = round2((turnover * rates.exchangeTxPct) / 100);
  const sebiTurnoverFee = round2((turnover * rates.sebiTurnoverPct) / 100);

  const stampPct = params.side === 'BUY' ? rates.stampDutyBuyPct : rates.stampDutySellPct;
  const stampDuty = round2((turnover * stampPct) / 100);

  const gstBase = brokerage + exchangeTxCharge + sebiTurnoverFee;
  const gst = round2((gstBase * rates.gstPct) / 100);

  const otherCharges = round2(
    rates.otherChargesFlat + (turnover * rates.otherChargesPct) / 100
  );

  const total = round2(
    brokerage + sttCtt + exchangeTxCharge + sebiTurnoverFee + stampDuty + gst + otherCharges
  );

  return {
    turnover,
    brokerage,
    sttCtt,
    exchangeTxCharge,
    sebiTurnoverFee,
    stampDuty,
    gst,
    otherCharges,
    total,
  };
}

export interface RoundTripChargePreview {
  buy: ChargeBreakdown;
  sell: ChargeBreakdown;
  totalCharges: number;
  grossPnl: number;
  netPnl: number;
}

/** Live preview of a complete buy + sell round trip using the edited ChargeConfig. */
export function computeRoundTripPreview(params: {
  config: ChargeConfig;
  segment: TradeSegment;
  buyPrice: number;
  sellPrice: number;
  quantityUnits: number;
}): RoundTripChargePreview {
  const qty = Math.max(0, params.quantityUnits);
  const buy = calculateTradeCharges({
    config: params.config,
    segment: params.segment,
    side: 'BUY',
    price: params.buyPrice,
    quantityUnits: qty,
  });
  const sell = calculateTradeCharges({
    config: params.config,
    segment: params.segment,
    side: 'SELL',
    price: params.sellPrice,
    quantityUnits: qty,
  });
  const grossPnl = round2((params.sellPrice - params.buyPrice) * qty);
  const totalCharges = round2(buy.total + sell.total);
  const netPnl = round2(grossPnl - totalCharges);
  return { buy, sell, totalCharges, grossPnl, netPnl };
}

export interface ChargeConfigFieldDiff {
  segment: TradeSegment | 'GLOBAL';
  field: string;
  oldValue: string;
  newValue: string;
}

export function diffChargeConfigs(prev: ChargeConfig, next: ChargeConfig): ChargeConfigFieldDiff[] {
  const diffs: ChargeConfigFieldDiff[] = [];
  if (prev.preset !== next.preset) {
    diffs.push({
      segment: 'GLOBAL',
      field: 'preset',
      oldValue: prev.preset,
      newValue: next.preset,
    });
  }
  if (prev.verified !== next.verified) {
    diffs.push({
      segment: 'GLOBAL',
      field: 'verified',
      oldValue: String(prev.verified),
      newValue: String(next.verified),
    });
  }
  const segs: TradeSegment[] = ['EQUITY_INTRADAY', 'EQUITY_DELIVERY', 'FUTURES', 'OPTIONS'];
  for (const seg of segs) {
    const a = prev.segments[seg];
    const b = next.segments[seg];
    for (const key of Object.keys(b) as (keyof SegmentChargeRates)[]) {
      if (a[key] !== b[key]) {
        diffs.push({
          segment: seg,
          field: key,
          oldValue: String(a[key]),
          newValue: String(b[key]),
        });
      }
    }
  }
  return diffs;
}

/**
 * Reset a single segment back to zero placeholder rates for the chosen preset.
 * Never invents broker/statutory rates in code.
 */
export function resetSegmentToPreset(
  current: ChargeConfig,
  segment: TradeSegment,
  preset: ChargePresetId
): ChargeConfig {
  return {
    ...current,
    preset,
    verified: false,
    note: UNVERIFIED_CHARGE_NOTE,
    segments: {
      ...current.segments,
      [segment]: emptySegmentRates(),
    },
  };
}

