// Audio-content drum classifier. Works on mono Float32 audio at 44.1 kHz.
// Extracts envelope + spectral features and maps them to electribe drum categories:
// Kick 2, Snare 3, Clap 4, HiHat 5, Cymbal 6, Tom 12, Perc 13.

const SR = 44100;

export interface AudioFeatures {
  dur: number;
  attack: number;
  t20: number;
  t40: number;
  bursts: number;
  centroid: number;
  low: number;
  lowmid: number;
  mid: number;
  high: number;
  flat: number;
  zcr: number;
  f0: number;
  peakiness: number;
  bands: number[];
  lateHigh: number;
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const j = i + k + len / 2;
        const vr = re[j] * cr - im[j] * ci;
        const vi = re[j] * ci + im[j] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[j] = ur - vr;
        im[j] = ui - vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

export function features(x: Float32Array): AudioFeatures | null {
  const N = x.length;
  const dur = N / SR;
  const hop = 220;
  const env: number[] = [];
  for (let i = 0; i < N; i += hop) {
    let s = 0;
    const e = Math.min(N, i + hop);
    for (let k = i; k < e; k++) s += x[k] * x[k];
    env.push(Math.sqrt(s / Math.max(1, e - i)));
  }
  let pk = 0;
  let pkI = 0;
  env.forEach((v, i) => {
    if (v > pk) {
      pk = v;
      pkI = i;
    }
  });
  if (pk < 1e-5) return null;
  const attack = (pkI * hop) / SR;
  const tAt = (db: number) => {
    const th = pk * Math.pow(10, db / 20);
    for (let i = pkI; i < env.length; i++) {
      if (env[i] < th) return ((i - pkI) * hop) / SR;
    }
    return dur - attack;
  };
  const t20 = tAt(-20);
  const t40 = tAt(-40);

  let bursts = 1;
  {
    let falling = false;
    let last = env[0];
    for (let i = 1; i < Math.min(env.length, 12); i++) {
      if (env[i] < last * 0.7) falling = true;
      else if (falling && env[i] > last * 1.25 && env[i] > pk * 0.25) {
        bursts++;
        falling = false;
      }
      last = env[i];
    }
  }

  const W = 2048;
  const bins = W / 2;
  const mag = new Float64Array(bins);
  const start = Math.max(0, pkI * hop - 256);
  for (let w = 0; w < 4; w++) {
    const off = start + w * 1024;
    if (off + 256 > N) break;
    const re = new Float64Array(W);
    const im = new Float64Array(W);
    for (let i = 0; i < W; i++) {
      const v = off + i < N ? x[off + i] : 0;
      re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1)));
    }
    fft(re, im);
    for (let k = 0; k < bins; k++) mag[k] += Math.hypot(re[k], im[k]);
  }

  const hz = (k: number) => (k * SR) / W;
  let tot = 0;
  let cen = 0;
  let low = 0;
  let lowmid = 0;
  let mid = 0;
  let high = 0;
  let logSum = 0;
  let ar = 0;
  let best = 0;
  let bestK = 1;
  for (let k = 1; k < bins; k++) {
    const p = mag[k] * mag[k];
    const f = hz(k);
    tot += p;
    cen += f * p;
    logSum += Math.log(mag[k] + 1e-12);
    ar += mag[k];
    if (f < 150) low += p;
    else if (f < 800) lowmid += p;
    else if (f < 5000) mid += p;
    else high += p;
    if (f > 35 && f < 1200 && mag[k] > best) {
      best = mag[k];
      bestK = k;
    }
  }

  const edges = Array.from({ length: 13 }, (_, i) => 40 * Math.pow(18000 / 40, i / 12));
  const bands = new Array<number>(12).fill(0);
  for (let k = 1; k < bins; k++) {
    const fq = hz(k);
    for (let b = 0; b < 12; b++) {
      if (fq >= edges[b] && fq < edges[b + 1]) {
        bands[b] += mag[k] * mag[k];
        break;
      }
    }
  }
  const safeTot = tot || 1;
  for (let b = 0; b < 12; b++) bands[b] = Math.log10(bands[b] / safeTot + 1e-6);

  let lateHigh = 0;
  {
    const off = start + 4410;
    if (off + W <= N) {
      const re = new Float64Array(W);
      const im = new Float64Array(W);
      for (let i = 0; i < W; i++) {
        re[i] = x[off + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1)));
      }
      fft(re, im);
      let t = 0;
      let h = 0;
      for (let k = 1; k < bins; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        t += p;
        if (hz(k) > 5000) h += p;
      }
      lateHigh = t ? h / t : 0;
    }
  }

  const flat = Math.exp(logSum / (bins - 1)) / (ar / (bins - 1) + 1e-12);
  let zc = 0;
  const zN = Math.min(N, pkI * hop + 8820);
  for (let i = pkI * hop + 1; i < zN; i++) {
    if ((x[i - 1] < 0) !== (x[i] < 0)) zc++;
  }
  const zcr = (zc / Math.max(1, zN - pkI * hop)) * SR;
  const peakiness = best / (ar / (bins - 1) + 1e-12);

  return {
    dur,
    attack,
    t20,
    t40,
    bursts,
    centroid: cen / safeTot,
    low: low / safeTot,
    lowmid: lowmid / safeTot,
    mid: mid / safeTot,
    high: high / safeTot,
    flat,
    zcr,
    f0: hz(bestK),
    peakiness,
    bands,
    lateHigh,
  };
}

