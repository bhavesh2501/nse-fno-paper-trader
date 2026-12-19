// Standalone Live 15-Minute Paper-Trading Runner for Indian NSE F&O (Indices + Top Validated F&O Stocks)
// PAPER TRADING ONLY — Zero real money, zero broker logins.
// Usage:
//   node trader.mjs --run            (execute one live 15-min paper-trading cycle)
//   node trader.mjs --report         (print current daily summary report)
//   node trader.mjs --recap          (send current daily recap to Telegram immediately)
//   node trader.mjs --test-telegram  (send a test message to Telegram)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchYahoo, isNseMarketOpen, realizedVolAnnualized, toIST } from './lib/market_data.mjs';
import { computeAllIndicators } from './lib/indicators.mjs';
import { STRATEGY_META, buildNseOpeningRanges, evaluateStrategy } from './lib/strategies.mjs';
import { openNsePosition, updateNsePosition } from './lib/execution.mjs';
import { isTelegramConfigured, sendTelegram } from './lib/telegram.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const REPORTS_DIR = path.join(__dirname, 'reports');
const PORTFOLIO_PATH = path.join(DATA_DIR, 'portfolio.json');
const ACTIVE_STRAT_PATH = path.join(DATA_DIR, 'active_strategies.json');
const TRADES_CSV_PATH = path.join(DATA_DIR, 'trades.csv');
const DAILY_REPORT_PATH = path.join(REPORTS_DIR, 'daily_summary.md');

function loadConfig() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
}

function fmtIst(tsMs) {
  const ist = toIST(tsMs);
  return `${ist.dateStr} ${ist.hmStr} IST`;
}

function initPortfolio(cfg, nowMs) {
  const ist = toIST(nowMs);
  return {
    createdAtIst: fmtIst(nowMs),
    lastRunIst: null,
    lastDailySummaryDateIst: null,
    tradeSeq: 0,
    currency: cfg.currency,
    startingCapital: cfg.starting_capital,
    cash: cfg.starting_capital,
    dayDateIst: ist.dateStr,
    dayStartEquity: cfg.starting_capital,
    realizedPnl: 0,
    totalFees: 0,
    peakEquity: cfg.starting_capital,
    maxDrawdownPct: 0,
    openPositions: [],
    closedTrades: [],
    lastProcessedBar: {},
    lastVix: 14.0,
    recentRuns: []
  };
}

function loadPortfolio(cfg, nowMs) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  if (!fs.existsSync(PORTFOLIO_PATH)) {
    const p = initPortfolio(cfg, nowMs);
    fs.writeFileSync(PORTFOLIO_PATH, JSON.stringify(p, null, 2));
    return p;
  }
  return JSON.parse(fs.readFileSync(PORTFOLIO_PATH, 'utf8'));
}

function ensureTradesCsv() {
  if (!fs.existsSync(TRADES_CSV_PATH)) {
    const header = [
      'trade_id', 'strategy', 'symbol', 'contract', 'side', 'qty',
      'entry_time_ist', 'exit_time_ist', 'entry_price', 'exit_price',
      'gross_pnl', 'fees', 'net_pnl', 'exit_reason', 'notes'
    ].join(',') + '\n';
    fs.writeFileSync(TRADES_CSV_PATH, header);
  }
}

function appendTradeCsv(rec) {
  ensureTradesCsv();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const row = [
    rec.id, rec.strategyId, rec.symbol, rec.contractLabel, rec.side, rec.qty,
    rec.entryTimeIst, rec.exitTimeIst, rec.entryPrice?.toFixed(2), rec.exitPrice?.toFixed(2),
    rec.grossPnl?.toFixed(2), rec.totalFee?.toFixed(2), rec.netPnl?.toFixed(2),
    rec.exitReason, rec.reason
  ].map(esc).join(',') + '\n';
  fs.appendFileSync(TRADES_CSV_PATH, row);
}

function calcEquity(book) {
  const unrealized = book.openPositions.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);
  const equity = book.cash + unrealized;
  if (equity > book.peakEquity) book.peakEquity = equity;
  const dd = book.peakEquity > 0 ? ((book.peakEquity - equity) / book.peakEquity) * 100 : 0;
  if (dd > book.maxDrawdownPct) book.maxDrawdownPct = dd;
  return { equity, unrealized };
}

