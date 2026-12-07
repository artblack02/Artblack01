// Audio-content drum classifier. Works on mono Float32 audio at 44.1 kHz.
// Extracts envelope + spectral features and maps them to electribe drum categories:
// Kick 2, Snare 3, Clap 4, HiHat 5, Cymbal 6, Tom 12, Perc 13.
const SR = 44100;

function fft(re, im) { // in-place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], j = i + k + len / 2;
        const vr = re[j] * cr - im[j] * ci, vi = re[j] * ci + im[j] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[j] = ur - vr; im[j] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export function features(x) {
  const N = x.length, dur = N / SR;
  // RMS envelope in 5 ms hops
  const hop = 220, env = [];
  for (let i = 0; i < N; i += hop) { let s = 0; const e = Math.min(N, i + hop); for (let k = i; k < e; k++) s += x[k] * x[k]; env.push(Math.sqrt(s / Math.max(1, e - i))); }
  let pk = 0, pkI = 0; env.forEach((v, i) => { if (v > pk) { pk = v; pkI = i; } });
  if (pk < 1e-5) return null;
  const attack = (pkI * hop) / SR;
  const tAt = (db) => { const th = pk * Math.pow(10, db / 20); for (let i = pkI; i < env.length; i++) if (env[i] < th) return ((i - pkI) * hop) / SR; return dur - attack; };
  const t20 = tAt(-20), t40 = tAt(-40);
  // multiple early bursts (claps): count envelope re-attacks in the first 60 ms
  let bursts = 1; { let falling = false, last = env[0]; for (let i = 1; i < Math.min(env.length, 12); i++) { if (env[i] < last * 0.7) falling = true; else if (falling && env[i] > last * 1.25 && env[i] > pk * 0.25) { bursts++; falling = false; } last = env[i]; } }
  // spectra: average a few 2048 windows starting at onset
  const W = 2048, bins = W / 2, mag = new Float64Array(bins);
  const start = Math.max(0, pkI * hop - 256);
  let wins = 0;
  for (let w = 0; w < 4; w++) {
    const off = start + w * 1024; if (off + 256 > N) break;
    const re = new Float64Array(W), im = new Float64Array(W);
    for (let i = 0; i < W; i++) { const v = off + i < N ? x[off + i] : 0; re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1))); }
    fft(re, im); for (let k = 0; k < bins; k++) mag[k] += Math.hypot(re[k], im[k]); wins++;
  }
  const hz = (k) => (k * SR) / W;
  let tot = 0, cen = 0, low = 0, lowmid = 0, mid = 0, high = 0, logSum = 0, ar = 0, best = 0, bestK = 1;
  for (let k = 1; k < bins; k++) {
    const p = mag[k] * mag[k], f = hz(k); tot += p; cen += f * p; logSum += Math.log(mag[k] + 1e-12); ar += mag[k];
    if (f < 150) low += p; else if (f < 800) lowmid += p; else if (f < 5000) mid += p; else high += p;
    if (f > 35 && f < 1200 && mag[k] > best) { best = mag[k]; bestK = k; }
  }
  // log-spaced band profile (12 bands, 40 Hz .. 18 kHz) for the nearest-neighbour model
  const edges = Array.from({ length: 13 }, (_, i) => 40 * Math.pow(18000 / 40, i / 12)), bands = new Array(12).fill(0);
  for (let k = 1; k < bins; k++) { const fq = hz(k); for (let b = 0; b < 12; b++) if (fq >= edges[b] && fq < edges[b + 1]) { bands[b] += mag[k] * mag[k]; break; } }
  for (let b = 0; b < 12; b++) bands[b] = Math.log10(bands[b] / (tot || 1) + 1e-6);
  // late spectrum (100 ms after onset) high share -> separates ringing cymbals / open hats
  let lateHigh = 0; { const off = start + 4410; if (off + W <= N) { const re = new Float64Array(W), im = new Float64Array(W); for (let i = 0; i < W; i++) re[i] = x[off + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1))); fft(re, im); let t = 0, h = 0; for (let k = 1; k < bins; k++) { const p = re[k] * re[k] + im[k] * im[k]; t += p; if (hz(k) > 5000) h += p; } lateHigh = t ? h / t : 0; } }
  const flat = Math.exp(logSum / (bins - 1)) / (ar / (bins - 1) + 1e-12); // spectral flatness 0 (tonal) .. 1 (noise)
  let zc = 0; const zN = Math.min(N, pkI * hop + 8820); for (let i = pkI * hop + 1; i < zN; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) zc++;
  const zcr = zc / Math.max(1, zN - pkI * hop) * SR;
  const peakiness = best / (ar / (bins - 1) + 1e-12); // tonal peak strength
  return { dur, attack, t20, t40, bursts, centroid: cen / (tot || 1), low: low / tot, lowmid: lowmid / tot, mid: mid / tot, high: high / tot, flat, zcr, f0: hz(bestK), peakiness, bands, lateHigh };
}

