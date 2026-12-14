# Break of Structure (BOS) Detector (`src/smc-core/detectors/bos/`)

## Purpose
Tracks market structure state incrementally using confirmed unbroken swings from the `swings` detector (`dependsOn: ['swings']`).

## Parameters (`BosParamsSchema`)
| Parameter | Default | Description |
| --- | --- | --- |
| `breakByWick` | `false` | `false`: break requires candle **close** beyond level. `true`: break checks candle **high/low wick** beyond level. |
| `minBreakDistance` | `0` | Minimum distance beyond the swing level (in price points) required to confirm a break. |
| `resetEachSession` | `true` | When ON, resets state to `UNDEFINED` and clears active swings at each `9:15 AM` IST open. When OFF, carries over state and unbroken swings across sessions. |

## State Machine
- **State starts `UNDEFINED`** each session (unless carrying over).
- Tracks the **most recent confirmed unbroken swing high** and **most recent confirmed unbroken swing low**.
- **No Same-Bar Ambiguity / Lookahead**: Breaks are evaluated **before** registering swings newly confirmed on the current closed candle. A swing confirmed on candle `k` can only be broken on candle `k + 1` or later.
- **Break Condition**:
  - High break: `probeHigh > activeHigh.price + minBreakDistance`
  - Low break: `probeLow < activeLow.price - minBreakDistance`
  - Where `probeHigh = breakByWick ? candle.high : candle.close` and `probeLow = breakByWick ? candle.low : candle.close`.
- **Single-Use Levels**: Each swing level can be broken **only once**. When broken, its status transitions from `active` to `broken` and the active target is cleared; a new BOS requires a new confirmed swing to form and then be broken.

## Event Types
- **`INITIAL_BREAK`** (`label: "break"`, dotted white line): First break from `UNDEFINED` state. Sets state to `BULLISH` (high break) or `BEARISH` (low break). NOT recorded as `BOS`.
- **`BOS`** (`label: "BOS"`, dashed emerald/red line): Continuation break aligned with the current state (`BULLISH` breaking high, or `BEARISH` breaking low).
- **`OPPOSITE_BREAK`** (`label: "opp. break"`, dotted orange line): Break against the current state (`BULLISH` breaking low, or `BEARISH` breaking high). Flips state to the break direction and includes note `"CHoCH not implemented yet"`.

## Timestamps
- `formingTime`: broken swing candle timestamp (UTC ms).
- `confirmedTime`: breaking candle timestamp (UTC ms).
