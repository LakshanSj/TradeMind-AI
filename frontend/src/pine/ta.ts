// Pure causal technical analysis helpers matching TradingView Pine Script v5 semantics.
// Missing / warmup values are represented as NaN (Pine `na`).

const isValid = (v: number | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

export function sma(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const v = src[j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out[i] = sum / n;
  }
  return out;
}

export function ema(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const alpha = 2 / (n + 1);
  const out = new Array<number>(src.length).fill(NaN);
  let prev = NaN;
  let warmSum = 0;
  let warmCount = 0;

  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!isValid(v)) {
      out[i] = prev;
      continue;
    }
    if (!isValid(prev)) {
      warmSum += v;
      warmCount++;
      if (warmCount === n) {
        prev = warmSum / n;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

export function rma(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const alpha = 1 / n;
  const out = new Array<number>(src.length).fill(NaN);
  let prev = NaN;
  let warmSum = 0;
  let warmCount = 0;

  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!isValid(v)) {
      out[i] = prev;
      continue;
    }
    if (!isValid(prev)) {
      warmSum += v;
      warmCount++;
      if (warmCount === n) {
        prev = warmSum / n;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

export function wma(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const denom = (n * (n + 1)) / 2;
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = src[i - j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      sum += v * (n - j);
    }
    if (ok) out[i] = sum / denom;
  }
  return out;
}

export function vwma(src: number[], vol: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let pvSum = 0;
    let vSum = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const p = src[j];
      const v = vol[j];
      if (!isValid(p) || !isValid(v)) {
        ok = false;
        break;
      }
      pvSum += p * v;
      vSum += v;
    }
    if (ok && vSum !== 0) out[i] = pvSum / vSum;
  }
  return out;
}

export function hma(src: number[], len: number): number[] {
  const n = Math.max(2, Math.floor(len));
  const half = Math.max(1, Math.floor(n / 2));
  const root = Math.max(1, Math.floor(Math.sqrt(n)));
  const wHalf = wma(src, half);
  const wFull = wma(src, n);
  const diff = src.map((_, i) =>
    isValid(wHalf[i]) && isValid(wFull[i]) ? 2 * wHalf[i] - wFull[i] : NaN
  );
  return wma(diff, root);
}

export function alma(src: number[], len: number, offset = 0.85, sigma = 6): number[] {
  const n = Math.max(1, Math.floor(len));
  const m = offset * (n - 1);
  const s = n / (sigma || 6);
  const weights: number[] = [];
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.exp(-((i - m) * (i - m)) / (2 * s * s));
    weights.push(w);
    norm += w;
  }
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = src[i - n + 1 + j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      sum += v * weights[j];
    }
    if (ok && norm > 0) out[i] = sum / norm;
  }
  return out;
}

export function swma(src: number[]): number[] {
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = 3; i < src.length; i++) {
    const a = src[i - 3];
    const b = src[i - 2];
    const c = src[i - 1];
    const d = src[i];
    if (isValid(a) && isValid(b) && isValid(c) && isValid(d)) {
      out[i] = a / 6 + b / 3 + c / 3 + d / 6;
    }
  }
  return out;
}

export function vwap(src: number[], vol: number[], times: number[]): number[] {
  const out = new Array<number>(src.length).fill(NaN);
  let cumPV = 0;
  let cumV = 0;
  let lastDay = -1;

  for (let i = 0; i < src.length; i++) {
    const t = times[i];
    const day = Number.isFinite(t) ? Math.floor(t / 86400) : lastDay;
    if (day !== lastDay) {
      cumPV = 0;
      cumV = 0;
      lastDay = day;
    }
    const p = src[i];
    const v = vol[i];
    if (isValid(p) && isValid(v)) {
      cumPV += p * v;
      cumV += v;
    }
    out[i] = cumV > 0 ? cumPV / cumV : NaN;
  }
  return out;
}

export function tr(high: number[], low: number[], close: number[], handleNa = false): number[] {
  const out = new Array<number>(high.length).fill(NaN);
  for (let i = 0; i < high.length; i++) {
    const h = high[i];
    const l = low[i];
    if (!isValid(h) || !isValid(l)) continue;
    const prevClose = i > 0 ? close[i - 1] : NaN;
    if (!isValid(prevClose)) {
      out[i] = handleNa ? h - l : NaN;
    } else {
      out[i] = Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
    }
  }
  return out;
}

