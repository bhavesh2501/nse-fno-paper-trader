// Technical Indicators for 5-Minute OHLCV Series (Zero Dependencies)

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || Number.isNaN(v)) continue;
    if (prev === null) {
      if (i >= period - 1) {
        let sum = 0;
        let ok = true;
        for (let j = i - period + 1; j <= i; j++) {
          if (values[j] == null) { ok = false; break; }
          sum += values[j];
        }
        if (ok) {
          prev = sum / period;
          out[i] = prev;
        }
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  const trs = new Array(candles.length).fill(0);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      trs[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      trs[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i < period) {
      sum += trs[i];
      if (i === period - 1) out[i] = sum / period;
    } else {
      out[i] = (out[i - 1] * (period - 1) + trs[i]) / period;
    }
  }
  return out;
}

export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function bollinger(closes, period = 20, mult = 2.0) {
  const mid = sma(closes, period);
  const upper = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      variance += d * d;
    }
    const sd = Math.sqrt(variance / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { upper, mid, lower };
}

export function adx(candles, period = 14) {
  const n = candles.length;
  const adxArr = new Array(n).fill(null);
  const plusDI = new Array(n).fill(null);
  const minusDI = new Array(n).fill(null);
  if (n < period * 2 + 1) return { adx: adxArr, plusDI, minusDI };

  const tr = new Array(n).fill(0);
  const dmPlus = new Array(n).fill(0);
  const dmMinus = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    dmPlus[i] = up > dn && up > 0 ? up : 0;
    dmMinus[i] = dn > up && dn > 0 ? dn : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }

  let sTR = 0, sP = 0, sM = 0;
  for (let i = 1; i <= period; i++) {
    sTR += tr[i];
    sP += dmPlus[i];
    sM += dmMinus[i];
  }

  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    if (i > period) {
      sTR = sTR - sTR / period + tr[i];
      sP = sP - sP / period + dmPlus[i];
      sM = sM - sM / period + dmMinus[i];
    }
    const pdi = sTR > 0 ? (100 * sP) / sTR : 0;
    const mdi = sTR > 0 ? (100 * sM) / sTR : 0;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    dx[i] = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
  }

  let dxSum = 0;
  const startAdx = period * 2 - 1;
  for (let i = period; i <= startAdx; i++) dxSum += dx[i];
  adxArr[startAdx] = dxSum / period;
  for (let i = startAdx + 1; i < n; i++) {
    adxArr[i] = (adxArr[i - 1] * (period - 1) + dx[i]) / period;
  }

  return { adx: adxArr, plusDI, minusDI };
}

export function supertrend(candles, period = 10, mult = 3.0) {
  const atrArr = atr(candles, period);
  const n = candles.length;
  const trend = new Array(n).fill(null);
  const line = new Array(n).fill(null);
  let upperBand = null;
  let lowerBand = null;

  for (let i = 0; i < n; i++) {
    if (atrArr[i] == null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * atrArr[i];
    const basicLower = hl2 - mult * atrArr[i];

    if (upperBand === null) {
      upperBand = basicUpper;
      lowerBand = basicLower;
      trend[i] = candles[i].close >= hl2 ? 1 : -1;
      line[i] = trend[i] === 1 ? lowerBand : upperBand;
      continue;
    }

    const prevClose = candles[i - 1].close;
    upperBand = (basicUpper < upperBand || prevClose > upperBand) ? basicUpper : upperBand;
    lowerBand = (basicLower > lowerBand || prevClose < lowerBand) ? basicLower : lowerBand;

    const prevTrend = trend[i - 1] || 1;
    if (prevTrend === 1) {
      trend[i] = candles[i].close < lowerBand ? -1 : 1;
    } else {
      trend[i] = candles[i].close > upperBand ? 1 : -1;
    }
    line[i] = trend[i] === 1 ? lowerBand : upperBand;
  }
  return { trend, line };
}

export function sessionVwap(candles, useIstDay = true) {
  const out = new Array(candles.length).fill(null);
  const offsetMs = useIstDay ? 5.5 * 3600 * 1000 : 0;
  let curDay = null;
  let cumPV = 0;
  let cumV = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dayKey = new Date(c.time + offsetMs).toISOString().slice(0, 10);
    if (dayKey !== curDay) {
      curDay = dayKey;
      cumPV = 0;
      cumV = 0;
    }
    const tp = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 1;
    cumPV += tp * vol;
    cumV += vol;
    out[i] = cumPV / cumV;
  }
  return out;
}

export function computeAllIndicators(candles) {
  const closes = candles.map(c => c.close);
  return {
    ema9: ema(closes, 9),
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    atr14: atr(candles, 14),
    rsi14: rsi(closes, 14),
    bb: bollinger(closes, 20, 2.2),
    adx: adx(candles, 14),
    st: supertrend(candles, 10, 2.8),
    vwap: sessionVwap(candles, true)
  };
}
