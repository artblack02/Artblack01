// Korg electribe sampler file formats
// - e2sSample.all : 4096-byte header (magic + u32 offset table) followed by RIFF/WAVE files
//                    each carrying a "korg" chunk with an "esli" sub-chunk (1172 bytes of metadata)
// - .e2sallpat    : KORG header (0x100) + GLST global block + 250 pattern blocks of 0x4000 bytes
//                    starting at 0x10000. Each block = 0x100 bytes 0xFF padding + PTST pattern data.
// - .e2spat       : KORG header (0x100) + one 16384-byte PTST pattern
// Pattern layout follows the official electribe sampler MIDI Implementation (TABLE 1–6).

export const CATEGORIES = ['Analog', 'Audio In', 'Kick', 'Snare', 'Clap', 'HiHat', 'Cymbal', 'Hits', 'Shots', 'Voice', 'SE', 'FX', 'Tom', 'Perc.', 'Phrase', 'Loop', 'PCM', 'User'];

export const ANALOG_OSCS = ['SAW', 'PULSE', 'TRIANGLE', 'SINE', 'UNI-SAW', 'UNI-SQU', 'UNI-TRI', 'UNI-SINE', 'SYNC-SAW', 'SYNC-SQU', 'SYNC-TRI', 'SYNC-SINE', 'HPF NOISE', 'LPF NOISE', 'LOFI NOISE', 'REZ NOISE', 'Audio In Mn', 'Audio In St'];

export const IFX_TYPES = ['Punch', 'Overdrive', 'Distortion', 'Decimator', 'Bit Crusher', 'Ring Modulator', 'Sustainer', 'Limiter', 'Low EQ', 'Mid EQ', 'High EQ', 'Radio EQ', 'Exciter', 'Low Pass Filter', 'High Pass Filter', 'Band Plus Filter', 'Talk Filter', 'Delay 1/4', 'Delay 3/16', 'Delay 1/8', 'Delay 1/16', 'Roller 1/32', 'One Delay', 'Short Delay', 'Ring Delay 1', 'Ring Delay 2', 'Chorus', 'Flanger LFO', 'Flanger +', 'Flanger -', 'Phaser LFO 1', 'Phaser LFO 2', 'Phaser Manual', 'Tremolo', 'Off Beater', 'Pumper', 'Repeater', 'Slicer'];

export const MFX_TYPES = ['Mod Delay', 'Tape Delay', 'High Pass Delay', 'Hall Reverb', 'Room Reverb', 'Wet Reverb', 'Looper', 'Pitch Looper', 'Step Shifter', 'Slicer', 'Jag Filter', 'Grain Shifter', 'Vinyl Break', 'Seq Reverse', 'Seq Doubler', 'Odd Stepper', 'Even Stepper', 'Low Pass Filter', 'High Pass Filter', 'Band Plus Filter', 'Touch Wah', 'Tube EQ', 'Decimator', 'Distortion', 'Compressor', 'Limiter', 'Chorus', 'XY Flanger', 'LFO Flanger', 'XY Phaser', 'LFO Phaser', 'Auto Pan'];

export const GROOVE_TYPES = ['Conga 1', 'Conga 2', 'Conga 3', 'Bongo 1', 'Bongo 2', 'Bongo 3', 'Cabasa 1', 'Cabasa 2', 'Claves 1', 'Claves 2', 'Cowbell 1', 'Agogo 1', 'Agogo 2', 'Tambourine', 'Off Beat', 'On Beat', 'Push 5&13', 'Pull 5&13', 'Oval Groove', 'Laidback', 'Rushbeat', 'The One', 'Synchopation', 'Crescendo', 'Decrescendo'];

