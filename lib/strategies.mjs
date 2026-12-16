// Quantitative 5-Minute Trading Strategies for Indian NSE F&O (NIFTY / BANKNIFTY)

import { toIST } from './market_data.mjs';

export const STRATEGY_META = {
  vwap_ema_momentum: {
    id: 'vwap_ema_momentum',
    name: 'VWAP + EMA Trend Pullback Momentum',
    nse_instrument: 'OPTION_BUY',
    description: 'Buys ATM CE/PE on pullbacks into EMA9/20 aligned with EMA50, Session VWAP, ADX>20, and RSI momentum; 1.6x ATR stop, 3.2x ATR target, trailing stop after +1.4R.'
  },
  opening_range_breakout: {
    id: 'opening_range_breakout',
    name: 'NSE 15-Min ORB + SuperTrend Breakout',
    nse_instrument: 'FUTURES',
    description: '15-min Opening Range (09:15-09:30 IST) breakout confirmed by SuperTrend & VWAP.'
  },
  rsi_bb_mean_reversion: {
    id: 'rsi_bb_mean_reversion',
    name: 'Low-ADX RSI + Bollinger Mean Reversion',
    nse_instrument: 'FUTURES',
    description: 'Range-bound (ADX<22) Bollinger(20, 2.2) rejection with extreme RSI.'
  },
  theta_iron_condor: {
    id: 'theta_iron_condor',
    name: 'NSE Intraday Theta Iron Condor',
    nse_instrument: 'IRON_CONDOR',
    description: 'Non-directional defined-risk option selling spread when ADX<18 near VWAP.'
  }
};

export function buildNseOpeningRanges(candles) {
  const ranges = new Map();
  for (const c of candles) {
    const ist = toIST(c.time);
    if (ist.hmStr >= '09:15' && ist.hmStr < '09:30') {
      const prev = ranges.get(ist.dateStr) || { high: -Infinity, low: Infinity, count: 0 };
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.count += 1;
      ranges.set(ist.dateStr, prev);
    }
  }
  return ranges;
}

