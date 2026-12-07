// Approximations of the electribe sampler Insert FX (IFX, per part) and Master FX (MFX),
// built from stock Web Audio nodes. These are not bit-exact models of the Korg DSP;
// they aim to reproduce the character and controls of each effect type.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const n01 = (v) => clamp(v, 0, 127) / 127;
const expMap = (x, lo, hi) => lo * Math.pow(hi / lo, x);

const curveCache = new Map();
function driveCurve(amount, kind = 'soft') {
  const key = kind + Math.round(amount * 100);
  if (curveCache.has(key)) return curveCache.get(key);
  const n = 2048, c = new Float32Array(n), k = 1 + amount * 60;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    if (kind === 'hard') c[i] = clamp(x * k * 0.6, -1, 1);
    else if (kind === 'punch') c[i] = Math.tanh(x * (1 + amount * 6)) * (1 + 0.2 * amount);
    else c[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  curveCache.set(key, c);
  return c;
}
function crushCurve(bits) {
  const key = 'crush' + bits;
  if (curveCache.has(key)) return curveCache.get(key);
  const n = 4096, c = new Float32Array(n), steps = Math.pow(2, bits);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.round(x * steps) / steps; }
  curveCache.set(key, c);
  return c;
}

const irCache = new Map();
function reverbIR(ctx, seconds, damp = 0.5, pre = 0.01) {
  const key = `${ctx.sampleRate}-${seconds.toFixed(2)}-${damp}`;
  if (irCache.has(key)) return irCache.get(key);
  const len = Math.floor(ctx.sampleRate * seconds), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let lp = 0;
    for (let i = Math.floor(pre * ctx.sampleRate); i < len; i++) {
      const t = i / len; const noise = Math.random() * 2 - 1;
      lp = lp + (noise - lp) * (1 - damp * t);
      d[i] = lp * Math.pow(1 - t, 3.2);
    }
  }
  irCache.set(key, ir);
  return ir;
}

function lfo(ctx, type, hz, depth) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = hz;
  const g = ctx.createGain(); g.gain.value = depth; o.connect(g); o.start();
  return { o, g };
}

// Dry/wet helper. Returns {input, output, wetIn, wetOut, dry, wet}
function shell(ctx) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry); dry.connect(output); wet.connect(output);
  return { input, output, dry, wet };
}

function divSeconds(tempo, beats) { return (60 / tempo) * beats; }