const MOD_SRC = [['EG+', 'eg+'], ['EG+ BPM', 'eg+'], ['EG-', 'eg-'], ['EG- BPM', 'eg-'], ['LFOTri', 'tri'], ['LFOTriB', 'tri'], ['SawUpB', 'sawup'], ['SawDwnB', 'sawdn'], ['SquUpB', 'squp'], ['SquDwnB', 'squdn'], ['S&HBPM', 'sh'], ['Random', 'rnd']];
const MOD_DST = ['Filter', 'Pitch', 'OSC', 'Level', 'Pan', 'IFX'];
export const MOD_TYPES = [];
MOD_SRC.forEach(([n, src], si) => MOD_DST.forEach((d) => MOD_TYPES.push({ name: `${n} ${d}`, src, dst: d.toLowerCase(), bpm: n.includes('BPM') || n.endsWith('B') }))); // 72 entries

export const SCALES = [
  ['Chromatic', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]], ['Ionian', [0, 2, 4, 5, 7, 9, 11]], ['Dorian', [0, 2, 3, 5, 7, 9, 10]], ['Phrygian', [0, 1, 3, 5, 7, 8, 10]], ['Lydian', [0, 2, 4, 6, 7, 9, 11]], ['Mixolydian', [0, 2, 4, 5, 7, 9, 10]], ['Aeolian', [0, 2, 3, 5, 7, 8, 10]], ['Locrian', [0, 1, 3, 5, 6, 8, 10]], ['Harm minor', [0, 2, 3, 5, 7, 8, 11]], ['Melo minor', [0, 2, 3, 5, 7, 9, 11]], ['Major Blues', [0, 2, 3, 4, 7, 9]], ['minor Blues', [0, 3, 5, 6, 7, 10]], ['Diminished', [0, 2, 3, 5, 6, 8, 9, 11]], ['Com.Dim', [0, 1, 3, 4, 6, 7, 9, 10]], ['Major Penta', [0, 2, 4, 7, 9]], ['minor Penta', [0, 3, 5, 7, 10]], ['Raga 1', [0, 1, 4, 5, 7, 8, 11]], ['Raga 2', [0, 1, 4, 6, 7, 9, 11]], ['Raga 3', [0, 1, 3, 6, 7, 8, 11]], ['Arabic', [0, 2, 4, 5, 6, 8, 10]], ['Spanish', [0, 1, 3, 4, 5, 7, 8, 10]], ['Gypsy', [0, 2, 3, 6, 7, 8, 11]], ['Egyptian', [0, 2, 5, 7, 10]], ['Hawaiian', [0, 2, 3, 7, 9]], ['Pelog', [0, 1, 3, 7, 8]], ['Japanese', [0, 1, 5, 7, 8]], ['Ryuku', [0, 4, 5, 7, 11]], ['Chinese', [0, 4, 6, 7, 11]], ['Bass Line', [0, 7, 10]], ['Whole Tone', [0, 2, 4, 6, 8, 10]], ['minor 3rd', [0, 3, 6, 9]], ['Major 3rd', [0, 4, 8]], ['4th Interval', [0, 5, 10]], ['5th Interval', [0, 7]], ['Octave', [0]],
];
export const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const BEATS = ['16', '32', '8 Tri', '16 Tri'];
export const VOICE_ASSIGN = ['Mono1', 'Mono2', 'Poly1', 'Poly2'];
export const MOTION_DEST = ['Off', '(Reserved)', 'Osc Pitch', 'Osc Glide', 'Osc Edit', 'Filter Cutoff', 'Filter Resonance', 'Filter EG Int', 'Mod Depth', 'Mod Speed', 'Amp Level', 'Amp Pan', 'EG Attack', 'EG Decay/Release', 'IFX Edit', 'Master FX X', 'Master FX Y', 'IFX On/Off', 'MFX Send', 'MFX Pad On/Off'];

// filter type byte: 0 = off, 1..6 LPF family, 7..11 HPF family, 12..16 BPF family (e2/e2s shared numbering)
export function filterKind(v) { if (!v) return 'off'; if (v <= 6) return 'lpf'; if (v <= 11) return 'hpf'; return 'bpf'; }
export const FILTER_CODE = { off: 0, lpf: 1, hpf: 7, bpf: 12 };

export function noteName(n) { return KEYS[n % 12] + (Math.floor(n / 12) - 1); }

const td = new TextDecoder('ascii');
function cstr(u8, off, len) { let e = off; while (e < off + len && u8[e] !== 0) e++; return td.decode(u8.subarray(off, e)).replace(/[^\x20-\x7e]/g, ''); }

