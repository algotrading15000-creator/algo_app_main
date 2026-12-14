import type { SwingCandidateInput, SwingCandidateResult, SwingMethod } from '../../../types.ts';

/**
 * Fractal swing detector:
 * - Swing high: candle high is strictly greater than L candles before and R candles after.
 * - Swing low:  candle low  is strictly less    than L candles before and R candles after.
 *
 * Session-start edge rule:
 * - If allowSessionStartEdge is true, fewer than L left candles inside the session are allowed
 *   (so candle 0 can be a swing once R candles close after it, beating all R right candles).
 * - If allowSessionStartEdge is false, candidates with fewer than L left candles inside the
 *   session cannot be swings.
 * - Right side ALWAYS requires full R closed candles after the candidate inside the session.
 */
export const fractalSwingMethod: SwingMethod = {
  id: 'fractal',
  label: 'Fractal (L / R)',

  evaluate(input: SwingCandidateInput): SwingCandidateResult {
    const {
      sessionCandles,
      candidateSessionIdx: idx,
      leftBars,
      rightBars,
      allowSessionStartEdge,
    } = input;

    if (idx < 0 || idx >= sessionCandles.length) {
      return { isHigh: false, isLow: false };
    }

    // Must have R complete closed candles after candidate inside the session
    if (idx + rightBars >= sessionCandles.length) {
      return { isHigh: false, isLow: false };
    }

    if (!allowSessionStartEdge && idx < leftBars) {
      return { isHigh: false, isLow: false };
    }

    const leftStart = Math.max(0, idx - leftBars);
    const rightEnd = idx + rightBars;
    const candidate = sessionCandles[idx];

    let isHigh = true;
    let isLow = true;

    for (let j = leftStart; j <= rightEnd; j += 1) {
      if (j === idx) continue;
      const bar = sessionCandles[j];
      if (isHigh && bar.high >= candidate.high) {
        isHigh = false;
      }
      if (isLow && bar.low <= candidate.low) {
        isLow = false;
      }
      if (!isHigh && !isLow) {
        break;
      }
    }

    return { isHigh, isLow };
  },
};

export function getSwingMethod(id: 'fractal'): SwingMethod {
  switch (id) {
    case 'fractal':
    default:
      return fractalSwingMethod;
  }
}
