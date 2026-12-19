// NSE F&O Execution, Cost Model, and Position Manager (Paper Trading Only)

import { bsmPrice, futuresPrice, getNextExpiryTimeMs, roundToStrike, timeToExpiryYears, timeToNextExpiryYears } from './bsm.mjs';
import { toIST } from './market_data.mjs';

export function computeNseFees(instrument, sideAction, turnover, legs = 1, cfg) {
  const brok = (cfg.brokerage_per_order || 20) * legs;
  if (instrument === 'FUTURES') {
    const stt = sideAction === 'SELL' ? turnover * (cfg.futures_stt_sell || 0.0002) : 0;
    const other = turnover * (cfg.futures_other_charges || 0.00005);
    return brok + stt + other;
  }
  const stt = sideAction === 'SELL' ? turnover * (cfg.options_stt_sell || 0.001) : 0;
  const other = turnover * (cfg.options_other_charges || 0.0006);
  return brok + stt + other;
}

export function priceIronCondorLegs(spot, legs, tsMs, r, sigma, expiryWeekday, expiryTimeMs = null) {
  const T = expiryTimeMs != null
    ? timeToExpiryYears(tsMs, expiryTimeMs)
    : timeToNextExpiryYears(tsMs, expiryWeekday);
  const sCE = bsmPrice(spot, legs.shortCE, T, r, sigma, 'CE');
  const lCE = bsmPrice(spot, legs.longCE, T, r, sigma, 'CE');
  const sPE = bsmPrice(spot, legs.shortPE, T, r, sigma, 'PE');
  const lPE = bsmPrice(spot, legs.longPE, T, r, sigma, 'PE');
  const netSpreadValue = (sCE.price + sPE.price) - (lCE.price + lPE.price);
  return {
    netSpreadValue: Math.max(netSpreadValue, 0.5),
    sCE, lCE, sPE, lPE,
    netDelta: (-sCE.delta + lCE.delta - sPE.delta + lPE.delta),
    netTheta: (-sCE.theta + lCE.theta - sPE.theta + lPE.theta)
  };
}