// returns { cat, conf, f }
export function classifyDrum(x) {
  const f = features(x); if (!f) return { cat: 13, conf: 0, f: null };
  const s = {};
  const tonal = f.peakiness > 12 && f.flat < 0.25;
  s[2] = 2.2 * f.low + 0.8 * f.lowmid - f.high * 2 - (f.centroid > 1500 ? 0.6 : 0) + (f.t20 > 0.06 ? 0.2 : 0) + (f.f0 < 130 ? 0.3 : 0);
  s[12] = 1.2 * f.lowmid + 0.6 * f.low + (tonal ? 0.35 : 0) - f.high * 1.5 + (f.f0 > 80 && f.f0 < 450 ? 0.3 : -0.2) + (f.t20 > 0.12 ? 0.15 : 0) - (f.low > 0.6 ? 0.4 : 0);
  s[3] = 1.4 * f.mid + 0.6 * f.lowmid + 0.9 * f.flat + 0.3 * f.high - f.low - (f.t20 > 0.6 ? 0.4 : 0) - (f.bursts > 2 ? 0.3 : 0);
  s[4] = 1.2 * f.mid + 0.9 * f.flat + (f.bursts >= 2 ? 0.35 : -0.25) + (f.bursts >= 3 ? 0.3 : 0) - f.low * 1.2 - (f.t20 > 0.5 ? 0.3 : 0);
  s[5] = 2.0 * f.high + 0.5 * f.flat - f.low * 2 - f.lowmid + (f.t20 < 0.25 ? 0.35 : -0.25 * Math.min(4, f.t20 / 0.25)) + (f.centroid > 6000 ? 0.25 : 0);
  s[6] = 1.8 * f.high + 0.5 * f.flat - f.low * 2 - f.lowmid + (f.t20 > 0.4 ? 0.45 : -0.4) + (f.t40 > 0.9 ? 0.2 : 0);
  s[13] = (tonal ? 0.45 : 0) + 0.8 * f.mid + 0.3 * f.lowmid + (f.t20 < 0.2 ? 0.15 : 0) - f.low * 1.2 + (f.f0 > 300 ? 0.15 : 0) - 0.15;
  const ranked = Object.entries(s).sort((a, b) => b[1] - a[1]);
  return { cat: +ranked[0][0], conf: Math.max(0, Math.min(1, (ranked[0][1] - ranked[1][1]) * 2 + 0.3)), f };
}

// ---------------------------------------------------------------- nearest-neighbour model
// Trained at runtime on the labelled factory drum samples (179 sounds in the stock library).
const KEYS = ['dur', 'attack', 't20', 't40', 'bursts', 'centroid', 'low', 'lowmid', 'mid', 'high', 'flat', 'zcr', 'f0', 'peakiness', 'lateHigh'];
const LOGK = new Set(['centroid', 'zcr', 'f0', 'peakiness', 't20', 't40', 'dur', 'attack']);
export const DRUM_CATS = [2, 3, 4, 5, 6, 12, 13];
const vec = (f) => [...KEYS.map((k) => (LOGK.has(k) ? Math.log(f[k] + 1e-3) : f[k])), ...f.bands];
export function trainModel(examples) {
  const X = examples.map((e) => vec(e.f)), d = X[0].length, n = X.length;
  const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  X.forEach((v) => v.forEach((x, i) => (mu[i] += x / n)));
  X.forEach((v) => v.forEach((x, i) => (sd[i] += (x - mu[i]) ** 2 / n)));
  for (let i = 0; i < d; i++) sd[i] = Math.sqrt(sd[i]) + 1e-9;
  return { mu, sd, Z: X.map((v) => v.map((x, i) => (x - mu[i]) / sd[i])), y: examples.map((e) => e.cat), names: examples.map((e) => e.name) };
}
export function predict(model, f, k = 3) {
  const z = vec(f).map((x, i) => (x - model.mu[i]) / model.sd[i]);
  const d = model.Z.map((v, j) => [v.reduce((a, x, i) => a + (x - z[i]) ** 2, 0), j]).sort((a, b) => a[0] - b[0]).slice(0, k);
  const votes = {}; let tot = 0;
  for (const [dist, j] of d) { const w = 1 / Math.sqrt(dist + 1e-6); votes[model.y[j]] = (votes[model.y[j]] || 0) + w; tot += w; }
  const [cat, w] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  return { cat: +cat, conf: w / tot, like: model.names[d[0][1]] };
}
// mono + 44.1 kHz helper for library samples / PCM
export function toMono44(channels, rate, maxSec = 1.5) {
  let x = channels[0];
  if (channels[1]) { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = (x[i] + channels[1][i]) * 0.5; x = y; }
  if (rate !== SR) { const n = Math.floor((x.length * SR) / rate), y = new Float32Array(n); for (let i = 0; i < n; i++) { const t = (i * rate) / SR, k = Math.floor(t); y[i] = x[k] + ((x[Math.min(x.length - 1, k + 1)] ?? 0) - x[k]) * (t - k); } x = y; }
  return x.subarray(0, Math.min(x.length, Math.round(SR * maxSec)));
}