export function evaluateStrategy(strategyId, ctx) {
  const { candles, ind, i, orbRanges, vixPct } = ctx;
  if (i < 55) return null;

  const c = candles[i];
  const prev = candles[i - 1];
  const ema9 = ind.ema9[i];
  const ema20 = ind.ema20[i];
  const ema50 = ind.ema50[i];
  const prevEma9 = ind.ema9[i - 1];
  const prevEma20 = ind.ema20[i - 1];
  const atr = ind.atr14[i];
  const rsi = ind.rsi14[i];
  const prevRsi = ind.rsi14[i - 1];
  const adxVal = ind.adx.adx[i];
  const stTrend = ind.st.trend[i];
  const vwap = ind.vwap[i];
  const bbUpper = ind.bb.upper[i];
  const bbMid = ind.bb.mid[i];
  const bbLower = ind.bb.lower[i];

  if (ema9 == null || ema20 == null || ema50 == null || atr == null || rsi == null || adxVal == null || vwap == null || atr <= 0) {
    return null;
  }

  const ist = toIST(c.time);
  if (ist.hmStr < '09:25' || ist.hmStr > '14:45') return null;

  if (strategyId === 'vwap_ema_momentum') {
    if (adxVal < 20) return null;

    const bullCross = prevEma9 <= prevEma20 && ema9 > ema20;
    const bullPullback = ema9 > ema20 && prev.low <= ema20 * 1.001 && c.close > ema9 && c.close > c.open;
    if (c.close > vwap && ema20 > ema50 && rsi >= 52 && rsi <= 70 && (bullCross || bullPullback)) {
      return {
        side: 'LONG',
        instrument: 'OPTION_BUY',
        stopPrice: c.close - 1.6 * atr,
        targetPrice: c.close + 3.2 * atr,
        trailAtrMult: 1.2,
        reason: `Uptrend ${bullCross ? 'EMA9/20 cross' : 'EMA20 pullback'} above VWAP (ADX=${adxVal.toFixed(1)}, RSI=${rsi.toFixed(1)})`
      };
    }

    const bearCross = prevEma9 >= prevEma20 && ema9 < ema20;
    const bearPullback = ema9 < ema20 && prev.high >= ema20 * 0.999 && c.close < ema9 && c.close < c.open;
    if (c.close < vwap && ema20 < ema50 && rsi <= 48 && rsi >= 30 && (bearCross || bearPullback)) {
      return {
        side: 'SHORT',
        instrument: 'OPTION_BUY',
        stopPrice: c.close + 1.6 * atr,
        targetPrice: c.close - 3.2 * atr,
        trailAtrMult: 1.2,
        reason: `Downtrend ${bearCross ? 'EMA9/20 cross' : 'EMA20 pullback'} below VWAP (ADX=${adxVal.toFixed(1)}, RSI=${rsi.toFixed(1)})`
      };
    }
    return null;
  }

  if (strategyId === 'opening_range_breakout') {
    if (ist.hmStr < '09:30' || ist.hmStr > '14:15') return null;
    const orb = orbRanges?.get(ist.dateStr);
    if (!orb || orb.count < 2) return null;
    const orbWidth = orb.high - orb.low;
    if (orbWidth <= 0 || orbWidth > 6 * atr) return null;

    if (prev.close <= orb.high && c.close > orb.high && stTrend === 1 && c.close > vwap && adxVal >= 18) {
      return {
        side: 'LONG',
        instrument: 'FUTURES',
        stopPrice: Math.max(c.close - 1.8 * atr, orb.low),
        targetPrice: c.close + 3.2 * atr,
        trailAtrMult: 1.4,
        reason: `NSE ORB Up > ${orb.high.toFixed(1)} with SuperTrend & VWAP (ADX=${adxVal.toFixed(1)})`
      };
    }
    if (prev.close >= orb.low && c.close < orb.low && stTrend === -1 && c.close < vwap && adxVal >= 18) {
      return {
        side: 'SHORT',
        instrument: 'FUTURES',
        stopPrice: Math.min(c.close + 1.8 * atr, orb.high),
        targetPrice: c.close - 3.2 * atr,
        trailAtrMult: 1.4,
        reason: `NSE ORB Down < ${orb.low.toFixed(1)} with SuperTrend & VWAP (ADX=${adxVal.toFixed(1)})`
      };
    }
    return null;
  }

  if (strategyId === 'rsi_bb_mean_reversion') {
    if (adxVal >= 22 || bbUpper == null || bbLower == null || bbMid == null) return null;
    const touchedLower = prev.low <= ind.bb.lower[i - 1] || c.low <= bbLower;
    if (touchedLower && c.close > bbLower && c.close > c.open && (prevRsi < 30 || rsi < 33)) {
      return {
        side: 'LONG',
        instrument: 'FUTURES',
        stopPrice: Math.min(c.low, prev.low) - 0.8 * atr,
        targetPrice: Math.max(bbMid, c.close + 1.6 * atr),
        trailAtrMult: 1.0,
        reason: `Range-bound BB Lower rejection (ADX=${adxVal.toFixed(1)}, RSI=${rsi.toFixed(1)})`
      };
    }
    const touchedUpper = prev.high >= ind.bb.upper[i - 1] || c.high >= bbUpper;
    if (touchedUpper && c.close < bbUpper && c.close < c.open && (prevRsi > 70 || rsi > 67)) {
      return {
        side: 'SHORT',
        instrument: 'FUTURES',
        stopPrice: Math.max(c.high, prev.high) + 0.8 * atr,
        targetPrice: Math.min(bbMid, c.close - 1.6 * atr),
        trailAtrMult: 1.0,
        reason: `Range-bound BB Upper rejection (ADX=${adxVal.toFixed(1)}, RSI=${rsi.toFixed(1)})`
      };
    }
    return null;
  }

  if (strategyId === 'theta_iron_condor') {
    if (ist.hmStr < '09:45' || ist.hmStr > '13:15') return null;
    if (adxVal >= 18) return null;
    if (vixPct != null && (vixPct < 10 || vixPct > 28)) return null;
    if (Math.abs(c.close - vwap) > 0.7 * atr) return null;
    return {
      side: 'NEUTRAL',
      instrument: 'IRON_CONDOR',
      stopPrice: null,
      targetPrice: null,
      trailAtrMult: 0,
      reason: `Range-bound NSE Iron Condor near VWAP (ADX=${adxVal.toFixed(1)}, VIX=${(vixPct ?? 14).toFixed(1)}%)`
    };
  }

  return null;
}