// ---------------------------------------------------------------- Sample library
export function parseSampleAll(buf) {
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  const magic = cstr(u8, 0, 16);
  if (!magic.startsWith('e2s sample all')) throw new Error('Not an e2sSample.all file (bad header)');
  const samples = [];
  for (let i = 0; i < 1020; i++) {
    const off = dv.getUint32(0x10 + i * 4, true);
    if (!off) continue;
    try { samples.push(parseRiff(buf, off, i)); } catch (e) { console.warn('sample parse error at', off, e); }
  }
  samples.sort((a, b) => a.index - b.index);
  const byIndex = new Map(samples.map((s) => [s.index, s]));
  return { magic, samples, byIndex, size: buf.byteLength };
}

function parseRiff(buf, off, slot) {
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  if (cstr(u8, off, 4) !== 'RIFF') throw new Error('no RIFF');
  const riffSize = dv.getUint32(off + 4, true);
  let p = off + 12; const end = off + 8 + riffSize; let fmt, data, esli;
  while (p < end - 8) {
    const id = td.decode(u8.subarray(p, p + 4)); const sz = dv.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = { format: dv.getUint16(p + 8, true), channels: dv.getUint16(p + 10, true), rate: dv.getUint32(p + 12, true), blockAlign: dv.getUint16(p + 20, true), bits: dv.getUint16(p + 22, true) };
    else if (id === 'data') data = { off: p + 8, size: sz };
    else if (id === 'korg') esli = p + 8 + 8; // korg chunk holds one 'esli' sub-chunk (id + size + 1172 bytes)
    p += 8 + sz + (sz & 1);
  }
  const e = esli;
  const meta = {
    index: dv.getUint16(e + 0, true),
    name: cstr(u8, e + 2, 16),
    category: dv.getUint16(e + 0x12, true),
    importNum: dv.getUint16(e + 0x14, true),
    playPeriod: dv.getUint16(e + 0x22, true),
    volume: dv.getUint16(e + 0x24, true),
    start: dv.getUint32(e + 0x28, true),
    loopStart: dv.getUint32(e + 0x2c, true),
    end: dv.getUint32(e + 0x30, true),
    oneShot: u8[e + 0x34] === 1,
    stereo: u8[e + 0x41] === 1,
    plus12: u8[e + 0x42] === 1,
    rate: dv.getUint32(e + 0x48, true),
    tune: dv.getInt8(e + 0x4d),
  };
  let hasSlices = false; for (let k = e + 0x50; k < e + 1172; k++) if (u8[k]) { hasSlices = true; break; }
  meta.hasSlices = hasSlices;
  return { ...meta, slot, riffOff: off, riffLen: riffSize + 8, fmt, data, buf, _pcm: null };
}

// Decode PCM lazily into Float32 channel arrays
export function samplePCM(s) {
  if (s._pcm) return s._pcm;
  const dv = new DataView(s.buf, s.data.off, s.data.size);
  const ch = s.fmt.channels, bps = s.fmt.bits / 8; const frames = Math.floor(s.data.size / (ch * bps));
  const out = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) {
    const o = (i * ch + c) * bps;
    out[c][i] = bps === 2 ? dv.getInt16(o, true) / 32768 : bps === 3 ? (((dv.getUint8(o + 2) << 24) | (dv.getUint8(o + 1) << 16) | (dv.getUint8(o) << 8)) >> 8) / 8388608 : (dv.getUint8(o) - 128) / 128;
  }
  s._pcm = { channels: out, frames, rate: s.fmt.rate };
  return s._pcm;
}

export function sampleWavBlob(s) { return new Blob([new Uint8Array(s.buf, s.riffOff, s.riffLen)], { type: 'audio/wav' }); }

// ---------------------------------------------------------------- Patterns
export const PAT_SIZE = 16384;
const PART_OFF = 2048, PART_LEN = 816, STEP_OFF = 48, STEP_LEN = 12;