export function atr(high: number[], low: number[], close: number[], len: number): number[] {
  return rma(tr(high, low, close, true), len);
}

export function change(src: number[], len = 1): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n; i < src.length; i++) {
    if (isValid(src[i]) && isValid(src[i - n])) {
      out[i] = src[i] - src[i - n];
    }
  }
  return out;
}

export function mom(src: number[], len: number): number[] {
  return change(src, len);
}

export function roc(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n; i < src.length; i++) {
    const prev = src[i - n];
    if (isValid(src[i]) && isValid(prev) && prev !== 0) {
      out[i] = ((src[i] - prev) / prev) * 100;
    }
  }
  return out;
}

export function rsi(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const gains = new Array<number>(src.length).fill(NaN);
  const losses = new Array<number>(src.length).fill(NaN);
  for (let i = 1; i < src.length; i++) {
    if (isValid(src[i]) && isValid(src[i - 1])) {
      const diff = src[i] - src[i - 1];
      gains[i] = diff > 0 ? diff : 0;
      losses[i] = diff < 0 ? -diff : 0;
    }
  }
  const avgGain = rma(gains, n);
  const avgLoss = rma(losses, n);
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = 0; i < src.length; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (!isValid(g) || !isValid(l)) continue;
    if (l === 0) out[i] = g === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + g / l);
  }
  return out;
}

export function macd(
  src: number[],
  fastLen: number,
  slowLen: number,
  signalLen: number
): [number[], number[], number[]] {
  const fast = ema(src, fastLen);
  const slow = ema(src, slowLen);
  const macdLine = src.map((_, i) =>
    isValid(fast[i]) && isValid(slow[i]) ? fast[i] - slow[i] : NaN
  );
  const signalLine = ema(macdLine, signalLen);
  const hist = macdLine.map((m, i) =>
    isValid(m) && isValid(signalLine[i]) ? m - signalLine[i] : NaN
  );
  return [macdLine, signalLine, hist];
}

export function variance(src: number[], len: number, biased = true): number[] {
  const n = Math.max(1, Math.floor(len));
  const means = sma(src, n);
  const out = new Array<number>(src.length).fill(NaN);
  const denom = biased ? n : Math.max(1, n - 1);
  for (let i = n - 1; i < src.length; i++) {
    const m = means[i];
    if (!isValid(m)) continue;
    let sumSq = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const v = src[j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      const d = v - m;
      sumSq += d * d;
    }
    if (ok) out[i] = sumSq / denom;
  }
  return out;
}

export function stdev(src: number[], len: number, biased = true): number[] {
  return variance(src, len, biased).map((v) => (isValid(v) ? Math.sqrt(Math.max(0, v)) : NaN));
}

export function bb(
  src: number[],
  len: number,
  mult: number
): [number[], number[], number[]] {
  const basis = sma(src, len);
  const dev = stdev(src, len, true);
  const upper = basis.map((b, i) => (isValid(b) && isValid(dev[i]) ? b + mult * dev[i] : NaN));
  const lower = basis.map((b, i) => (isValid(b) && isValid(dev[i]) ? b - mult * dev[i] : NaN));
  return [basis, upper, lower];
}

export function bbw(src: number[], len: number, mult: number): number[] {
  const [basis, upper, lower] = bb(src, len, mult);
  return basis.map((b, i) =>
    isValid(b) && b !== 0 && isValid(upper[i]) && isValid(lower[i])
      ? (upper[i] - lower[i]) / b
      : NaN
  );
}

export function kc(
  src: number[],
  high: number[],
  low: number[],
  close: number[],
  len: number,
  mult: number,
  useTrueRange = true
): [number[], number[], number[]] {
  const basis = ema(src, len);
  const rangeSeries = useTrueRange
    ? tr(high, low, close, true)
    : high.map((h, i) => (isValid(h) && isValid(low[i]) ? h - low[i] : NaN));
  const rangeEma = ema(rangeSeries, len);
  const upper = basis.map((b, i) =>
    isValid(b) && isValid(rangeEma[i]) ? b + mult * rangeEma[i] : NaN
  );
  const lower = basis.map((b, i) =>
    isValid(b) && isValid(rangeEma[i]) ? b - mult * rangeEma[i] : NaN
  );
  return [basis, upper, lower];
}