function usedMargin(book) {
  return book.openPositions.reduce((s, p) => s + (p.marginUsed || 0), 0);
}

function resetDailyIfNewDay(book, todayIst) {
  if (book.dayDateIst !== todayIst) {
    const { equity } = calcEquity(book);
    book.dayDateIst = todayIst;
    book.dayStartEquity = equity;
  }
}

function summarizeBook(book, todayIst) {
  const { equity, unrealized } = calcEquity(book);
  const totalPnl = equity - book.startingCapital;
  const totalRetPct = (totalPnl / book.startingCapital) * 100;
  const dayPnl = equity - book.dayStartEquity;
  const dayRetPct = book.dayStartEquity > 0 ? (dayPnl / book.dayStartEquity) * 100 : 0;
  const allClosed = book.closedTrades || [];
  const todayClosed = allClosed.filter(t => t.exitTimeIst?.startsWith(todayIst));
  const wins = allClosed.filter(t => t.netPnl > 0).length;
  const winRate = allClosed.length > 0 ? (wins / allClosed.length) * 100 : 0;
  return { equity, unrealized, totalPnl, totalRetPct, dayPnl, dayRetPct, totalTrades: allClosed.length, todayTrades: todayClosed, winRate };
}

async function runCycle(book, activeStrats, cfg, nowMs, events, tradeAlerts) {
  const ist = toIST(nowMs);
  resetDailyIfNewDay(book, ist.dateStr);

  const interval = cfg.interval || '15m';
  const range = cfg.range || '10d';
  const barsPerDay = interval === '15m' ? 25 : 75;

  const marketOpen = isNseMarketOpen(nowMs, cfg);
  if (!marketOpen && book.openPositions.length === 0) {
    return { status: 'CLOSED (Mon-Fri 09:15-15:25 IST)', prices: {} };
  }

  let vixPct = book.lastVix || 14.0;
  try {
    const vixRes = await fetchYahoo('^INDIAVIX', interval, range);
    vixPct = vixRes.candles.at(-1).close;
    book.lastVix = vixPct;
  } catch (err) {
    events.push(`[NSE WARN] VIX fetch failed, fallback ${vixPct.toFixed(2)}%: ${err.message}`);
  }
  const indexVixAnnual = Math.min(Math.max(vixPct / 100, 0.09), 0.65);

  const prices = {};
  for (const [symbol, symCfg] of Object.entries(cfg.symbols)) {
    let res;
    try {
      res = await fetchYahoo(symCfg.yahoo_symbol, interval, range);
    } catch (err) {
      events.push(`[NSE ERROR] ${symbol} fetch failed: ${err.message}`);
      continue;
    }

    const candles = res.candles;
    if (candles.length < 60) continue;
    const ind = computeAllIndicators(candles);
    const orbRanges = buildNseOpeningRanges(candles);
    if (interval === '15m') {
      for (const v of orbRanges.values()) if (v.count >= 1) v.count = 2;
    }

    const liveBar = candles.at(-1);
    const closedIdx = candles.length >= 2 ? candles.length - 2 : candles.length - 1;
    const closedBar = candles[closedIdx];
    const atr = ind.atr14[closedIdx] || (closedBar.high - closedBar.low);
    const effVolAnnual = symCfg.is_stock
      ? realizedVolAnnualized(candles, barsPerDay, 50)
      : indexVixAnnual;
    prices[symbol] = liveBar.close;

    const remaining = [];
    for (const pos of book.openPositions) {
      if (pos.symbol !== symbol) {
        remaining.push(pos);
        continue;
      }
      const upd = updateNsePosition(pos, liveBar, atr, effVolAnnual, cfg);
      if (upd.closed) {
        book.cash += upd.netPnl;
        book.realizedPnl += upd.netPnl;
        book.totalFees += pos.entryFee + upd.exitFee;
        const closedRec = {
          id: pos.id,
          strategyId: pos.strategyId,
          symbol: pos.symbol,
          contractLabel: pos.contractLabel,
          side: pos.side,
          qty: pos.qty,
          entryTime: pos.entryTime,
          exitTime: nowMs,
          entryTimeIst: fmtIst(pos.entryTime),
          exitTimeIst: fmtIst(nowMs),
          entryPrice: pos.entryPrice,
          exitPrice: upd.exitPrice,
          grossPnl: upd.grossPnl,
          totalFee: pos.entryFee + upd.exitFee,
          netPnl: upd.netPnl,
          exitReason: upd.exitReason,
          reason: pos.reason
        };
        book.closedTrades.push(closedRec);
        appendTradeCsv(closedRec);
        const msg = `CLOSED NSE ${pos.contractLabel} [${upd.exitReason}] | Entry ${pos.entryPrice.toFixed(2)} -> Exit ${upd.exitPrice.toFixed(2)} | Net: INR ${upd.netPnl >= 0 ? '+' : ''}${upd.netPnl.toFixed(2)}`;
        events.push(msg);
        tradeAlerts.push(msg);
      } else {
        remaining.push(pos);
      }
    }
    book.openPositions = remaining;

    if (!marketOpen) continue;
    if (book.lastProcessedBar[symbol] === closedBar.time) continue;
    book.lastProcessedBar[symbol] = closedBar.time;

    const { equity } = calcEquity(book);
    const dayPnl = equity - book.dayStartEquity;
    if (dayPnl <= -(book.dayStartEquity * cfg.max_daily_loss_pct)) {
      events.push(`[NSE RISK] Daily loss limit hit (INR ${dayPnl.toFixed(2)}), skipping new entries.`);
      continue;
    }

    for (const stratEntry of activeStrats) {
      if (book.openPositions.length >= cfg.max_open_positions) break;
      if (book.openPositions.some(p => p.symbol === symbol && p.strategyId === stratEntry.id)) continue;

      const sig = evaluateStrategy(stratEntry.id, {
        candles,
        ind,
        i: closedIdx,
        orbRanges,
        vixPct: symCfg.is_stock ? effVolAnnual * 100 : vixPct
      });
      if (!sig) continue;

      const maxUsableMargin = equity * cfg.max_margin_utilization;
      const freeMargin = Math.max(0, maxUsableMargin - usedMargin(book));
      const scaledCfg = { ...cfg, risk_per_trade_pct: cfg.risk_per_trade_pct * (stratEntry.sizeMultiplier || 1.0) };

      const pos = openNsePosition({
        id: `NSE-${++book.tradeSeq}`,
        strategyId: stratEntry.id,
        symbol,
        symCfg,
        signal: sig,
        spot: liveBar.close,
        atr,
        tsMs: nowMs,
        vixAnnual: effVolAnnual,
        equity,
        freeMargin,
        cfg: scaledCfg
      });

      if (pos) {
        book.openPositions.push(pos);
        const msg = `OPENED NSE ${pos.side} ${pos.contractLabel} x${pos.lots} lots @ INR ${pos.entryPrice.toFixed(2)} | Spot ${liveBar.close.toFixed(1)} | ${sig.reason}`;
        events.push(msg);
        tradeAlerts.push(msg);
      } else {
        events.push(`[SKIP] ${symbol} ${sig.side} ${sig.instrument} skipped (1 lot exceeds free margin INR ${freeMargin.toFixed(0)})`);
      }
    }
  }

  return { status: marketOpen ? `OPEN 15m (VIX ${vixPct.toFixed(2)}%)` : 'CLOSED (Positions Updated)', prices };
}