export function parseAllPattern(buf) {
  const u8 = new Uint8Array(buf);
  const magic = cstr(u8, 0, 4), device = cstr(u8, 0x10, 16);
  if (magic !== 'KORG') throw new Error('Not a KORG pattern file');
  const header = u8.slice(0, 0x100);
  const global = u8.slice(0x100, 0x200);
  const patterns = [];
  for (let i = 0; i < 250; i++) {
    const base = 0x10000 + i * 0x4000 + 0x100;
    const data = new Uint8Array(PAT_SIZE);
    data.set(u8.subarray(base, Math.min(base + 0x3f00, u8.length)));
    patterns.push(new Pattern(data));
  }
  return { header, global, device, patterns, raw: u8.slice(0) };
}

export function parseSinglePattern(buf) {
  const u8 = new Uint8Array(buf);
  let off = cstr(u8, 0, 4) === 'KORG' ? 0x100 : 0;
  if (cstr(u8, off, 4) !== 'PTST') throw new Error('No PTST pattern block found');
  const data = new Uint8Array(PAT_SIZE); data.set(u8.subarray(off, off + PAT_SIZE));
  return new Pattern(data);
}

export function buildAllPattern(file) {
  const out = file.raw.slice(0);
  for (let i = 0; i < 250; i++) out.set(file.patterns[i].data.subarray(0, 0x3f00), 0x10000 + i * 0x4000 + 0x100);
  return new Blob([out], { type: 'application/octet-stream' });
}

export function buildSinglePattern(file, pat) {
  const out = new Uint8Array(0x100 + PAT_SIZE);
  out.set(file.header); out.set(pat.data, 0x100);
  return new Blob([out], { type: 'application/octet-stream' });
}