export function highest(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let best = -Infinity;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const v = src[j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      if (v > best) best = v;
    }
    if (ok) out[i] = best;
  }
  return out;
}

export function lowest(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let best = Infinity;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const v = src[j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      if (v < best) best = v;
    }
    if (ok) out[i] = best;
  }
  return out;
}

export function highestbars(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let best = -Infinity;
    let offset = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = src[i - j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      if (v > best) {
        best = v;
        offset = -j;
      }
    }
    if (ok) out[i] = offset;
  }
  return out;
}

export function lowestbars(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let best = Infinity;
    let offset = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = src[i - j];
      if (!isValid(v)) {
        ok = false;
        break;
      }
      if (v < best) {
        best = v;
        offset = -j;
      }
    }
    if (ok) out[i] = offset;
  }
  return out;
}

export function stoch(src: number[], high: number[], low: number[], len: number): number[] {
  const hh = highest(high, len);
  const ll = lowest(low, len);
  return src.map((s, i) => {
    if (!isValid(s) || !isValid(hh[i]) || !isValid(ll[i])) return NaN;
    const diff = hh[i] - ll[i];
    return diff === 0 ? 0 : ((s - ll[i]) / diff) * 100;
  });
}

export function cci(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const means = sma(src, n);
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    const m = means[i];
    if (!isValid(m) || !isValid(src[i])) continue;
    let madSum = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isValid(src[j])) {
        ok = false;
        break;
      }
      madSum += Math.abs(src[j] - m);
    }
    const mad = madSum / n;
    if (ok && mad !== 0) {
      out[i] = (src[i] - m) / (0.015 * mad);
    }
  }
  return out;
}

export function mfi(src: number[], vol: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n; i < src.length; i++) {
    let posFlow = 0;
    let negFlow = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isValid(src[j]) || !isValid(src[j - 1]) || !isValid(vol[j])) {
        ok = false;
        break;
      }
      const mf = src[j] * vol[j];
      if (src[j] > src[j - 1]) posFlow += mf;
      else if (src[j] < src[j - 1]) negFlow += mf;
    }
    if (!ok) continue;
    if (negFlow === 0) out[i] = posFlow === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + posFlow / negFlow);
  }
  return out;
}

export function cmo(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n; i < src.length; i++) {
    let up = 0;
    let dn = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isValid(src[j]) || !isValid(src[j - 1])) {
        ok = false;
        break;
      }
      const d = src[j] - src[j - 1];
      if (d > 0) up += d;
      else dn -= d;
    }
    if (ok && up + dn !== 0) out[i] = (100 * (up - dn)) / (up + dn);
  }
  return out;
}

export function wpr(high: number[], low: number[], close: number[], len: number): number[] {
  const hh = highest(high, len);
  const ll = lowest(low, len);
  return close.map((c, i) => {
    if (!isValid(c) || !isValid(hh[i]) || !isValid(ll[i])) return NaN;
    const range = hh[i] - ll[i];
    return range === 0 ? 0 : ((hh[i] - c) / range) * -100;
  });
}

export function tsi(src: number[], shortLen: number, longLen: number): number[] {
  const pc = change(src, 1);
  const absPc = pc.map((v) => (isValid(v) ? Math.abs(v) : NaN));
  const d1 = ema(ema(pc, longLen), shortLen);
  const d2 = ema(ema(absPc, longLen), shortLen);
  return d1.map((v, i) => (isValid(v) && isValid(d2[i]) && d2[i] !== 0 ? v / d2[i] : NaN));
}

export function dmi(
  high: number[],
  low: number[],
  close: number[],
  diLen: number,
  adxSmooth: number
): [number[], number[], number[]] {
  const plusDM = new Array<number>(high.length).fill(NaN);
  const minusDM = new Array<number>(high.length).fill(NaN);
  const trur = rma(tr(high, low, close, true), diLen);

  for (let i = 1; i < high.length; i++) {
    const up = high[i] - high[i - 1];
    const dn = -(low[i] - low[i - 1]);
    plusDM[i] = up > dn && up > 0 ? up : 0;
    minusDM[i] = dn > up && dn > 0 ? dn : 0;
  }
  const plusRma = rma(plusDM, diLen);
  const minusRma = rma(minusDM, diLen);
  const plus = plusRma.map((v, i) =>
    isValid(v) && isValid(trur[i]) && trur[i] !== 0 ? (100 * v) / trur[i] : NaN
  );
  const minus = minusRma.map((v, i) =>
    isValid(v) && isValid(trur[i]) && trur[i] !== 0 ? (100 * v) / trur[i] : NaN
  );
  const dx = plus.map((p, i) => {
    const m = minus[i];
    if (!isValid(p) || !isValid(m)) return NaN;
    const sum = p + m;
    return sum === 0 ? 0 : (100 * Math.abs(p - m)) / sum;
  });
  const adx = rma(dx, adxSmooth);
  return [plus, minus, adx];
}

