# Swings Detector (`src/smc-core/detectors/swings/`)

## Purpose
Identifies confirmed swing highs and swing lows incrementally, one closed candle at a time, and labels each swing relative to the previous confirmed swing of the same kind.

## Method
Currently implemented pluggable `SwingMethod`: **`fractal`**.
- **Swing High**: candle `high` is **strictly greater** than the `L` candles before it and `R` candles after it within the current IST session (`9:15 AM – 3:30 PM`).
- **Swing Low**: candle `low` is **strictly less** than the `L` candles before it and `R` candles after it within the current IST session.
- **No Lookahead**: A swing at candle `i` (`formingTime`) is emitted **only** when candle `i + R` closes (`confirmedTime`).

## Parameters (`SwingParamsSchema`)
| Parameter | Default | Range | Description |
| --- | --- | --- | --- |
| `method` | `'fractal'` | `'fractal'` | Swing detection method |
| `leftBars` (`L`) | `2` | `1..20` | Candles checked to the left |
| `rightBars` (`R`) | `2` | `1..20` | Closed candles required to the right before confirmation |
| `allowSessionStartEdge` | `true` | `boolean` | When ON, fewer than `L` candles before the candidate inside the session are allowed so candle 0 can be a swing once `R` candles close after it |
| `resetEachSession` | `true` | `boolean` | When ON, resets prior swing references each `9:15 AM` IST session open; when OFF, carries over previous day's swings |
| `equalityTolerancePoints` | `0` | `>= 0` | Max price difference (points) treated as `EQH` / `EQL` |

## Labelling Rules
- **First swing of session** (or history when carrying over): `FIRST_HIGH` (`"first high"`) / `FIRST_LOW` (`"first low"`), neutral/white.
- **High vs previous confirmed high**:
  - `|diff| <= tolerance` → `EQH` (grey)
  - `diff > tolerance` → `HH` (emerald)
  - `diff < -tolerance` → `LH` (red)
- **Low vs previous confirmed low**:
  - `|diff| <= tolerance` → `EQL` (grey)
  - `diff > tolerance` → `HL` (emerald)
  - `diff < -tolerance` → `LL` (red)

## Outputs
Every detection includes:
`id`, `detectorId`, `type`, `label`, `direction`, `price`, `formingTime`, `confirmedTime`, `status`, `params`, `why`, `sessionDate`, `swingKind`, `candleIndex`, `confirmCandleIndex`.
