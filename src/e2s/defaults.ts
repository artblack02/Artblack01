// Synthesized starter sample library and valid blank 250-pattern .e2sallpat generator.
// Used when bundled factory binary files are absent so the player, audio classifier,
// sequencer, and Bank Builder work immediately out of the box.

import {
  GLST_DEFAULT_BYTES,
  PAT_SIZE,
  Pattern,
  PatternFile,
  SampleLibrary,
  buildSampleAll,
  makeSampleRiff,
  parseAllPattern,
  parseSampleAll,
} from './formats';

const RATE = 44100;

function synthPCM(sec: number, fn: (t: number, i: number, rand: () => number) => number): Int16Array {
  const n = Math.max(2, Math.round(RATE * sec));
  const out = new Int16Array(n);
  let seed = 0x12345678;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, fn(i / RATE, i, rand)));
    out[i] = Math.round(v * 31000);
  }
  return out;
}

function kickSample(f0: number, f1: number, decay: number, click = 0.25): Int16Array {
  let phase = 0;
  return synthPCM(Math.min(0.8, decay * 4.5), (t, _i, rand) => {
    const f = f1 + (f0 - f1) * Math.exp(-t * 42);
    phase += (2 * Math.PI * f) / RATE;
    const body = Math.sin(phase) * Math.exp(-t / decay);
    const punch = rand() * click * Math.exp(-t / 0.006);
    return Math.tanh((body + punch) * 1.4);
  });
}

function snareSample(toneHz: number, bodyDecay: number, noiseDecay: number): Int16Array {
  let lp = 0;
  return synthPCM(Math.min(0.65, noiseDecay * 4.5), (t, _i, rand) => {
    const tone = Math.sin(2 * Math.PI * toneHz * t) * Math.exp(-t / bodyDecay) * 0.65;
    const n = rand();
    lp = lp * 0.4 + n * 0.6;
    const snap = (n - lp * 0.5) * Math.exp(-t / noiseDecay) * 0.85;
    return Math.tanh((tone + snap) * 1.2);
  });
}

function clapSample(spread = 0.012, tail = 0.14): Int16Array {
  let lp = 0;
  return synthPCM(0.5, (t, _i, rand) => {
    const n = rand();
    lp = lp * 0.55 + n * 0.45;
    const bp = n - lp * 0.85;
    const burst =
      (t < spread * 3
        ? Math.exp(-((t % spread) / 0.004))
        : 0) * 0.9;
    const env = burst + Math.exp(-Math.max(0, t - spread * 2) / tail) * 0.55;
    return Math.tanh(bp * env * 2.2);
  });
}

function hatSample(decay: number, hpCut = 0.72): Int16Array {
  let prev = 0;
  return synthPCM(Math.min(1.3, decay * 5), (t, _i, rand) => {
    const metallic =
      Math.sign(Math.sin(2 * Math.PI * 320 * t)) * 0.15 +
      Math.sign(Math.sin(2 * Math.PI * 540 * t)) * 0.15 +
      Math.sign(Math.sin(2 * Math.PI * 810 * t)) * 0.15 +
      rand() * 0.65;
    const hp = metallic - prev * hpCut;
    prev = metallic;
    return hp * Math.exp(-t / decay) * 0.75;
  });
}

function tomSample(f0: number, f1: number, decay: number): Int16Array {
  let phase = 0;
  return synthPCM(0.55, (t, _i, rand) => {
    const f = f1 + (f0 - f1) * Math.exp(-t * 18);
    phase += (2 * Math.PI * f) / RATE;
    return (Math.sin(phase) + rand() * 0.06 * Math.exp(-t / 0.015)) * Math.exp(-t / decay) * 0.85;
  });
}

function percSample(hz: number, ratio: number, decay: number): Int16Array {
  return synthPCM(0.35, (t) => {
    const mod = Math.sin(2 * Math.PI * hz * ratio * t) * 2.2 * Math.exp(-t / (decay * 0.5));
    return Math.sin(2 * Math.PI * hz * t + mod) * Math.exp(-t / decay) * 0.8;
  });
}

function chordStabSample(freqs: number[]): Int16Array {
  return synthPCM(0.65, (t) => {
    let s = 0;
    for (const f of freqs) {
      s += Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t);
    }
    const env = Math.min(1, t / 0.005) * Math.exp(-t / 0.19);
    return (s / freqs.length) * env * 0.85;
  });
}