// ------------------------------------------------------------------ IFX
// returns {input, output, set(edit, tempo), dispose()}
export function makeIFX(ctx, type, edit, tempo) {
  const s = shell(ctx); const nodes = []; const stops = [];
  const add = (n) => { nodes.push(n); return n; };
  let set = () => {};
  const t = ctx.currentTime;
  const smooth = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.02);
  s.dry.gain.value = 0; s.wet.gain.value = 1;

  if (type <= 2) { // Punch, Overdrive, Distortion
    const pre = add(ctx.createGain()), sh = add(ctx.createWaveShaper()), tone = add(ctx.createBiquadFilter()), post = add(ctx.createGain());
    sh.oversample = '2x'; tone.type = 'lowpass';
    s.input.connect(pre); pre.connect(sh); sh.connect(tone); tone.connect(post); post.connect(s.wet);
    set = (e) => { const x = n01(e);
      if (type === 0) { sh.curve = driveCurve(x, 'punch'); tone.type = 'peaking'; tone.frequency.value = 90; tone.gain.value = x * 9; post.gain.value = 0.9; }
      else { sh.curve = driveCurve(x * (type === 2 ? 1 : 0.35), type === 2 ? 'hard' : 'soft'); tone.frequency.value = 9000 - x * 4000; post.gain.value = 0.7 - x * 0.25; }
    };
  } else if (type === 3 || type === 4) { // Decimator, Bit Crusher
    const sh = add(ctx.createWaveShaper()), lp = add(ctx.createBiquadFilter());
    lp.type = 'lowpass'; s.input.connect(sh); sh.connect(lp); lp.connect(s.wet);
    set = (e) => { const x = n01(e);
      if (type === 3) { sh.curve = crushCurve(Math.round(12 - x * 6)); lp.frequency.value = expMap(1 - x, 1200, 18000); }
      else { sh.curve = crushCurve(Math.max(1, Math.round(10 - x * 9))); lp.frequency.value = 16000; }
    };
  } else if (type === 5 || type === 24 || type === 25) { // Ring Modulator, Ring Delay 1/2
    const ring = add(ctx.createGain()); ring.gain.value = 0;
    const o = ctx.createOscillator(); o.type = 'sine'; o.start(); stops.push(o); o.connect(ring.gain);
    s.input.connect(ring);
    if (type === 5) { ring.connect(s.wet); set = (e) => { smooth(o.frequency, expMap(n01(e), 30, 3000)); }; }
    else {
      const d = add(ctx.createDelay(1)), fb = add(ctx.createGain());
      ring.connect(d); d.connect(fb); fb.connect(d); d.connect(s.wet); s.dry.gain.value = 0.8; s.wet.gain.value = 0.7;
      set = (e, tp) => { const x = n01(e); smooth(o.frequency, type === 24 ? expMap(x, 80, 2000) : 440); d.delayTime.value = type === 24 ? divSeconds(tp, 0.375) : expMap(x, 0.02, 0.5); fb.gain.value = 0.45; };
    }
  } else if (type === 6 || type === 7) { // Sustainer, Limiter
    const c = add(ctx.createDynamicsCompressor()), mk = add(ctx.createGain());
    s.input.connect(c); c.connect(mk); mk.connect(s.wet);
    set = (e) => { const x = n01(e); c.threshold.value = -6 - x * 40; c.ratio.value = type === 6 ? 8 : 20; c.attack.value = type === 6 ? 0.002 : 0.001; c.release.value = type === 6 ? 0.6 : 0.1; mk.gain.value = 1 + x * (type === 6 ? 2.5 : 1.5); };
  } else if (type >= 8 && type <= 12) { // EQs + Exciter
    const f = add(ctx.createBiquadFilter()); s.input.connect(f);
    if (type === 11) { // Radio EQ
      const sh = add(ctx.createWaveShaper()); sh.curve = driveCurve(0.15); f.type = 'bandpass'; f.Q.value = 1.4; f.connect(sh); sh.connect(s.wet);
      set = (e) => { f.frequency.value = expMap(n01(e), 400, 4000); };
    } else if (type === 12) { // Exciter
      const hp = add(ctx.createBiquadFilter()), sh = add(ctx.createWaveShaper()), g = add(ctx.createGain());
      hp.type = 'highpass'; hp.frequency.value = 3500; sh.curve = driveCurve(0.6); s.input.connect(hp); hp.connect(sh); sh.connect(g); g.connect(s.wet);
      f.type = 'allpass'; f.connect(s.wet); set = (e) => { g.gain.value = n01(e) * 0.6; };
    } else {
      f.type = type === 8 ? 'lowshelf' : type === 9 ? 'peaking' : 'highshelf'; f.frequency.value = type === 8 ? 120 : type === 9 ? 1200 : 6000; f.Q.value = 0.9; f.connect(s.wet);
      set = (e) => { f.gain.value = (n01(e) - 0.5) * 30; };
    }
  } else if (type >= 13 && type <= 16) { // LPF, HPF, BPF, Talk filter
    if (type === 16) {
      const a = add(ctx.createBiquadFilter()), b = add(ctx.createBiquadFilter()), g = add(ctx.createGain());
      a.type = b.type = 'bandpass'; a.Q.value = 8; b.Q.value = 10; s.input.connect(a); s.input.connect(b); a.connect(g); b.connect(g); g.gain.value = 2.2; g.connect(s.wet);
      set = (e) => { const x = n01(e); // vowel morph a-e-i-o-u
        const F = [[800, 1150], [400, 1600], [350, 2300], [450, 800], [325, 700]]; const p = x * 4, i = Math.min(3, Math.floor(p)), fr = p - i;
        smooth(a.frequency, F[i][0] + (F[i + 1][0] - F[i][0]) * fr); smooth(b.frequency, F[i][1] + (F[i + 1][1] - F[i][1]) * fr); };
    } else {
      const f = add(ctx.createBiquadFilter()); f.type = ['lowpass', 'highpass', 'bandpass'][type - 13]; f.Q.value = type === 15 ? 3 : 4; s.input.connect(f); f.connect(s.wet);
      set = (e) => { smooth(f.frequency, expMap(type === 14 ? n01(e) : 1 - n01(e) * 0.95, 40, 18000)); };
    }
  } else if (type >= 17 && type <= 23) { // Delays
    const d = add(ctx.createDelay(4)), fb = add(ctx.createGain()), hp = add(ctx.createBiquadFilter());
    hp.type = 'highpass'; hp.frequency.value = 120; s.input.connect(d); d.connect(hp); hp.connect(fb); fb.connect(d); d.connect(s.wet);
    s.dry.gain.value = 1;
    const beats = { 17: 1, 18: 0.75, 19: 0.5, 20: 0.25, 21: 0.125 }[type];
    set = (e, tp) => { const x = n01(e);
      if (beats) { d.delayTime.setTargetAtTime(divSeconds(tp, beats), ctx.currentTime, 0.01); fb.gain.value = type === 21 ? 0.5 + x * 0.48 : x * 0.85; s.wet.gain.value = type === 21 ? x : 0.6; }
      else if (type === 22) { d.delayTime.value = expMap(x, 0.03, 0.9); fb.gain.value = 0; s.wet.gain.value = 0.7; }
      else { d.delayTime.value = expMap(x, 0.01, 0.25); fb.gain.value = 0.35; s.wet.gain.value = 0.6; }
    };
  } else if (type >= 26 && type <= 29) { // Chorus, Flangers
    const d = add(ctx.createDelay(0.1)), fb = add(ctx.createGain());
    s.input.connect(d); d.connect(s.wet); d.connect(fb); fb.connect(d); s.dry.gain.value = 1; s.wet.gain.value = 0.7;
    const l = lfo(ctx, 'triangle', 0.4, 0.002); l.g.connect(d.delayTime); stops.push(l.o);
    set = (e) => { const x = n01(e);
      if (type === 26) { d.delayTime.value = 0.012; l.g.gain.value = 0.002 + x * 0.006; l.o.frequency.value = 0.3 + x; fb.gain.value = 0.1; }
      else if (type === 27) { d.delayTime.value = 0.004; l.g.gain.value = 0.003; l.o.frequency.value = expMap(x, 0.05, 6); fb.gain.value = 0.7; }
      else { l.g.gain.value = 0; d.delayTime.setTargetAtTime(expMap(1 - x, 0.0005, 0.012), ctx.currentTime, 0.02); fb.gain.value = type === 28 ? 0.75 : -0.75; }
    };
  } else if (type >= 30 && type <= 32) { // Phasers
    const aps = []; let prev = s.input;
    for (let i = 0; i < 6; i++) { const a = add(ctx.createBiquadFilter()); a.type = 'allpass'; a.frequency.value = 600; a.Q.value = 0.7; prev.connect(a); prev = a; aps.push(a); }
    prev.connect(s.wet); s.dry.gain.value = 0.7; s.wet.gain.value = 0.7;
    const l = lfo(ctx, 'sine', 0.5, 2400); stops.push(l.o); aps.forEach((a) => l.g.connect(a.detune));
    set = (e) => { const x = n01(e);
      if (type === 32) { l.g.gain.value = 0; aps.forEach((a) => smooth(a.frequency, expMap(x, 150, 6000))); }
      else { l.o.frequency.value = expMap(x, 0.05, type === 30 ? 4 : 10); l.g.gain.value = type === 30 ? 2400 : 1600; }
    };
  } else { // 33 Tremolo, 34 Off Beater, 35 Pumper, 36 Repeater, 37 Slicer
    const vca = add(ctx.createGain()); s.input.connect(vca); vca.connect(s.wet);
    const o = ctx.createOscillator(); o.start(); stops.push(o); const dg = add(ctx.createGain()); o.connect(dg); dg.connect(vca.gain);
    set = (e, tp) => { const x = n01(e); const bh = tp / 60;
      if (type === 33) { o.type = 'sine'; o.frequency.value = expMap(x, 1, 16); vca.gain.value = 0.6; dg.gain.value = 0.4; }
      else if (type === 34) { o.type = 'square'; o.frequency.value = bh; vca.gain.value = 0.5 - x * 0.1; dg.gain.value = 0.5; }
      else if (type === 35) { o.type = 'sawtooth'; o.frequency.value = bh; vca.gain.value = 1 - x * 0.45; dg.gain.value = x * 0.45; }
      else { o.type = 'square'; o.frequency.value = bh * [2, 4, 8][Math.min(2, Math.floor(x * 3))] * (type === 36 ? 2 : 1); vca.gain.value = 0.5; dg.gain.value = 0.5; }
    };
  }
  set(edit, tempo);
  return {
    input: s.input, output: s.output, type,
    set: (e, tp) => set(e, tp),
    dispose() { stops.forEach((o) => { try { o.stop(); } catch {} }); [s.input, s.output, s.dry, s.wet, ...nodes].forEach((n) => { try { n.disconnect(); } catch {} }); },
  };
}

