// Live 15-Min (or 5-Min) Market Data Fetcher for Indian NSE Indices, F&O Stocks & India VIX (Yahoo Finance)

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) NsePaperTrader15m/1.0';

async function fetchJson(url, opts = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...opts,
      headers: { 'User-Agent': USER_AGENT, ...(opts.headers || {}) },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYahoo(yahooSymbol, interval = '15m', range = '10d') {
  const encoded = encodeURIComponent(yahooSymbol);
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastErr = null;

  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encoded}?interval=${interval}&range=${range}&includePrePost=false`;
      const data = await fetchJson(url);
      const result = data?.chart?.result?.[0];
      if (!result || !result.timestamp) throw new Error('Missing chart result');

      const ts = result.timestamp;
      const quote = result.indicators?.quote?.[0] || {};
      const candles = [];

      for (let i = 0; i < ts.length; i++) {
        const o = quote.open?.[i];
        const h = quote.high?.[i];
        const l = quote.low?.[i];
        const c = quote.close?.[i];
        const v = quote.volume?.[i] ?? 0;
        if (o == null || h == null || l == null || c == null) continue;
        candles.push({
          time: ts[i] * 1000,
          open: Number(o),
          high: Number(h),
          low: Number(l),
          close: Number(c),
          volume: Number(v) || 0
        });
      }
      if (candles.length === 0) throw new Error('Empty candle series');
      return { candles, meta: result.meta || {}, source: host };
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Failed to fetch Yahoo ${interval}/${range} for ${yahooSymbol}: ${lastErr?.message}`);
}

export async function fetchYahoo5m(yahooSymbol, range = '5d') {
  return fetchYahoo(yahooSymbol, '5m', range);
}

export function toIST(timestampMs) {
  const ist = new Date(timestampMs + 5.5 * 3600 * 1000);
  const dateStr = ist.toISOString().slice(0, 10);
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const dow = ist.getUTCDay();
  const hmStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { dateStr, hour, minute, dow, hmStr };
}

export function isNseMarketOpen(nowMs = Date.now(), cfg = null) {
  const ist = toIST(nowMs);
  if (ist.dow === 0 || ist.dow === 6) return false;
  const openHm = cfg?.market_open_ist || '09:15';
  const closeHm = cfg?.market_close_ist || '15:25';
  return ist.hmStr >= openHm && ist.hmStr <= closeHm;
}

export function realizedVolAnnualized(candles, barsPerDay = 25, lookback = 50) {
  if (candles.length < 15) return 0.22;
  const slice = candles.slice(-lookback);
  const rets = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1].close > 0 && slice[i].close > 0) {
      rets.push(Math.log(slice[i].close / slice[i - 1].close));
    }
  }
  if (rets.length < 5) return 0.22;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  const ann = Math.sqrt(variance * barsPerDay * 252);
  return Math.min(Math.max(ann, 0.14), 0.70);
}