export async function createDefaultSampleLibrary(): Promise<SampleLibrary> {
  // Indices 18..43 (displayed #019..#044), spanning all 7 DRUM_CATS (>= 21 examples for k-NN training)
  const defs: { index: number; name: string; cat: number; pcm: Int16Array }[] = [
    { index: 18, name: '909 Kick', cat: 2, pcm: kickSample(155, 48, 0.22, 0.3) },
    { index: 19, name: '808 SubKick', cat: 2, pcm: kickSample(120, 40, 0.38, 0.12) },
    { index: 20, name: 'Punch Kick', cat: 2, pcm: kickSample(180, 54, 0.16, 0.4) },
    { index: 21, name: 'Crisp Snare', cat: 3, pcm: snareSample(195, 0.07, 0.14) },
    { index: 22, name: 'Tight Snare', cat: 3, pcm: snareSample(230, 0.05, 0.09) },
    { index: 23, name: '808 Snare', cat: 3, pcm: snareSample(175, 0.08, 0.17) },
    { index: 24, name: 'Analog Clap', cat: 4, pcm: clapSample(0.011, 0.14) },
    { index: 25, name: 'Tight Clap', cat: 4, pcm: clapSample(0.008, 0.09) },
    { index: 26, name: 'Room Clap', cat: 4, pcm: clapSample(0.014, 0.18) },
    { index: 27, name: 'Closed Hat', cat: 5, pcm: hatSample(0.032, 0.78) },
    { index: 28, name: 'Tight Hat', cat: 5, pcm: hatSample(0.022, 0.82) },
    { index: 29, name: 'Open Hat', cat: 5, pcm: hatSample(0.24, 0.72) },
    { index: 30, name: 'Crash Cymbal', cat: 6, pcm: hatSample(0.62, 0.66) },
    { index: 31, name: 'Ride Bell', cat: 6, pcm: hatSample(0.45, 0.74) },
    { index: 32, name: 'Splash Cym', cat: 6, pcm: hatSample(0.38, 0.7) },
    { index: 33, name: 'Low Tom', cat: 12, pcm: tomSample(155, 82, 0.19) },
    { index: 34, name: 'Mid Tom', cat: 12, pcm: tomSample(220, 125, 0.15) },
    { index: 35, name: 'High Tom', cat: 12, pcm: tomSample(310, 185, 0.13) },
    { index: 36, name: 'FM Rimshot', cat: 13, pcm: percSample(760, 1.41, 0.045) },
    { index: 37, name: 'Wood Block', cat: 13, pcm: percSample(920, 1.5, 0.055) },
    { index: 38, name: 'Cowbell', cat: 13, pcm: percSample(540, 1.48, 0.11) },
    { index: 39, name: 'Minor Stab', cat: 7, pcm: chordStabSample([261.63, 311.13, 392.0, 466.16]) },
    { index: 40, name: 'Sub Bass', cat: 8, pcm: kickSample(98, 55, 0.34, 0.02) },
  ];

  const entries = defs.map((d) => ({
    index: d.index,
    bytes: makeSampleRiff({
      index: d.index,
      name: d.name,
      category: d.cat,
      pcm: d.pcm,
      channels: 1,
      rate: RATE,
      oneShot: true,
    }),
  }));

  const blob = buildSampleAll(entries);
  const lib = parseSampleAll(await blob.arrayBuffer());
  lib.isStarter = true;
  return lib;
}

function makeBlankPatternBlock(name = 'Init Pattern'): Uint8Array {
  const data = new Uint8Array(PAT_SIZE);
  const p = new Pattern(data);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) data[off + i] = s.charCodeAt(i);
  };
  w(0, 'PTST');
  w(0x3bfc, 'PTED');
  p.name = name;
  p.tempo = 120;
  p.swing = 0;
  p.length = 1;
  p.beat = 0;
  p.key = 0;
  p.scale = 0;
  data[0x29] = 2; // chordset default
  p.level = 100;
  data[0x31] = 0x1c;
  p.mfxType = 3; // Hall Reverb
  p.mfxX = 64;
  p.mfxY = 48;
  data[0x40] = 1;
  p.alt1314 = true; // classic open/closed hat choke group
  for (let i = 0; i < 16; i++) {
    const part = p.part(i);
    part.lastStep = 16;
    part.voiceAssign = 3; // Poly2 default matching init pattern
    part.set(3, 1); // motionMode default
    part.set(4, 1);
    part.osc = 0; // SAW default
    part.cutoff = 127;
    part.modSpeed = 0x21;
    part.level = 100;
    part.decay = 127;
    part.egOn = false;
    part.pan = 0;
    part.ifxEdit = 0x14;
    for (let s = 0; s < 64; s++) part.step(s).clear();
  }
  return data;
}