export function supertrend(
  high: number[],
  low: number[],
  close: number[],
  factor: number,
  atrPeriod: number
): [number[], number[]] {
  const len = high.length;
  const atrArr = atr(high, low, close, atrPeriod);
  const st = new Array<number>(len).fill(NaN);
  const dir = new Array<number>(len).fill(NaN);
  const finalUpper = new Array<number>(len).fill(NaN);
  const finalLower = new Array<number>(len).fill(NaN);

  for (let i = 0; i < len; i++) {
    const a = atrArr[i];
    if (!isValid(a)) {
      dir[i] = 1;
      continue;
    }
    const hl2 = (high[i] + low[i]) / 2;
    const basicUpper = hl2 + factor * a;
    const basicLower = hl2 - factor * a;

    const prevUpper = i > 0 ? finalUpper[i - 1] : NaN;
    const prevLower = i > 0 ? finalLower[i - 1] : NaN;
    const prevClose = i > 0 ? close[i - 1] : NaN;

    finalUpper[i] =
      !isValid(prevUpper) || basicUpper < prevUpper || (isValid(prevClose) && prevClose > prevUpper)
        ? basicUpper
        : prevUpper;

    finalLower[i] =
      !isValid(prevLower) || basicLower > prevLower || (isValid(prevClose) && prevClose < prevLower)
        ? basicLower
        : prevLower;

    const prevSt = i > 0 ? st[i - 1] : NaN;
    let d: number;
    if (!isValid(prevSt)) {
      d = 1;
    } else if (prevSt === prevUpper) {
      d = close[i] > finalUpper[i] ? -1 : 1;
    } else {
      d = close[i] < finalLower[i] ? 1 : -1;
    }
    dir[i] = d;
    st[i] = d === -1 ? finalLower[i] : finalUpper[i];
  }
  return [st, dir];
}

export function pivothigh(src: number[], leftBars: number, rightBars: number): number[] {
  const l = Math.max(0, Math.floor(leftBars));
  const r = Math.max(0, Math.floor(rightBars));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = l + r; i < src.length; i++) {
    const pivotIdx = i - r;
    const cand = src[pivotIdx];
    if (!isValid(cand)) continue;
    let isPivot = true;
    for (let j = pivotIdx - l; j <= i; j++) {
      if (j === pivotIdx) continue;
      if (!isValid(src[j]) || src[j] >= cand) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) out[i] = cand;
  }
  return out;
}

export function pivotlow(src: number[], leftBars: number, rightBars: number): number[] {
  const l = Math.max(0, Math.floor(leftBars));
  const r = Math.max(0, Math.floor(rightBars));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = l + r; i < src.length; i++) {
    const pivotIdx = i - r;
    const cand = src[pivotIdx];
    if (!isValid(cand)) continue;
    let isPivot = true;
    for (let j = pivotIdx - l; j <= i; j++) {
      if (j === pivotIdx) continue;
      if (!isValid(src[j]) || src[j] <= cand) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) out[i] = cand;
  }
  return out;
}