export function openNsePosition({
  id, strategyId, symbol, symCfg, signal, spot, atr, tsMs, vixAnnual, equity, freeMargin, cfg
}) {
  const expiryTimeMs = getNextExpiryTimeMs(tsMs, symCfg.expiry_weekday);
  const T = timeToExpiryYears(tsMs, expiryTimeMs);
  const r = cfg.risk_free_rate || 0.0675;
  const riskBudget = equity * (cfg.risk_per_trade_pct || 0.015);
  const lotSize = symCfg.lot_size;

  if (signal.instrument === 'FUTURES') {
    const rawFut = futuresPrice(spot, T, r);
    const slip = rawFut * ((cfg.futures_slippage_bps || 2) / 10000);
    const entryPrice = signal.side === 'LONG' ? rawFut + slip : rawFut - slip;
    const stopDist = Math.max(Math.abs(spot - signal.stopPrice), atr * 0.8);
    const marginPerLot = entryPrice * lotSize * (symCfg.futures_margin_pct || 0.12);

    const maxLotsByRisk = Math.floor(riskBudget / (stopDist * lotSize));
    const maxLotsByMargin = Math.floor((freeMargin * 0.90) / marginPerLot);
    const lots = Math.max(0, Math.min(Math.max(1, maxLotsByRisk), maxLotsByMargin, 4));
    if (lots < 1 || marginPerLot > freeMargin) return null;

    const qty = lots * lotSize;
    const turnover = entryPrice * qty;
    const entryFee = computeNseFees('FUTURES', signal.side === 'LONG' ? 'BUY' : 'SELL', turnover, 1, cfg);

    return {
      id,
      strategyId,
      symbol,
      instrument: 'FUTURES',
      contractLabel: `${symbol} FUT`,
      side: signal.side,
      lots,
      qty,
      entryTime: tsMs,
      entrySpot: spot,
      entryPrice,
      currentPrice: entryPrice,
      stopUnderlying: signal.stopPrice,
      targetUnderlying: signal.targetPrice,
      initialRiskUnderlying: stopDist,
      trailAtrMult: signal.trailAtrMult || 1.2,
      trailingActive: false,
      marginUsed: marginPerLot * lots,
      entryFee,
      unrealizedPnl: -entryFee,
      reason: signal.reason
    };
  }

  if (signal.instrument === 'OPTION_BUY') {
    const optType = signal.side === 'LONG' ? 'CE' : 'PE';
    const strike = roundToStrike(spot, symCfg.strike_step);
    const g = bsmPrice(spot, strike, T, r, vixAnnual, optType);
    const slip = g.price * (cfg.options_slippage_pct || 0.0035);
    const entryPrice = g.price + slip;
    const stopDistUnderlying = Math.max(Math.abs(spot - signal.stopPrice), atr * 0.8);
    const estPremiumRisk = Math.max(entryPrice * 0.30, Math.abs(g.delta) * stopDistUnderlying);

    const maxLotsByRisk = Math.floor(riskBudget / (estPremiumRisk * lotSize));
    const premiumPerLot = entryPrice * lotSize;
    const maxLotsByMargin = Math.floor((freeMargin * (cfg.option_max_margin_pct ?? 0.25)) / premiumPerLot);
    const lots = Math.max(0, Math.min(Math.max(1, maxLotsByRisk), maxLotsByMargin, 6));
    if (lots < 1 || premiumPerLot > freeMargin) return null;

    const qty = lots * lotSize;
    const turnover = entryPrice * qty;
    const entryFee = computeNseFees('OPTION_BUY', 'BUY', turnover, 1, cfg);

    return {
      id,
      strategyId,
      symbol,
      instrument: 'OPTION_BUY',
      contractLabel: `${symbol} ${strike} ${optType}`,
      optionType: optType,
      strike,
      expiryWeekday: symCfg.expiry_weekday,
      expiryTimeMs,
      side: signal.side,
      lots,
      qty,
      entryTime: tsMs,
      entrySpot: spot,
      entryPrice,
      currentPrice: entryPrice,
      greeks: { delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega, iv: g.iv },
      stopUnderlying: signal.stopPrice,
      targetUnderlying: signal.targetPrice,
      premiumStop: entryPrice * 0.68,
      initialRiskUnderlying: stopDistUnderlying,
      trailAtrMult: signal.trailAtrMult || 1.2,
      trailingActive: false,
      marginUsed: turnover,
      entryFee,
      unrealizedPnl: -entryFee,
      reason: signal.reason
    };
  }

  if (signal.instrument === 'IRON_CONDOR') {
    const step = symCfg.strike_step;
    const oneDayMove = spot * (vixAnnual / Math.sqrt(252));
    const shortDist = Math.max(step * 2, roundToStrike(oneDayMove * 0.9, step));
    const wingDist = Math.max(step * 3, roundToStrike(shortDist * 0.8, step));
    const atm = roundToStrike(spot, step);

    const legs = {
      shortCE: atm + shortDist,
      longCE: atm + shortDist + wingDist,
      shortPE: atm - shortDist,
      longPE: atm - shortDist - wingDist
    };

    const priced = priceIronCondorLegs(spot, legs, tsMs, r, vixAnnual, symCfg.expiry_weekday, expiryTimeMs);
    const slip = priced.netSpreadValue * (cfg.options_slippage_pct || 0.0035) * 2;
    const entryCredit = priced.netSpreadValue - slip;
    if (entryCredit < 8) return null;

    const marginPerLot = symCfg.spread_margin_per_lot || 65000;
    const maxLossPerLot = Math.max((entryCredit * 0.75) * lotSize, 1500);
    const maxLotsByRisk = Math.floor(riskBudget / maxLossPerLot);
    const maxLotsByMargin = Math.floor((freeMargin * 0.45) / marginPerLot);
    const lots = Math.max(0, Math.min(Math.max(1, maxLotsByRisk), maxLotsByMargin, 3));
    if (lots < 1 || marginPerLot > freeMargin) return null;

    const qty = lots * lotSize;
    const sellTurnover = (priced.sCE.price + priced.sPE.price) * qty;
    const buyTurnover = (priced.lCE.price + priced.lPE.price) * qty;
    const entryFee =
      computeNseFees('IRON_CONDOR', 'SELL', sellTurnover, 2, cfg) +
      computeNseFees('IRON_CONDOR', 'BUY', buyTurnover, 2, cfg);

    return {
      id,
      strategyId,
      symbol,
      instrument: 'IRON_CONDOR',
      contractLabel: `${symbol} IC ${legs.longPE}/${legs.shortPE}-${legs.shortCE}/${legs.longCE}`,
      legs,
      expiryWeekday: symCfg.expiry_weekday,
      expiryTimeMs,
      side: 'NEUTRAL',
      lots,
      qty,
      entryTime: tsMs,
      entrySpot: spot,
      entryPrice: entryCredit,
      currentPrice: entryCredit,
      greeks: { delta: priced.netDelta, theta: priced.netTheta, iv: vixAnnual },
      marginUsed: marginPerLot * lots,
      entryFee,
      unrealizedPnl: -entryFee,
      reason: signal.reason
    };
  }

  return null;
}