// ------------------------------------------------------------------ MFX
// Master effect fed by parts that have MFX Send on. Output includes the dry signal.
// X/Y follow the touch pad (0..127). Returns {input, output, setXY(x, y, tempo), dispose()}
export function makeMFX(ctx, type, tempo) {
  const s = shell(ctx); const nodes = []; const stops = [];
  const add = (n) => { nodes.push(n); return n; };
  let setXY = () => {};
  const sm = (p, v, tc = 0.03) => p.setTargetAtTime(v, ctx.currentTime, tc);
  const DIVS = [2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.1875, 0.125, 0.0625];
  const div = (x) => DIVS[Math.min(DIVS.length - 1, Math.floor(n01(x) * DIVS.length))];

  if (type <= 2) { // Mod Delay, Tape Delay, High Pass Delay
    const d = add(ctx.createDelay(5)), fb = add(ctx.createGain()), f = add(ctx.createBiquadFilter());
    f.type = type === 2 ? 'highpass' : 'lowpass'; f.frequency.value = type === 2 ? 600 : type === 1 ? 3500 : 9000;
    s.input.connect(d); d.connect(f); f.connect(fb); fb.connect(d); f.connect(s.wet);
    if (type !== 2) { const l = lfo(ctx, 'sine', type === 1 ? 0.6 : 0.25, type === 1 ? 0.0015 : 0.003); l.g.connect(d.delayTime); stops.push(l.o); }
    setXY = (x, y, tp) => { sm(d.delayTime, divSeconds(tp, div(x)), 0.05); fb.gain.value = n01(y) * 0.88; s.wet.gain.value = 0.35 + n01(y) * 0.45; if (type === 2) sm(f.frequency, expMap(n01(y), 200, 3000)); };
  } else if (type <= 5) { // Reverbs
    const c = add(ctx.createConvolver()), pre = add(ctx.createBiquadFilter()); pre.type = 'highpass'; pre.frequency.value = 180;
    s.input.connect(pre); pre.connect(c); c.connect(s.wet);
    let lastLen = -1;
    setXY = (x, y) => { const len = Math.round(((type === 3 ? 1.5 : type === 4 ? 0.5 : 2.5) + n01(x) * (type === 4 ? 1.2 : 3)) * 4) / 4;
      if (len !== lastLen) { lastLen = len; c.buffer = reverbIR(ctx, len, type === 5 ? 0.2 : 0.55); }
      s.wet.gain.value = n01(y) * (type === 5 ? 1.4 : 1); s.dry.gain.value = 1 - n01(y) * 0.3; };
  } else if ([6, 7, 8, 11, 12, 13, 14, 15, 16].includes(type)) { // Loop / repeat family
    const d = add(ctx.createDelay(5)), fb = add(ctx.createGain()), f = add(ctx.createBiquadFilter()), vca = add(ctx.createGain());
    f.type = 'lowpass'; f.frequency.value = 18000;
    s.input.connect(vca); vca.connect(d); d.connect(fb); fb.connect(f); f.connect(d); d.connect(s.wet);
    const l = (type === 7 || type === 12) ? lfo(ctx, 'sawtooth', 2, type === 12 ? 0.02 : 0.006) : null; if (l) { l.g.connect(d.delayTime); stops.push(l.o); }
    setXY = (x, y, tp) => { const beats = type === 14 ? 0.125 : type === 15 || type === 16 ? 0.25 : div(x) * 0.5;
      sm(d.delayTime, divSeconds(tp, Math.max(0.03, beats)), 0.005); fb.gain.value = type === 14 ? 0.3 : 0.92;
      vca.gain.value = type === 14 ? 1 : 0.9; s.dry.gain.value = type === 14 ? 1 : 1 - n01(y); s.wet.gain.value = type === 14 ? 0.8 : 0.4 + n01(y) * 0.6;
      if (type === 12) sm(f.frequency, expMap(1 - n01(y), 300, 18000)); else sm(f.frequency, expMap(1 - n01(y) * 0.5, 800, 18000)); };
  } else if (type === 9 || type === 31) { // Slicer, Auto Pan
    if (type === 9) {
      const vca = add(ctx.createGain()), o = ctx.createOscillator(), dg = add(ctx.createGain()); o.type = 'square'; o.start(); stops.push(o);
      o.connect(dg); dg.connect(vca.gain); vca.gain.value = 0.5; s.input.connect(vca); vca.connect(s.wet);
      setXY = (x, y, tp) => { o.frequency.value = (tp / 60) / div(x); dg.gain.value = 0.5 * n01(y) + 0.1; s.dry.gain.value = 0; s.wet.gain.value = 1; };
    } else {
      const p = add(ctx.createStereoPanner()), o = ctx.createOscillator(), dg = add(ctx.createGain()); o.start(); stops.push(o); o.connect(dg); dg.connect(p.pan);
      s.input.connect(p); p.connect(s.wet);
      setXY = (x, y) => { o.frequency.value = expMap(n01(x), 0.1, 10); dg.gain.value = n01(y); s.dry.gain.value = 0; };
    }
  } else if ([10, 17, 18, 19, 20].includes(type)) { // Filters & wah
    const f = add(ctx.createBiquadFilter()), f2 = add(ctx.createBiquadFilter());
    f.type = f2.type = type === 18 ? 'highpass' : type === 19 || type === 20 ? 'bandpass' : 'lowpass';
    s.input.connect(f); f.connect(f2); f2.connect(s.wet); s.dry.gain.value = 0;
    if (type === 20) { const l = lfo(ctx, 'triangle', 1.5, 1800); l.g.connect(f.detune); l.g.connect(f2.detune); stops.push(l.o); }
    setXY = (x, y) => { const fr = expMap(n01(x), 50, 16000); sm(f.frequency, fr); sm(f2.frequency, fr); f.Q.value = 0.7 + n01(y) * 12; f2.Q.value = 0.5; s.wet.gain.value = type === 19 ? 1.6 : 1; };
  } else if (type === 21) { // Tube EQ
    const lo = add(ctx.createBiquadFilter()), hi = add(ctx.createBiquadFilter()), sh = add(ctx.createWaveShaper());
    lo.type = 'lowshelf'; lo.frequency.value = 150; hi.type = 'highshelf'; hi.frequency.value = 5000; sh.curve = driveCurve(0.08);
    s.input.connect(lo); lo.connect(hi); hi.connect(sh); sh.connect(s.wet); s.dry.gain.value = 0;
    setXY = (x, y) => { lo.gain.value = (n01(y) - 0.5) * 24; hi.gain.value = (n01(x) - 0.5) * 24; };
  } else if (type === 22 || type === 23) { // Decimator, Distortion
    const sh = add(ctx.createWaveShaper()), f = add(ctx.createBiquadFilter()); f.type = 'lowpass'; sh.oversample = '2x';
    s.input.connect(sh); sh.connect(f); f.connect(s.wet);
    setXY = (x, y) => { if (type === 22) { sh.curve = crushCurve(Math.max(2, Math.round(12 - n01(y) * 10))); sm(f.frequency, expMap(1 - n01(x), 800, 18000)); }
      else { sh.curve = driveCurve(n01(y), 'hard'); sm(f.frequency, expMap(n01(x), 600, 14000)); }
      s.dry.gain.value = 0; s.wet.gain.value = 0.6; };
  } else if (type === 24 || type === 25) { // Compressor, Limiter
    const c = add(ctx.createDynamicsCompressor()), mk = add(ctx.createGain()); s.input.connect(c); c.connect(mk); mk.connect(s.wet); s.dry.gain.value = 0;
    setXY = (x, y) => { c.threshold.value = -n01(x) * 45; c.ratio.value = type === 25 ? 20 : 2 + n01(y) * 10; c.attack.value = 0.003; c.release.value = 0.15; mk.gain.value = 1 + n01(x) * 2; };
  } else if (type >= 26 && type <= 28) { // Chorus, XY Flanger, LFO Flanger
    const d = add(ctx.createDelay(0.1)), fb = add(ctx.createGain()); s.input.connect(d); d.connect(fb); fb.connect(d); d.connect(s.wet);
    const l = lfo(ctx, 'triangle', 0.3, 0.003); l.g.connect(d.delayTime); stops.push(l.o);
    setXY = (x, y) => { if (type === 26) { d.delayTime.value = 0.015; l.g.gain.value = 0.002 + n01(y) * 0.006; l.o.frequency.value = expMap(n01(x), 0.1, 5); fb.gain.value = 0.15; }
      else if (type === 27) { l.g.gain.value = 0; sm(d.delayTime, expMap(1 - n01(x), 0.0005, 0.012)); fb.gain.value = n01(y) * 0.9; }
      else { d.delayTime.value = 0.004; l.g.gain.value = 0.0035; l.o.frequency.value = expMap(n01(x), 0.05, 8); fb.gain.value = n01(y) * 0.9; }
      s.wet.gain.value = 0.7; };
  } else { // 29 XY Phaser, 30 LFO Phaser
    const aps = []; let prev = s.input;
    for (let i = 0; i < 8; i++) { const a = add(ctx.createBiquadFilter()); a.type = 'allpass'; a.frequency.value = 700; prev.connect(a); prev = a; aps.push(a); }
    const fb = add(ctx.createGain()); prev.connect(s.wet);
    const l = lfo(ctx, 'sine', 0.4, 0); stops.push(l.o); aps.forEach((a) => l.g.connect(a.detune));
    setXY = (x, y) => { if (type === 29) { l.g.gain.value = 0; aps.forEach((a) => sm(a.frequency, expMap(n01(x), 100, 8000))); }
      else { l.o.frequency.value = expMap(n01(x), 0.05, 8); l.g.gain.value = 2400; } aps.forEach((a) => (a.Q.value = 0.5 + n01(y) * 4)); s.wet.gain.value = 0.8; };
  }
  return {
    input: s.input, output: s.output, type,
    setXY: (x, y, tp) => setXY(x, y, tp),
    dispose() { stops.forEach((o) => { try { o.stop(); } catch {} }); [s.input, s.output, s.dry, s.wet, ...nodes].forEach((n) => { try { n.disconnect(); } catch {} }); },
  };
}