export function drumScores(f: AudioFeatures): Record<number, number> {
  const s: Record<number, number> = {};
  const tonal = f.peakiness > 12 && f.flat < 0.25;
  s[2] =
    2.2 * f.low +
    0.8 * f.lowmid -
    f.high * 2 -
    (f.centroid > 1500 ? 0.6 : 0) +
    (f.t20 > 0.06 ? 0.2 : 0) +
    (f.f0 < 130 ? 0.3 : 0);
  s[12] =
    1.2 * f.lowmid +
    0.6 * f.low +
    (tonal ? 0.35 : 0) -
    f.high * 1.5 +
    (f.f0 > 80 && f.f0 < 450 ? 0.3 : -0.2) +
    (f.t20 > 0.12 ? 0.15 : 0) -
    (f.low > 0.6 ? 0.4 : 0);
  s[3] =
    1.4 * f.mid +
    0.6 * f.lowmid +
    0.9 * f.flat +
    0.3 * f.high -
    f.low -
    (f.t20 > 0.6 ? 0.4 : 0) -
    (f.bursts > 2 ? 0.3 : 0);
  s[4] =
    1.2 * f.mid +
    0.9 * f.flat +
    (f.bursts >= 2 ? 0.35 : -0.25) +
    (f.bursts >= 3 ? 0.3 : 0) -
    f.low * 1.2 -
    (f.t20 > 0.5 ? 0.3 : 0);
  s[5] =
    2.0 * f.high +
    0.5 * f.flat -
    f.low * 2 -
    f.lowmid +
    (f.t20 < 0.25 ? 0.35 : -0.25 * Math.min(4, f.t20 / 0.25)) +
    (f.centroid > 6000 ? 0.25 : 0);
  s[6] =
    1.8 * f.high +
    0.5 * f.flat -
    f.low * 2 -
    f.lowmid +
    (f.t20 > 0.4 ? 0.45 : -0.4) +
    (f.t40 > 0.9 ? 0.2 : 0);
  s[13] =
    (tonal ? 0.45 : 0) +
    0.8 * f.mid +
    0.3 * f.lowmid +
    (f.t20 < 0.2 ? 0.15 : 0) -
    f.low * 1.2 +
    (f.f0 > 300 ? 0.15 : 0) -
    0.15;
  return s;
}

export function classifyDrum(
  x: Float32Array | AudioFeatures
): { cat: number; conf: number; f: AudioFeatures | null } {
  const f = x instanceof Float32Array ? features(x) : x;
  if (!f) return { cat: 13, conf: 0, f: null };
  const s = drumScores(f);
  const ranked = Object.entries(s).sort((a, b) => b[1] - a[1]);
  return {
    cat: +ranked[0][0],
    conf: Math.max(0, Math.min(1, (ranked[0][1] - ranked[1][1]) * 2 + 0.3)),
    f,
  };
}