export function createDefaultAllPattern(): PatternFile {
  const totalSize = 0x10100 + 250 * PAT_SIZE; // 4,161,792 bytes (standard hardware size)
  const raw = new Uint8Array(totalSize);
  const w = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) raw[off + i] = str.charCodeAt(i);
  };
  // 0x0000..0x00FF: KORG file header (matches electribe_sampler_allpattern.e2sallpat)
  w(0x00, 'KORG');
  w(0x10, 'e2sampler');
  raw[0x20] = 0x01;
  raw.fill(0xff, 0x24, 0x100);

  // 0x0100..0x100FF: GLST..GLED global block + 0xFF padding
  w(0x100, 'GLST');
  for (const [off, val] of GLST_DEFAULT_BYTES) raw[0x100 + off] = val;
  w(0x1fc, 'GLED');
  raw.fill(0xff, 0x200, 0x10100);

  const initBlock = makeBlankPatternBlock('Init Pattern');
  for (let i = 0; i < 250; i++) {
    raw.set(initBlock, 0x10100 + i * PAT_SIZE);
  }

  // Populate Pattern 001 ("Starter Groove") with a musical 1-bar electro/house beat
  const starterData = makeBlankPatternBlock('Starter Groove');
  const pat = new Pattern(starterData);
  pat.tempo = 124;
  pat.swing = 12;
  pat.key = 0; // C
  pat.scale = 6; // Aeolian
  pat.level = 105;

  const setSteps = (
    partIdx: number,
    oscIdx: number,
    steps: number[],
    opts: { note?: number; vel?: number; gate?: number; level?: number; pan?: number; cutoff?: number; decay?: number; egOn?: boolean; filterType?: number; egInt?: number; mfxSend?: boolean } = {}
  ) => {
    const part = pat.part(partIdx);
    part.osc = oscIdx;
    part.level = opts.level ?? 102;
    part.pan = opts.pan ?? 0;
    part.cutoff = opts.cutoff ?? 127;
    part.decay = opts.decay ?? 127;
    part.egOn = opts.egOn ?? false;
    if (opts.filterType != null) part.filterType = opts.filterType;
    if (opts.egInt != null) part.egInt = opts.egInt;
    if (opts.mfxSend != null) part.mfxSend = opts.mfxSend;
    for (const s of steps) {
      const st = part.step(s);
      st.on = true;
      st.trig = true;
      st.gate = opts.gate ?? 72;
      st.velocity = opts.vel ?? (s % 4 === 0 ? 114 : 92);
      st.setNote(0, opts.note ?? 60);
    }
  };

  setSteps(0, 18, [0, 4, 8, 12], { level: 112 }); // 909 Kick
  setSteps(1, 21, [4, 12], { level: 96, mfxSend: true }); // Crisp Snare
  setSteps(2, 24, [4, 12], { level: 82, pan: -12, mfxSend: true }); // Analog Clap
  setSteps(3, 36, [3, 6, 11], { level: 74, pan: 20 }); // FM Rimshot
  setSteps(4, 39, [0, 7, 10], { note: 60, level: 78, pan: -22, mfxSend: true }); // Minor Stab
  setSteps(12, 27, [0, 2, 4, 6, 8, 10, 12, 14], { level: 76, pan: 16 }); // Closed Hat
  setSteps(13, 29, [2, 10], { level: 72, pan: 16 }); // Open Hat (choked by 13-14 alt)
  setSteps(8, 0, [0, 2, 3, 6, 8, 10, 12, 14], {
    note: 36,
    level: 84,
    cutoff: 52,
    filterType: 1,
    egInt: 36,
    decay: 56,
    egOn: true,
    gate: 60,
  }); // Analog SAW bass

  // Vary bass notes across steps
  const bassPart = pat.part(8);
  bassPart.step(6).setNote(0, 39);
  bassPart.step(10).setNote(0, 43);
  bassPart.step(12).setNote(0, 41);
  bassPart.step(14).setNote(0, 39);

  raw.set(starterData, 0x10100);
  return parseAllPattern(raw.buffer);
}