function writeDailyReport(book, activeStrats, statusObj, nowMs, cfg) {
  const ist = toIST(nowMs);
  const sum = summarizeBook(book, ist.dateStr);

  const openRows = !book.openPositions.length
    ? '_No open positions._'
    : [
        '| ID | Contract | Strategy | Side | Qty | Entry | Current | SL / Target | Unrealized PnL |',
        '|---|---|---|---|---:|---:|---:|---|---:|',
        ...book.openPositions.map(p => {
          const sltp = p.instrument === 'IRON_CONDOR'
            ? `PE ${p.legs.shortPE} / CE ${p.legs.shortCE}`
            : `${p.stopUnderlying?.toFixed(2)} / ${p.targetUnderlying?.toFixed(2)}`;
          return `| ${p.id} | ${p.contractLabel} | \`${p.strategyId}\` | ${p.side} | ${p.qty} | ${p.entryPrice.toFixed(2)} | ${p.currentPrice.toFixed(2)} | ${sltp} | INR ${p.unrealizedPnl.toFixed(2)} |`;
        })
      ].join('\n');

  const closedRows = !sum.todayTrades.length
    ? '_No closed trades today yet._'
    : [
        '| ID | Contract | Strategy | Side | Entry -> Exit | Exit Reason | Fees | Net PnL |',
        '|---|---|---|---|---|---|---:|---:|',
        ...sum.todayTrades.slice(-25).map(t =>
          `| ${t.id} | ${t.contractLabel} | \`${t.strategyId}\` | ${t.side} | ${t.entryPrice.toFixed(2)} -> ${t.exitPrice.toFixed(2)} | ${t.exitReason} | INR ${t.totalFee.toFixed(2)} | INR ${t.netPnl.toFixed(2)} |`
        )
      ].join('\n');

  const activeList = activeStrats.map(s => {
    const meta = STRATEGY_META[s.id];
    return `- **${meta?.name || s.id}** (\`${s.id}\`) — Timeframe: \`${cfg.interval || '15m'}\`, Status: \`${s.status}\``;
  }).join('\n');

  const md = `# Indian NSE F&O Paper Trading (15-Min) — Live Report

- **Last Updated**: ${fmtIst(nowMs)}
- **Mode**: Paper Trading ONLY (Zero Real Money / Simulated NSE Brokerage, STT & Slippage)
- **Market Status**: ${statusObj.status}
- **Watchlist**: ${Object.keys(cfg.symbols).join(', ')}

---

## 1. Portfolio Snapshot (${ist.dateStr} IST)

| Starting Capital | Current Equity | Today's PnL | Total Net PnL | Unrealized | Closed Trades | Win Rate | Max DD | Total Fees |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| INR ${book.startingCapital.toFixed(2)} | **INR ${sum.equity.toFixed(2)}** | ${sum.dayPnl >= 0 ? '+' : ''}${sum.dayPnl.toFixed(2)} (${sum.dayRetPct.toFixed(2)}%) | ${sum.totalPnl >= 0 ? '+' : ''}${sum.totalPnl.toFixed(2)} (${sum.totalRetPct.toFixed(2)}%) | ${sum.unrealized.toFixed(2)} | ${sum.totalTrades} | ${sum.winRate.toFixed(1)}% | ${book.maxDrawdownPct.toFixed(2)}% | ${book.totalFees.toFixed(2)} |

---

## 2. Active Validated Strategies
${activeList}

---

## 3. Open Positions
${openRows}

---

## 4. Today's Closed Trades (${ist.dateStr} IST)
${closedRows}

---

## 5. Recent 15-Minute Activity
${(book.recentRuns || []).slice(-12).reverse().map(r => `- **${r.timeIst}**: ${r.summary}`).join('\n') || '_No runs logged yet._'}
`;

  fs.writeFileSync(DAILY_REPORT_PATH, md);
}