export function drumSimilarity(
  f: AudioFeatures | null,
  model?: DrumModel | null
): { kick: number; snare: number; cat: number } {
  if (!f) return { kick: -10, snare: -10, cat: 13 };
  const s = drumScores(f);
  let kick = s[2];
  let snare = Math.max(s[3], s[4] * 0.85) - (f.high > 0.65 && f.mid < 0.25 ? 0.6 : 0);
  const heurRanked = Object.entries(s).sort((a, b) => b[1] - a[1]);
  let cat = +heurRanked[0][0];

  if (model && model.Z.length) {
    const z = vec(f).map((x, i) => (x - model.mu[i]) / model.sd[i]);
    let bestK = Infinity;
    let bestS = Infinity;
    const nearest = model.Z.map((v, j): [number, number] => {
      const dist = v.reduce((a, x, i) => a + (x - z[i]) ** 2, 0);
      if (model.y[j] === 2 && dist < bestK) bestK = dist;
      if (model.y[j] === 3 && dist < bestS) bestS = dist;
      return [dist, j];
    }).sort((a, b) => a[0] - b[0]);
    const votes: Record<number, number> = {};
    for (const [dist, j] of nearest.slice(0, 3)) {
      const w = 1 / Math.sqrt(dist + 1e-6);
      votes[model.y[j]] = (votes[model.y[j]] || 0) + w;
    }
    const topVote = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (topVote) cat = +topVote[0];
    if (Number.isFinite(bestK)) kick += 1.5 / (1 + Math.sqrt(bestK) * 0.25);
    if (Number.isFinite(bestS)) snare += 1.5 / (1 + Math.sqrt(bestS) * 0.25);
  }
  if (cat === 2) kick += 0.6;
  if (cat === 3) snare += 0.6;
  return { kick, snare, cat };
}

const KEYS: (keyof Omit<AudioFeatures, 'bands'>)[] = [
  'dur', 'attack', 't20', 't40', 'bursts', 'centroid', 'low', 'lowmid',
  'mid', 'high', 'flat', 'zcr', 'f0', 'peakiness', 'lateHigh',
];
const LOGK = new Set(['centroid', 'zcr', 'f0', 'peakiness', 't20', 't40', 'dur', 'attack']);
export const DRUM_CATS = [2, 3, 4, 5, 6, 12, 13];

const vec = (f: AudioFeatures) => [
  ...KEYS.map((k) => (LOGK.has(k) ? Math.log(f[k] + 1e-3) : f[k])),
  ...f.bands,
];

export interface DrumModel {
  mu: number[];
  sd: number[];
  Z: number[][];
  y: number[];
  names: string[];
}

export function trainModel(
  examples: { f: AudioFeatures; cat: number; name: string }[]
): DrumModel {
  const X = examples.map((e) => vec(e.f));
  const d = X[0].length;
  const n = X.length;
  const mu = new Array<number>(d).fill(0);
  const sd = new Array<number>(d).fill(0);
  X.forEach((v) => v.forEach((x, i) => (mu[i] += x / n)));
  X.forEach((v) => v.forEach((x, i) => (sd[i] += (x - mu[i]) ** 2 / n)));
  for (let i = 0; i < d; i++) sd[i] = Math.sqrt(sd[i]) + 1e-9;
  return {
    mu,
    sd,
    Z: X.map((v) => v.map((x, i) => (x - mu[i]) / sd[i])),
    y: examples.map((e) => e.cat),
    names: examples.map((e) => e.name),
  };
}

export function predict(
  model: DrumModel,
  f: AudioFeatures,
  k = 3
): { cat: number; conf: number; like: string } {
  const z = vec(f).map((x, i) => (x - model.mu[i]) / model.sd[i]);
  const d = model.Z.map((v, j): [number, number] => [
    v.reduce((a, x, i) => a + (x - z[i]) ** 2, 0),
    j,
  ])
    .sort((a, b) => a[0] - b[0])
    .slice(0, k);
  const votes: Record<number, number> = {};
  let tot = 0;
  for (const [dist, j] of d) {
    const w = 1 / Math.sqrt(dist + 1e-6);
    votes[model.y[j]] = (votes[model.y[j]] || 0) + w;
    tot += w;
  }
  const [cat, w] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  return { cat: +cat, conf: w / tot, like: model.names[d[0][1]] };
}

export function toMono44(channels: Float32Array[], rate: number, maxSec = 1.5): Float32Array {
  let x = channels[0];
  if (channels[1]) {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = (x[i] + channels[1][i]) * 0.5;
    x = y;
  }
  if (rate !== SR) {
    const n = Math.floor((x.length * SR) / rate);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = (i * rate) / SR;
      const k = Math.floor(t);
      y[i] = x[k] + ((x[Math.min(x.length - 1, k + 1)] ?? 0) - x[k]) * (t - k);
    }
    x = y;
  }
  return x.subarray(0, Math.min(x.length, Math.round(SR * maxSec)));
}
