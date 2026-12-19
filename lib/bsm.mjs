// Pure-JS Black-Scholes-Merton Option Pricing & Greeks (NSE F&O)

function erf(x) {
  const sign = x >= 0 ? 1 : -1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return sign * y;
}

export function normCDF(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

export function normPDF(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function bsmPrice(S, K, T, r, sigma, type = 'CE') {
  const safeT = Math.max(T, 1 / (365 * 24 * 12));
  const safeSigma = Math.min(Math.max(sigma, 0.08), 0.80);
  const sqrtT = Math.sqrt(safeT);
  const d1 = (Math.log(S / K) + (r + 0.5 * safeSigma * safeSigma) * safeT) / (safeSigma * sqrtT);
  const d2 = d1 - safeSigma * sqrtT;
  const disc = Math.exp(-r * safeT);

  let price, delta, thetaAnnual;
  if (type === 'CE') {
    price = S * normCDF(d1) - K * disc * normCDF(d2);
    delta = normCDF(d1);
    thetaAnnual = -(S * normPDF(d1) * safeSigma) / (2 * sqrtT) - r * K * disc * normCDF(d2);
  } else {
    price = K * disc * normCDF(-d2) - S * normCDF(-d1);
    delta = normCDF(d1) - 1;
    thetaAnnual = -(S * normPDF(d1) * safeSigma) / (2 * sqrtT) + r * K * disc * normCDF(-d2);
  }

  const gamma = normPDF(d1) / (S * safeSigma * sqrtT);
  const vega = (S * normPDF(d1) * sqrtT) / 100;
  const thetaPerDay = thetaAnnual / 365;

  return {
    price: Math.max(price, 0.5),
    delta,
    gamma,
    theta: thetaPerDay,
    vega,
    iv: safeSigma
  };
}

export function futuresPrice(S, T, r = 0.0675) {
  const safeT = Math.max(T, 1 / 365);
  return S * Math.exp(r * safeT);
}

export function roundToStrike(price, step) {
  return Math.round(price / step) * step;
}

export function getNextExpiryTimeMs(timestampMs, expiryWeekday = 4) {
  const istOffsetMs = 5.5 * 3600 * 1000;
  const ist = new Date(timestampMs + istOffsetMs);
  const dow = ist.getUTCDay();
  const hour = ist.getUTCHours() + ist.getUTCMinutes() / 60;

  let daysAhead = (expiryWeekday - dow + 7) % 7;
  if (daysAhead === 0 && hour >= 15.0) {
    daysAhead = 7;
  }
  const expiryIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, 15, 30, 0);
  return expiryIst - istOffsetMs;
}

export function timeToExpiryYears(timestampMs, expiryTimeMs) {
  const hoursRemaining = Math.max((expiryTimeMs - timestampMs) / 3600000, 0.5);
  return hoursRemaining / (365 * 24);
}

export function timeToNextExpiryYears(timestampMs, expiryWeekday = 4) {
  return timeToExpiryYears(timestampMs, getNextExpiryTimeMs(timestampMs, expiryWeekday));
}