export function sar(
  high: number[],
  low: number[],
  start = 0.02,
  inc = 0.02,
  maxAf = 0.2
): number[] {
  const n = high.length;
  const out = new Array<number>(n).fill(NaN);
  if (n < 2) return out;

  let uptrend = true;
  let af = start;
  let ep = high[0];
  let psar = low[0];
  out[0] = NaN;

  for (let i = 1; i < n; i++) {
    psar = psar + af * (ep - psar);
    if (uptrend) {
      if (i >= 2) psar = Math.min(psar, low[i - 1], low[i - 2]);
      else psar = Math.min(psar, low[i - 1]);
      if (low[i] < psar) {
        uptrend = false;
        psar = ep;
        ep = low[i];
        af = start;
      } else if (high[i] > ep) {
        ep = high[i];
        af = Math.min(af + inc, maxAf);
      }
    } else {
      if (i >= 2) psar = Math.max(psar, high[i - 1], high[i - 2]);
      else psar = Math.max(psar, high[i - 1]);
      if (high[i] > psar) {
        uptrend = true;
        psar = ep;
        ep = high[i];
        af = start;
      } else if (low[i] < ep) {
        ep = low[i];
        af = Math.min(af + inc, maxAf);
      }
    }
    out[i] = psar;
  }
  return out;
}

export function obv(close: number[], vol: number[]): number[] {
  const out = new Array<number>(close.length).fill(NaN);
  let acc = 0;
  for (let i = 0; i < close.length; i++) {
    if (i === 0) {
      out[i] = 0;
      continue;
    }
    if (isValid(close[i]) && isValid(close[i - 1]) && isValid(vol[i])) {
      if (close[i] > close[i - 1]) acc += vol[i];
      else if (close[i] < close[i - 1]) acc -= vol[i];
    }
    out[i] = acc;
  }
  return out;
}

export function crossover(a: number[], b: number[]): boolean[] {
  const out = new Array<boolean>(Math.min(a.length, b.length)).fill(false);
  for (let i = 1; i < out.length; i++) {
    if (isValid(a[i]) && isValid(b[i]) && isValid(a[i - 1]) && isValid(b[i - 1])) {
      out[i] = a[i] > b[i] && a[i - 1] <= b[i - 1];
    }
  }
  return out;
}

export function crossunder(a: number[], b: number[]): boolean[] {
  const out = new Array<boolean>(Math.min(a.length, b.length)).fill(false);
  for (let i = 1; i < out.length; i++) {
    if (isValid(a[i]) && isValid(b[i]) && isValid(a[i - 1]) && isValid(b[i - 1])) {
      out[i] = a[i] < b[i] && a[i - 1] >= b[i - 1];
    }
  }
  return out;
}

export function cross(a: number[], b: number[]): boolean[] {
  const up = crossover(a, b);
  const dn = crossunder(a, b);
  return up.map((v, i) => v || dn[i]);
}

export function rising(src: number[], len: number): boolean[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<boolean>(src.length).fill(false);
  for (let i = n; i < src.length; i++) {
    let ok = true;
    for (let j = i - n; j < i; j++) {
      if (!isValid(src[i]) || !isValid(src[j]) || src[i] <= src[j]) {
        ok = false;
        break;
      }
    }
    out[i] = ok;
  }
  return out;
}

export function falling(src: number[], len: number): boolean[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<boolean>(src.length).fill(false);
  for (let i = n; i < src.length; i++) {
    let ok = true;
    for (let j = i - n; j < i; j++) {
      if (!isValid(src[i]) || !isValid(src[j]) || src[i] >= src[j]) {
        ok = false;
        break;
      }
    }
    out[i] = ok;
  }
  return out;
}

export function cum(src: number[]): number[] {
  const out = new Array<number>(src.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    if (isValid(src[i])) {
      sum += src[i];
      out[i] = sum;
    }
  }
  return out;
}

export function linreg(src: number[], len: number, offset = 0): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    let ok = true;
    for (let k = 0; k < n; k++) {
      const y = src[i - n + 1 + k];
      if (!isValid(y)) {
        ok = false;
        break;
      }
      sumX += k;
      sumY += y;
      sumXY += k * y;
      sumXX += k * k;
    }
    if (!ok) continue;
    const denom = n * sumXX - sumX * sumX;
    if (denom === 0) continue;
    const slope = (n * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / n;
    out[i] = intercept + slope * (n - 1 - offset);
  }
  return out;
}

export function median(src: number[], len: number): number[] {
  const n = Math.max(1, Math.floor(len));
  const out = new Array<number>(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    const window: number[] = [];
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isValid(src[j])) {
        ok = false;
        break;
      }
      window.push(src[j]);
    }
    if (!ok) continue;
    window.sort((a, b) => a - b);
    const mid = Math.floor(n / 2);
    out[i] = n % 2 === 1 ? window[mid] : (window[mid - 1] + window[mid]) / 2;
  }
  return out;
}