export function updateNsePosition(pos, candle, atr, vixAnnual, cfg) {
  const ist = toIST(candle.time);
  const r = cfg.risk_free_rate || 0.0675;
  const spot = candle.close;
  const forceSquareOff = ist.hmStr >= (cfg.square_off_ist || '15:15');

  if (pos.instrument === 'FUTURES') {
    const T = timeToNextExpiryYears(candle.time, cfg.symbols[pos.symbol].expiry_weekday);
    const rawFut = futuresPrice(spot, T, r);
    const slip = rawFut * ((cfg.futures_slippage_bps || 2) / 10000);

    let exitReason = null;
    let exitSpot = spot;
    if (pos.side === 'LONG') {
      if (candle.low <= pos.stopUnderlying) {
        exitReason = pos.trailingActive ? 'TRAILING_SL' : 'STOP_LOSS';
        exitSpot = pos.stopUnderlying;
      } else if (candle.high >= pos.targetUnderlying) {
        exitReason = 'TAKE_PROFIT';
        exitSpot = pos.targetUnderlying;
      }
    } else {
      if (candle.high >= pos.stopUnderlying) {
        exitReason = pos.trailingActive ? 'TRAILING_SL' : 'STOP_LOSS';
        exitSpot = pos.stopUnderlying;
      } else if (candle.low <= pos.targetUnderlying) {
        exitReason = 'TAKE_PROFIT';
        exitSpot = pos.targetUnderlying;
      }
    }

    if (!exitReason && forceSquareOff) {
      exitReason = 'EOD_SQUARE_OFF';
      exitSpot = spot;
    }

    if (!exitReason && atr > 0) {
      const favMove = pos.side === 'LONG' ? (spot - pos.entrySpot) : (pos.entrySpot - spot);
      if (favMove >= pos.initialRiskUnderlying * 1.4) {
        pos.trailingActive = true;
        if (pos.side === 'LONG') {
          pos.stopUnderlying = Math.max(pos.stopUnderlying, pos.entrySpot + 0.25 * pos.initialRiskUnderlying, spot - pos.trailAtrMult * atr);
        } else {
          pos.stopUnderlying = Math.min(pos.stopUnderlying, pos.entrySpot - 0.25 * pos.initialRiskUnderlying, spot + pos.trailAtrMult * atr);
        }
      }
    }

    const markFut = futuresPrice(exitSpot, T, r);
    const exitPrice = pos.side === 'LONG' ? markFut - slip : markFut + slip;
    const grossPnl = (pos.side === 'LONG' ? (exitPrice - pos.entryPrice) : (pos.entryPrice - exitPrice)) * pos.qty;
    pos.currentPrice = rawFut;

    if (exitReason) {
      const exitFee = computeNseFees('FUTURES', pos.side === 'LONG' ? 'SELL' : 'BUY', exitPrice * pos.qty, 1, cfg);
      const netPnl = grossPnl - pos.entryFee - exitFee;
      return { closed: true, exitReason, exitPrice, exitSpot, exitFee, grossPnl, netPnl };
    }
    pos.unrealizedPnl = grossPnl - pos.entryFee;
    return { closed: false };
  }

  if (pos.instrument === 'OPTION_BUY') {
    const T = pos.expiryTimeMs != null
      ? timeToExpiryYears(candle.time, pos.expiryTimeMs)
      : timeToNextExpiryYears(candle.time, pos.expiryWeekday);
    const g = bsmPrice(spot, pos.strike, T, r, vixAnnual, pos.optionType);
    const slip = g.price * (cfg.options_slippage_pct || 0.0035);
    const markBid = Math.max(0.5, g.price - slip);

    let exitReason = null;
    if (pos.side === 'LONG') {
      if (candle.low <= pos.stopUnderlying || markBid <= pos.premiumStop) {
        exitReason = pos.trailingActive ? 'TRAILING_SL' : 'STOP_LOSS';
      } else if (candle.high >= pos.targetUnderlying) {
        exitReason = 'TAKE_PROFIT';
      }
    } else {
      if (candle.high >= pos.stopUnderlying || markBid <= pos.premiumStop) {
        exitReason = pos.trailingActive ? 'TRAILING_SL' : 'STOP_LOSS';
      } else if (candle.low <= pos.targetUnderlying) {
        exitReason = 'TAKE_PROFIT';
      }
    }
    if (!exitReason && forceSquareOff) exitReason = 'EOD_SQUARE_OFF';

    if (!exitReason && atr > 0) {
      const favMove = pos.side === 'LONG' ? (spot - pos.entrySpot) : (pos.entrySpot - spot);
      if (favMove >= pos.initialRiskUnderlying * 1.4) {
        pos.trailingActive = true;
        if (pos.side === 'LONG') {
          pos.stopUnderlying = Math.max(pos.stopUnderlying, pos.entrySpot + 0.25 * pos.initialRiskUnderlying, spot - pos.trailAtrMult * atr);
        } else {
          pos.stopUnderlying = Math.min(pos.stopUnderlying, pos.entrySpot - 0.25 * pos.initialRiskUnderlying, spot + pos.trailAtrMult * atr);
        }
      }
    }

    pos.currentPrice = g.price;
    pos.greeks = { delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega, iv: g.iv };
    const grossPnl = (markBid - pos.entryPrice) * pos.qty;

    if (exitReason) {
      const exitFee = computeNseFees('OPTION_BUY', 'SELL', markBid * pos.qty, 1, cfg);
      const netPnl = grossPnl - pos.entryFee - exitFee;
      return { closed: true, exitReason, exitPrice: markBid, exitSpot: spot, exitFee, grossPnl, netPnl };
    }
    pos.unrealizedPnl = grossPnl - pos.entryFee;
    return { closed: false };
  }

  if (pos.instrument === 'IRON_CONDOR') {
    const priced = priceIronCondorLegs(spot, pos.legs, candle.time, r, vixAnnual, pos.expiryWeekday, pos.expiryTimeMs ?? null);
    const slip = priced.netSpreadValue * (cfg.options_slippage_pct || 0.0035) * 2;
    const buyBackCost = priced.netSpreadValue + slip;
    const grossPnl = (pos.entryPrice - buyBackCost) * pos.qty;

    pos.currentPrice = priced.netSpreadValue;
    pos.greeks = { delta: priced.netDelta, theta: priced.netTheta, iv: vixAnnual };

    let exitReason = null;
    if (candle.high >= pos.legs.shortCE || candle.low <= pos.legs.shortPE || buyBackCost >= pos.entryPrice * 1.75) {
      exitReason = 'STOP_LOSS';
    } else if (buyBackCost <= pos.entryPrice * 0.55) {
      exitReason = 'TAKE_PROFIT';
    } else if (forceSquareOff) {
      exitReason = 'EOD_SQUARE_OFF';
    }

    if (exitReason) {
      const buyTurnover = (priced.sCE.price + priced.sPE.price) * pos.qty;
      const sellTurnover = (priced.lCE.price + priced.lPE.price) * pos.qty;
      const exitFee =
        computeNseFees('IRON_CONDOR', 'BUY', buyTurnover, 2, cfg) +
        computeNseFees('IRON_CONDOR', 'SELL', sellTurnover, 2, cfg);
      const netPnl = grossPnl - pos.entryFee - exitFee;
      return { closed: true, exitReason, exitPrice: buyBackCost, exitSpot: spot, exitFee, grossPnl, netPnl };
    }
    pos.unrealizedPnl = grossPnl - pos.entryFee;
    return { closed: false };
  }

  return { closed: false };
}