export class Pattern {
  constructor(data) { this.data = data; this.dv = new DataView(data.buffer, data.byteOffset, data.byteLength); }
  get name() { return cstr(this.data, 16, 18); }
  set name(v) { const s = v.slice(0, 17); for (let i = 0; i < 18; i++) this.data[16 + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0; }
  get tempo() { return this.dv.getUint16(34, true) / 10; }
  set tempo(v) { this.dv.setUint16(34, Math.round(Math.max(20, Math.min(300, v)) * 10), true); }
  get swing() { return this.dv.getInt8(36); }
  set swing(v) { this.dv.setInt8(36, Math.max(-48, Math.min(48, v | 0))); }
  get length() { return (this.data[37] & 3) + 1; }
  set length(v) { this.data[37] = Math.max(1, Math.min(4, v)) - 1; }
  get beat() { return this.data[38] & 3; }
  set beat(v) { this.data[38] = v & 3; }
  get key() { return this.data[39] % 12; }
  set key(v) { this.data[39] = v; }
  get scale() { return Math.min(this.data[40], SCALES.length - 1); }
  set scale(v) { this.data[40] = v; }
  get chordset() { return this.data[41]; }
  get level() { return 127 - this.data[42]; }
  set level(v) { this.data[42] = 127 - v; }
  get mfxType() { return this.data[61] % 32; }
  set mfxType(v) { this.data[61] = v; }
  get mfxX() { return this.data[62]; } set mfxX(v) { this.data[62] = v; }
  get mfxY() { return this.data[63]; } set mfxY(v) { this.data[63] = v; }
  get mfxHold() { return this.data[65] > 0; } set mfxHold(v) { this.data[65] = v ? 1 : 0; }
  get alt1314() { return !!this.data[68]; } set alt1314(v) { this.data[68] = v ? 1 : 0; }
  get alt1516() { return !!this.data[69]; } set alt1516(v) { this.data[69] = v ? 1 : 0; }
  part(i) { return new Part(this, PART_OFF + i * PART_LEN); }
  get parts() { return Array.from({ length: 16 }, (_, i) => this.part(i)); }
  motion(slot) {
    const o = 256; const partSlot = this.data[o + slot], dest = this.data[o + 24 + slot];
    return { part: partSlot, dest, values: this.data.subarray(o + 48 + slot * 64, o + 48 + slot * 64 + 64) };
  }
  get isEmpty() { for (let i = 0; i < 16; i++) { const p = this.part(i); for (let s = 0; s < 64; s++) if (p.step(s).trig) return false; } return true; }
  noteCount() { let n = 0; for (let i = 0; i < 16; i++) { const p = this.part(i); for (let s = 0; s < 64; s++) if (p.step(s).trig) n++; } return n; }
}

const S8 = (v) => (v > 127 ? v - 256 : v);
export class Part {
  constructor(pat, off) { this.p = pat; this.o = off; this.d = pat.data; this.dv = pat.dv; }
  b(i) { return this.d[this.o + i]; }
  sb(i) { return S8(this.d[this.o + i]); }
  set(i, v) { this.d[this.o + i] = v & 0xff; }
  get lastStep() { return this.b(0) || 16; } set lastStep(v) { this.set(0, v >= 16 ? 0 : v); }
  get mute() { return !!this.b(1); } set mute(v) { this.set(1, v ? 1 : 0); }
  get voiceAssign() { return this.b(2) & 3; } set voiceAssign(v) { this.set(2, v); }
  get motionMode() { return this.b(3); }
  get osc() { return this.dv.getUint16(this.o + 8, true); } set osc(v) { this.dv.setUint16(this.o + 8, v, true); }
  get oscEdit() { return this.b(11); } set oscEdit(v) { this.set(11, v); }
  get filterType() { return this.b(12); } set filterType(v) { this.set(12, v); }
  get cutoff() { return this.b(13); } set cutoff(v) { this.set(13, v); }
  get resonance() { return this.b(14); } set resonance(v) { this.set(14, v); }
  get egInt() { return this.sb(15); } set egInt(v) { this.set(15, v); }
  get modType() { return Math.min(this.b(16), 71); } set modType(v) { this.set(16, v); }
  get modSpeed() { return this.b(17); } set modSpeed(v) { this.set(17, v); }
  get modDepth() { return this.b(18); } set modDepth(v) { this.set(18, v); }
  get attack() { return this.b(20); } set attack(v) { this.set(20, v); }
  get decay() { return this.b(21); } set decay(v) { this.set(21, v); }
  get level() { return this.b(24); } set level(v) { this.set(24, v); }
  get pan() { return this.sb(25); } set pan(v) { this.set(25, v); }
  get egOn() { return !!this.b(26); } set egOn(v) { this.set(26, v ? 1 : 0); }
  get mfxSend() { return !!this.b(27); } set mfxSend(v) { this.set(27, v ? 1 : 0); }
  get grooveType() { return this.b(28); }
  get grooveDepth() { return this.b(29); }
  get ifxOn() { return !!this.b(32); } set ifxOn(v) { this.set(32, v ? 1 : 0); }
  get ifxType() { return Math.min(this.b(33), 37); } set ifxType(v) { this.set(33, v); }
  get ifxEdit() { return this.b(34); } set ifxEdit(v) { this.set(34, v); }
  get pitch() { return this.sb(36); } set pitch(v) { this.set(36, v); }
  get glide() { return this.b(37); } set glide(v) { this.set(37, v); }
  step(i) { return new Step(this.d, this.o + STEP_OFF + i * STEP_LEN); }
}

export class Step {
  constructor(d, o) { this.d = d; this.o = o; }
  get on() { return !!this.d[this.o]; } set on(v) { this.d[this.o] = v ? 1 : 0; }
  get gate() { return this.d[this.o + 1]; } set gate(v) { this.d[this.o + 1] = v; }
  get tie() { const g = this.d[this.o + 1]; return g === 127 || g === 255; }
  get velocity() { return this.d[this.o + 2] || 96; } set velocity(v) { this.d[this.o + 2] = Math.max(1, Math.min(127, v)); }
  get trig() { return !!this.d[this.o + 3] && !!this.d[this.o]; } set trig(v) { this.d[this.o + 3] = v ? 1 : 0; }
  get notes() { const n = []; for (let k = 0; k < 4; k++) { const v = this.d[this.o + 4 + k]; if (v) n.push(v - 1); } return n; }
  setNote(slot, note) { this.d[this.o + 4 + slot] = note == null ? 0 : note + 1; }
  clear() { for (let k = 0; k < 8; k++) this.d[this.o + k] = 0; this.d[this.o + 1] = 72; this.d[this.o + 2] = 96; }
}

export function oscName(osc, lib) {
  if (osc < 18) return ANALOG_OSCS[osc];
  const s = lib && lib.byIndex.get(osc);
  return s ? s.name : `Empty ${osc + 1}`;
}

// ---------------------------------------------------------------- Sample library writer
// Builds one electribe sample (RIFF WAVE + korg/esli chunk) the way Oe2sSLE / the device do.
// pcm: Int16Array, interleaved when channels === 2. index: zero-based oscillator slot (500..998 for user 501..999)
export function makeSampleRiff({ index, name, category, pcm, channels, rate, oneShot = true, loopStart = null, volume = 65535, plus12 = false, tune = 0 }) {
  const blockAlign = 2 * channels, dataSize = pcm.length * 2, pad = dataSize & 1;
  const riffSize = 4 + (8 + 16) + (8 + dataSize + pad) + (8 + 1180);
  const out = new Uint8Array(8 + riffSize), dv = new DataView(out.buffer);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  w(0, 'RIFF'); dv.setUint32(4, riffSize, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, channels, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * blockAlign, true); dv.setUint16(32, blockAlign, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, dataSize, true);
  new Uint8Array(out.buffer, 44, dataSize).set(new Uint8Array(pcm.buffer, pcm.byteOffset, dataSize));
  let k = 44 + dataSize + pad;
  w(k, 'korg'); dv.setUint32(k + 4, 1180, true); w(k + 8, 'esli'); dv.setUint32(k + 12, 1172, true);
  const e = k + 16; const end = Math.max(0, dataSize - blockAlign);
  dv.setUint16(e, index, true);
  const nm = String(name).replace(/[^\x20-\x7e]/g, '').slice(0, 16); w(e + 2, nm);
  dv.setUint16(e + 0x12, category, true);
  dv.setUint16(e + 0x14, index >= 500 ? 550 + index - 500 : 50 + index, true); // import number (Oe2sSLE convention)
  out.set([0, 0, 0, 0x7f, 0, 1, 0, 0, 0, 0, 0, 0], e + 0x16);
  dv.setUint16(e + 0x22, Math.round(63132 - Math.log2(rate) * 3072), true); // playback period
  dv.setUint16(e + 0x24, volume, true);
  dv.setUint32(e + 0x28, 0, true);
  dv.setUint32(e + 0x2c, oneShot || loopStart == null ? end : Math.min(end, loopStart * blockAlign), true);
  dv.setUint32(e + 0x30, end, true);
  out[e + 0x34] = oneShot ? 1 : 0;
  dv.setUint32(e + 0x3c, dataSize, true);
  out[e + 0x40] = 1; out[e + 0x41] = channels === 2 ? 1 : 0; out[e + 0x42] = plus12 ? 1 : 0;
  out.set([0x01, 0xb0, 0x04, 0x00, 0x00], e + 0x43);
  dv.setUint32(e + 0x48, rate, true);
  dv.setInt8(e + 0x4d, tune);
  dv.setUint16(e + 0x4e, index, true);
  return out;
}

// entries: [{index, bytes: Uint8Array RIFF}] -> e2sSample.all Blob
export function buildSampleAll(entries) {
  const sorted = [...entries].sort((a, b) => a.index - b.index);
  const total = 0x1000 + sorted.reduce((a, s) => a + s.bytes.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  const magic = 'e2s sample all'; for (let i = 0; i < magic.length; i++) out[i] = magic.charCodeAt(i); out[14] = 0x1a; out[15] = 0;
  let p = 0x1000;
  for (const s of sorted) { if (s.index < 0 || s.index >= 1020) continue; dv.setUint32(0x10 + s.index * 4, p, true); out.set(s.bytes, p); p += s.bytes.length; }
  return new Blob([out], { type: 'application/octet-stream' });
}
export function sampleRiffBytes(s) { return new Uint8Array(s.buf, s.riffOff, s.riffLen); }