function formatDailyTelegram(book, statusObj, nowMs) {
  const ist = toIST(nowMs);
  const sum = summarizeBook(book, ist.dateStr);
  const openSummary = book.openPositions.length
    ? book.openPositions.map(p => `• ${p.contractLabel} (${p.side}): INR ${p.unrealizedPnl >= 0 ? '+' : ''}${p.unrealizedPnl.toFixed(2)}`).join('\n')
    : '• None';

  return [
    `🇮🇳 NSE F&O 15m Paper Trader — Daily Recap (${ist.dateStr} IST)`,
    `Status: ${statusObj.status}`,
    `Equity: INR ${sum.equity.toFixed(2)}`,
    `Today's PnL: INR ${sum.dayPnl >= 0 ? '+' : ''}${sum.dayPnl.toFixed(2)} (${sum.dayRetPct.toFixed(2)}%)`,
    `Total Net PnL: INR ${sum.totalPnl >= 0 ? '+' : ''}${sum.totalPnl.toFixed(2)} (${sum.totalRetPct.toFixed(2)}%)`,
    `Closed Today: ${sum.todayTrades.length} | All-Time: ${sum.totalTrades} (Win Rate ${sum.winRate.toFixed(1)}%)`,
    `Fees: INR ${book.totalFees.toFixed(2)} | Max DD: ${book.maxDrawdownPct.toFixed(2)}%`,
    `Open Positions:\n${openSummary}`
  ].join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const cfg = loadConfig();
  const nowMs = Date.now();
  const ist = toIST(nowMs);

  if (args.includes('--test-telegram')) {
    if (!isTelegramConfigured()) {
      console.log('Telegram not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
      return;
    }
    const r = await sendTelegram(`✅ NSE F&O 15m Paper Trader Telegram connected! (${fmtIst(nowMs)})`);
    console.log('Telegram test result:', r);
    return;
  }

  const activeStrats = fs.existsSync(ACTIVE_STRAT_PATH)
    ? JSON.parse(fs.readFileSync(ACTIVE_STRAT_PATH, 'utf8')).strategies || []
    : [{ id: 'vwap_ema_momentum', status: 'VALIDATED', sizeMultiplier: 1 }];

  const book = loadPortfolio(cfg, nowMs);

  if (args.includes('--report')) {
    console.log(fs.existsSync(DAILY_REPORT_PATH) ? fs.readFileSync(DAILY_REPORT_PATH, 'utf8') : 'No report yet.');
    return;
  }

  if (args.includes('--recap')) {
    if (!isTelegramConfigured()) {
      console.log('Telegram not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
      return;
    }
    const statusObj = {
      status: isNseMarketOpen(nowMs, cfg)
        ? `OPEN 15m (VIX ${(book.lastVix || 14.0).toFixed(2)}%)`
        : 'CLOSED (Mon-Fri 09:15-15:25 IST)'
    };
    const res = await sendTelegram(formatDailyTelegram(book, statusObj, nowMs));
    console.log('Telegram manual recap result:', res.sent ? 'SENT' : `FAILED (${res.error || 'unknown'})`);
    return;
  }

  const events = [];
  const tradeAlerts = [];
  const statusObj = await runCycle(book, activeStrats, cfg, nowMs, events, tradeAlerts);
  const sum = summarizeBook(book, ist.dateStr);

  book.lastRunIst = fmtIst(nowMs);
  const summaryLine = events.length > 0
    ? events.join(' | ')
    : `${statusObj.status} | Equity INR ${sum.equity.toFixed(2)} | Open=${book.openPositions.length}`;

  book.recentRuns.push({ timeIst: book.lastRunIst, summary: summaryLine });
  if (book.recentRuns.length > 50) book.recentRuns = book.recentRuns.slice(-50);

  if (tradeAlerts.length > 0 && isTelegramConfigured()) {
    const alertRes = await sendTelegram(`🇮🇳 NSE F&O 15m Alert (${book.lastRunIst})\n` + tradeAlerts.map(a => `• ${a}`).join('\n'));
    console.log('Telegram trade alert:', alertRes.sent ? 'SENT' : `FAILED (${alertRes.error || 'unknown'})`);
  }

  const summaryTime = cfg.daily_summary_ist || '19:00';
  if (ist.hmStr >= summaryTime && book.lastDailySummaryDateIst !== ist.dateStr) {
    if (isTelegramConfigured()) {
      const res = await sendTelegram(formatDailyTelegram(book, statusObj, nowMs));
      console.log(`Telegram daily recap (${ist.dateStr} IST):`, res.sent ? 'SENT' : `FAILED (${res.error || 'unknown'})`);
      if (res.sent) book.lastDailySummaryDateIst = ist.dateStr;
    } else {
      console.log(`Telegram daily recap (${ist.dateStr} IST): SKIPPED (Telegram not configured)`);
      book.lastDailySummaryDateIst = ist.dateStr;
    }
  }

  fs.writeFileSync(PORTFOLIO_PATH, JSON.stringify(book, null, 2));
  ensureTradesCsv();
  writeDailyReport(book, activeStrats, statusObj, nowMs, cfg);

  console.log(`=== NSE F&O 15m Paper Cycle @ ${book.lastRunIst} ===`);
  console.log(`Status : ${statusObj.status}`);
  console.log(`Equity : INR ${sum.equity.toFixed(2)} (Today: ${sum.dayPnl >= 0 ? '+' : ''}${sum.dayPnl.toFixed(2)}) | Open: ${book.openPositions.length} | Closed: ${sum.totalTrades}`);
  if (Object.keys(statusObj.prices).length) {
    console.log(`Prices : ${Object.entries(statusObj.prices).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(', ')}`);
  }
  if (events.length) {
    console.log('Events :');
    for (const e of events) console.log(`  - ${e}`);
  } else {
    console.log('Events : No entries or exits triggered on this 15-min bar.');
  }
}

main().catch(err => {
  console.error('[NSE TRADER ERROR]', err);
  process.exit(1);
});
