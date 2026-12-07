// Korg electribe sampler file formats
// - e2sSample.all : 4096-byte header (magic + u32 offset table) followed by RIFF/WAVE files
//                    each carrying a "korg" chunk with an "esli" sub-chunk (1172 bytes of metadata)
// - .e2sallpat    : KORG header (0x100) + GLST global block + 250 pattern blocks of 0x4000 bytes
//                    starting at 0x10000. Each block = 0x100 bytes 0xFF padding + PTST pattern data.
// - .e2spat       : KORG header (0x100) + one 16384-byte PTST pattern

export const CATEGORIES = [
  'Analog', 'Audio In', 'Kick', 'Snare', 'Clap', 'HiHat', 'Cymbal', 'Hits',
  'Shots', 'Voice', 'SE', 'FX', 'Tom', 'Perc.', 'Phrase', 'Loop', 'PCM', 'User',
] as const;

export const ANALOG_OSCS = [
  'SAW', 'PULSE', 'TRIANGLE', 'SINE', 'UNI-SAW', 'UNI-SQU', 'UNI-TRI', 'UNI-SINE',
  'SYNC-SAW', 'SYNC-SQU', 'SYNC-TRI', 'SYNC-SINE', 'HPF NOISE', 'LPF NOISE',
  'LOFI NOISE', 'REZ NOISE', 'Audio In Mn', 'Audio In St',
] as const;

export const IFX_TYPES = [
  'Punch', 'Overdrive', 'Distortion', 'Decimator', 'Bit Crusher', 'Ring Modulator',
  'Sustainer', 'Limiter', 'Low EQ', 'Mid EQ', 'High EQ', 'Radio EQ', 'Exciter',
  'Low Pass Filter', 'High Pass Filter', 'Band Plus Filter', 'Talk Filter',
  'Delay 1/4', 'Delay 3/16', 'Delay 1/8', 'Delay 1/16', 'Roller 1/32',
  'One Delay', 'Short Delay', 'Ring Delay 1', 'Ring Delay 2', 'Chorus',
  'Flanger LFO', 'Flanger +', 'Flanger -', 'Phaser LFO 1', 'Phaser LFO 2',
  'Phaser Manual', 'Tremolo', 'Off Beater', 'Pumper', 'Repeater', 'Slicer',
] as const;

export const MFX_TYPES = [
  'Mod Delay', 'Tape Delay', 'High Pass Delay', 'Hall Reverb', 'Room Reverb',
  'Wet Reverb', 'Looper', 'Pitch Looper', 'Step Shifter', 'Slicer', 'Jag Filter',
  'Grain Shifter', 'Vinyl Break', 'Seq Reverse', 'Seq Doubler', 'Odd Stepper',
  'Even Stepper', 'Low Pass Filter', 'High Pass Filter', 'Band Plus Filter',
  'Touch Wah', 'Tube EQ', 'Decimator', 'Distortion', 'Compressor', 'Limiter',
  'Chorus', 'XY Flanger', 'LFO Flanger', 'XY Phaser', 'LFO Phaser', 'Auto Pan',
] as const;

export const GROOVE_TYPES = [
  'Conga 1', 'Conga 2', 'Conga 3', 'Bongo 1', 'Bongo 2', 'Bongo 3',
  'Cabasa 1', 'Cabasa 2', 'Claves 1', 'Claves 2', 'Cowbell 1', 'Agogo 1',
  'Agogo 2', 'Tambourine', 'Off Beat', 'On Beat', 'Push 5&13', 'Pull 5&13',
  'Oval Groove', 'Laidback', 'Rushbeat', 'The One', 'Synchopation',
  'Crescendo', 'Decrescendo',
] as const;

export interface ModType {
  name: string;
  src: string;
  dst: string;
  bpm: boolean;
}

const MOD_SRC: [string, string][] = [
  ['EG+', 'eg+'], ['EG+ BPM', 'eg+'], ['EG-', 'eg-'], ['EG- BPM', 'eg-'],
  ['LFOTri', 'tri'], ['LFOTriB', 'tri'], ['SawUpB', 'sawup'], ['SawDwnB', 'sawdn'],
  ['SquUpB', 'squp'], ['SquDwnB', 'squdn'], ['S&HBPM', 'sh'], ['Random', 'rnd'],
];
const MOD_DST = ['Filter', 'Pitch', 'OSC', 'Level', 'Pan', 'IFX'];
export const MOD_TYPES: ModType[] = [];
MOD_SRC.forEach(([n, src]) =>
  MOD_DST.forEach((d) =>
    MOD_TYPES.push({
      name: `${n} ${d}`,
      src,
      dst: d.toLowerCase(),
      bpm: n.includes('BPM') || n.endsWith('B'),
    })
  )
);

export const SCALES: [string, number[]][] = [
  ['Chromatic', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  ['Ionian', [0, 2, 4, 5, 7, 9, 11]],
  ['Dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['Phrygian', [0, 1, 3, 5, 7, 8, 10]],
  ['Lydian', [0, 2, 4, 6, 7, 9, 11]],
  ['Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ['Aeolian', [0, 2, 3, 5, 7, 8, 10]],
  ['Locrian', [0, 1, 3, 5, 6, 8, 10]],
  ['Harm minor', [0, 2, 3, 5, 7, 8, 11]],
  ['Melo minor', [0, 2, 3, 5, 7, 9, 11]],
  ['Major Blues', [0, 2, 3, 4, 7, 9]],
  ['minor Blues', [0, 3, 5, 6, 7, 10]],
  ['Diminished', [0, 2, 3, 5, 6, 8, 9, 11]],
  ['Com.Dim', [0, 1, 3, 4, 6, 7, 9, 10]],
  ['Major Penta', [0, 2, 4, 7, 9]],
  ['minor Penta', [0, 3, 5, 7, 10]],
  ['Raga 1', [0, 1, 4, 5, 7, 8, 11]],
  ['Raga 2', [0, 1, 4, 6, 7, 9, 11]],
  ['Raga 3', [0, 1, 3, 6, 7, 8, 11]],
  ['Arabic', [0, 2, 4, 5, 6, 8, 10]],
  ['Spanish', [0, 1, 3, 4, 5, 7, 8, 10]],
  ['Gypsy', [0, 2, 3, 6, 7, 8, 11]],
  ['Egyptian', [0, 2, 5, 7, 10]],
  ['Hawaiian', [0, 2, 3, 7, 9]],
  ['Pelog', [0, 1, 3, 7, 8]],
  ['Japanese', [0, 1, 5, 7, 8]],
  ['Ryuku', [0, 4, 5, 7, 11]],
  ['Chinese', [0, 4, 6, 7, 11]],
  ['Bass Line', [0, 7, 10]],
  ['Whole Tone', [0, 2, 4, 6, 8, 10]],
  ['minor 3rd', [0, 3, 6, 9]],
  ['Major 3rd', [0, 4, 8]],
  ['4th Interval', [0, 5, 10]],
  ['5th Interval', [0, 7]],
  ['Octave', [0]],
];

export const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const BEATS = ['16', '32', '8 Tri', '16 Tri'] as const;
export const VOICE_ASSIGN = ['Mono1', 'Mono2', 'Poly1', 'Poly2'] as const;
export const MOTION_DEST = [
  'Off', '(Reserved)', 'Osc Pitch', 'Osc Glide', 'Osc Edit', 'Filter Cutoff',
  'Filter Resonance', 'Filter EG Int', 'Mod Depth', 'Mod Speed', 'Amp Level',
  'Amp Pan', 'EG Attack', 'EG Decay/Release', 'IFX Edit', 'Master FX X',
  'Master FX Y', 'IFX On/Off', 'MFX Send', 'MFX Pad On/Off',
] as const;

export type FilterKind = 'off' | 'lpf' | 'hpf' | 'bpf';

export function filterKind(v: number): FilterKind {
  if (!v) return 'off';
  if (v <= 6) return 'lpf';
  if (v <= 11) return 'hpf';
  return 'bpf';
}

export const FILTER_CODE: Record<FilterKind, number> = { off: 0, lpf: 1, hpf: 7, bpf: 12 };

export function noteName(n: number): string {
  return KEYS[n % 12] + (Math.floor(n / 12) - 1);
}

const td = new TextDecoder('ascii');
function cstr(u8: Uint8Array, off: number, len: number): string {
  let e = off;
  while (e < off + len && u8[e] !== 0) e++;
  return td.decode(u8.subarray(off, e)).replace(/[^\x20-\x7e]/g, '');
}

export interface SampleFmt {
  format: number;
  channels: number;
  rate: number;
  blockAlign: number;
  bits: number;
}

export interface SamplePCMData {
  channels: Float32Array[];
  frames: number;
  rate: number;
}

export interface SampleEntry {
  index: number;
  name: string;
  category: number;
  importNum: number;
  playPeriod: number;
  volume: number;
  start: number;
  loopStart: number;
  end: number;
  oneShot: boolean;
  stereo: boolean;
  plus12: boolean;
  rate: number;
  tune: number;
  hasSlices: boolean;
  slot: number;
  riffOff: number;
  riffLen: number;
  fmt: SampleFmt;
  data: { off: number; size: number };
  buf: ArrayBuffer;
  _pcm: SamplePCMData | null;
}

export interface SampleLibrary {
  magic: string;
  samples: SampleEntry[];
  byIndex: Map<number, SampleEntry>;
  size: number;
  isStarter?: boolean;
}

export interface PatternFile {
  header: Uint8Array;
  global: Uint8Array;
  device: string;
  patterns: Pattern[];
  raw: Uint8Array;
}

// ---------------------------------------------------------------- Sample library
export function parseSampleAll(buf: ArrayBuffer): SampleLibrary {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  const magic = cstr(u8, 0, 16);
  if (!magic.startsWith('e2s sample all')) {
    throw new Error('Not an e2sSample.all file (bad header)');
  }
  const samples: SampleEntry[] = [];
  for (let i = 0; i < 1020; i++) {
    const off = dv.getUint32(0x10 + i * 4, true);
    if (!off || off + 12 > buf.byteLength) continue;
    try {
      samples.push(parseRiff(buf, off, i));
    } catch (e) {
      console.warn('sample parse error at', off, e);
    }
  }
  samples.sort((a, b) => a.index - b.index);
  const byIndex = new Map(samples.map((s) => [s.index, s]));
  return { magic, samples, byIndex, size: buf.byteLength };
}

function parseRiff(buf: ArrayBuffer, off: number, slot: number): SampleEntry {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  if (cstr(u8, off, 4) !== 'RIFF') throw new Error('no RIFF');
  const riffSize = dv.getUint32(off + 4, true);
  let p = off + 12;
  const end = Math.min(buf.byteLength, off + 8 + riffSize);
  let fmt: SampleFmt | undefined;
  let data: { off: number; size: number } | undefined;
  let esli: number | undefined;
  while (p < end - 8) {
    const id = td.decode(u8.subarray(p, p + 4));
    const sz = dv.getUint32(p + 4, true);
    if (id === 'fmt ') {
      fmt = {
        format: dv.getUint16(p + 8, true),
        channels: dv.getUint16(p + 10, true),
        rate: dv.getUint32(p + 12, true),
        blockAlign: dv.getUint16(p + 20, true),
        bits: dv.getUint16(p + 22, true),
      };
    } else if (id === 'data') {
      data = { off: p + 8, size: Math.min(sz, Math.max(0, end - (p + 8))) };
    } else if (id === 'korg') {
      if (p + 16 <= end && td.decode(u8.subarray(p + 8, p + 12)) === 'esli') {
        esli = p + 16;
      }
    }
    p += 8 + sz + (sz & 1);
  }
  if (!fmt || !data || esli == null || esli + 0x50 > end) {
    throw new Error('incomplete electribe RIFF sample chunks');
  }
  const e = esli;
  let hasSlices = false;
  const sliceEnd = Math.min(end, e + 1172);
  for (let k = e + 0x50; k < sliceEnd; k++) {
    if (u8[k]) {
      hasSlices = true;
      break;
    }
  }
  return {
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
    hasSlices,
    slot,
    riffOff: off,
    riffLen: Math.min(riffSize + 8, buf.byteLength - off),
    fmt,
    data,
    buf,
    _pcm: null,
  };
}

export function samplePCM(s: SampleEntry): SamplePCMData {
  if (s._pcm) return s._pcm;
  const dv = new DataView(s.buf, s.data.off, s.data.size);
  const ch = s.fmt.channels;
  const bps = s.fmt.bits / 8;
  const frames = Math.floor(s.data.size / (ch * bps));
  const out = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const o = (i * ch + c) * bps;
      out[c][i] =
        bps === 2
          ? dv.getInt16(o, true) / 32768
          : bps === 3
            ? (((dv.getUint8(o + 2) << 24) | (dv.getUint8(o + 1) << 16) | (dv.getUint8(o) << 8)) >> 8) / 8388608
            : (dv.getUint8(o) - 128) / 128;
    }
  }
  s._pcm = { channels: out, frames, rate: s.fmt.rate };
  return s._pcm;
}

export function sampleWavBlob(s: SampleEntry): Blob {
  return new Blob([cleanSampleRiffBytes(s)], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- Patterns
export const PAT_SIZE = 16384;
const ALLPAT_PAT_OFF = 0x10100;
const ALLPAT_TOTAL_SIZE = ALLPAT_PAT_OFF + 250 * PAT_SIZE; // 4,161,792 bytes
const PART_OFF = 2048;
const PART_LEN = 816;
const STEP_OFF = 48;
const STEP_LEN = 12;

export const GLST_DEFAULT_BYTES: [number, number][] = [
  [0x04, 0x00], [0x05, 0x01],
  [0x12, 0x01], [0x18, 0x64], [0x1b, 0x01], [0x1c, 0x01], [0x1e, 0x20],
  [0x24, 0x01], [0x26, 0x01], [0x2a, 0x02], [0x2b, 0x02],
  [0x78, 0x34], [0x79, 0x37], [0x7a, 0x38], [0x7b, 0x3c], [0x7c, 0x3f], [0x7d, 0x40], [0x7e, 0x03],
  [0x80, 0x5d], [0x81, 0x5f], [0x82, 0x61], [0x83, 0x67], [0x84, 0x13], [0x85, 0x16], [0x86, 0x65], [0x87, 0x6a],
  [0x88, 0x45], [0x89, 0x47], [0x8a, 0x4a], [0x8b, 0x4d], [0x8c, 0x48], [0x8d, 0x0a], [0x8e, 0x08], [0x8f, 0x0b],
  [0x90, 0x51], [0x91, 0x54], [0x92, 0x59], [0x93, 0x5b], [0x94, 0x72], [0x95, 0x1b], [0x96, 0x74], [0x97, 0x6f],
  [0x98, 0x76], [0x99, 0x79], [0x9a, 0x7a], [0x9b, 0x80], [0x9c, 0x7c], [0x9d, 0x1f], [0x9e, 0x23], [0x9f, 0x21],
  [0xa0, 0x2f], [0xa1, 0x91], [0xa2, 0x7d], [0xa3, 0x20], [0xa4, 0x90], [0xa5, 0x30], [0xa6, 0x6b], [0xa7, 0x94],
  [0xa8, 0x85], [0xa9, 0x2e], [0xaa, 0x8d], [0xab, 0x87], [0xac, 0x8f], [0xad, 0x2d], [0xae, 0x2b], [0xaf, 0x8a],
  [0xb0, 0x2a], [0xb1, 0x84], [0xb2, 0x83], [0xb3, 0x81], [0xb4, 0x27], [0xb5, 0x7f], [0xb6, 0x93], [0xb7, 0x95],
];

function writeAscii(u8: Uint8Array, off: number, str: string) {
  for (let i = 0; i < str.length; i++) u8[off + i] = str.charCodeAt(i);
}

export function ensureSamplerHeader(buf: Uint8Array) {
  buf.fill(0, 0, 0x24);
  writeAscii(buf, 0x00, 'KORG');
  writeAscii(buf, 0x10, 'e2sampler');
  buf[0x20] = 0x01;
  buf.fill(0xff, 0x24, 0x100);
}

function ensureGlobalBlock(buf: Uint8Array, srcGlobal?: Uint8Array) {
  const hasValid =
    srcGlobal &&
    srcGlobal.length >= 0x100 &&
    cstr(srcGlobal, 0, 4) === 'GLST' &&
    cstr(srcGlobal, 0xfc, 4) === 'GLED';
  if (hasValid) {
    buf.set(srcGlobal.subarray(0, 0x100), 0x100);
  } else {
    buf.fill(0, 0x100, 0x200);
    writeAscii(buf, 0x100, 'GLST');
    for (const [off, val] of GLST_DEFAULT_BYTES) buf[0x100 + off] = val;
    writeAscii(buf, 0x1fc, 'GLED');
  }
  buf.fill(0xff, 0x200, ALLPAT_PAT_OFF);
}

function ensurePatternMarkers(data: Uint8Array) {
  data[0] = 0x50; data[1] = 0x54; data[2] = 0x53; data[3] = 0x54; // PTST
  data[0x3bfc] = 0x50; data[0x3bfd] = 0x54; data[0x3bfe] = 0x45; data[0x3bff] = 0x44; // PTED
  // Bytes 0x3c00..0x3fff after PTED are always zeroed in hardware dumps
  data.fill(0, 0x3c00, PAT_SIZE);
}

export function parseAllPattern(buf: ArrayBuffer): PatternFile {
  const u8 = new Uint8Array(buf);
  const magic = cstr(u8, 0, 4);
  const device = cstr(u8, 0x10, 16);
  if (magic !== 'KORG') throw new Error('Not a KORG pattern file');
  const header = u8.slice(0, 0x100);
  const global = u8.slice(0x100, 0x200);
  const patterns: Pattern[] = [];
  for (let i = 0; i < 250; i++) {
    const base = ALLPAT_PAT_OFF + i * PAT_SIZE;
    const data = new Uint8Array(PAT_SIZE);
    if (base < u8.length) {
      data.set(u8.subarray(base, Math.min(base + PAT_SIZE, u8.length)));
    }
    ensurePatternMarkers(data);
    patterns.push(new Pattern(data));
  }
  return { header, global, device, patterns, raw: u8.slice(0) };
}

export function parseSinglePattern(buf: ArrayBuffer): Pattern {
  const u8 = new Uint8Array(buf);
  const off = cstr(u8, 0, 4) === 'KORG' ? 0x100 : 0;
  if (cstr(u8, off, 4) !== 'PTST') throw new Error('No PTST pattern block found');
  const data = new Uint8Array(PAT_SIZE);
  data.set(u8.subarray(off, Math.min(off + PAT_SIZE, u8.length)));
  ensurePatternMarkers(data);
  return new Pattern(data);
}

export function buildAllPattern(file: PatternFile): Blob {
  const out = new Uint8Array(ALLPAT_TOTAL_SIZE);
  ensureSamplerHeader(out);
  ensureGlobalBlock(out, file.global?.length >= 0x100 ? file.global : file.raw.subarray(0x100, 0x200));
  for (let i = 0; i < 250; i++) {
    const src = file.patterns[i]?.data;
    const block = src ? src.slice(0, PAT_SIZE) : new Uint8Array(PAT_SIZE);
    ensurePatternMarkers(block);
    out.set(block, ALLPAT_PAT_OFF + i * PAT_SIZE);
  }
  return new Blob([out], { type: 'application/octet-stream' });
}

export function buildSinglePattern(_file: PatternFile, pat: Pattern): Blob {
  const out = new Uint8Array(0x100 + PAT_SIZE);
  ensureSamplerHeader(out);
  const block = pat.data.slice(0, PAT_SIZE);
  ensurePatternMarkers(block);
  out.set(block, 0x100);
  return new Blob([out], { type: 'application/octet-stream' });
}

export class Pattern {
  data: Uint8Array;
  dv: DataView;

  constructor(data: Uint8Array) {
    this.data = data;
    this.dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  get name() { return cstr(this.data, 16, 16); }
  set name(v: string) {
    const s = v.replace(/[^\x20-\x7e]/g, '').slice(0, 16);
    for (let i = 0; i < 18; i++) this.data[16 + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0;
  }
  get tempo() { return this.dv.getUint16(34, true) / 10; }
  set tempo(v: number) { this.dv.setUint16(34, Math.round(Math.max(20, Math.min(300, v)) * 10), true); }
  get swing() { return this.dv.getInt8(36); }
  set swing(v: number) { this.dv.setInt8(36, Math.max(-48, Math.min(48, v | 0))); }
  get length() { return (this.data[37] & 3) + 1; }
  set length(v: number) { this.data[37] = Math.max(1, Math.min(4, v)) - 1; }
  get beat() { return this.data[38] & 3; }
  set beat(v: number) { this.data[38] = v & 3; }
  get key() { return this.data[39] % 12; }
  set key(v: number) { this.data[39] = v; }
  get scale() { return Math.min(this.data[40], SCALES.length - 1); }
  set scale(v: number) { this.data[40] = v; }
  get chordset() { return this.data[41]; }
  get level() { return 127 - this.data[42]; }
  set level(v: number) { this.data[42] = 127 - v; }
  get mfxType() { return this.data[61] % 32; }
  set mfxType(v: number) { this.data[61] = v; }
  get mfxX() { return this.data[62]; }
  set mfxX(v: number) { this.data[62] = v; }
  get mfxY() { return this.data[63]; }
  set mfxY(v: number) { this.data[63] = v; }
  get mfxHold() { return this.data[65] > 0; }
  set mfxHold(v: boolean) { this.data[65] = v ? 1 : 0; }
  get alt1314() { return !!this.data[68]; }
  set alt1314(v: boolean) { this.data[68] = v ? 1 : 0; }
  get alt1516() { return !!this.data[69]; }
  set alt1516(v: boolean) { this.data[69] = v ? 1 : 0; }
  part(i: number) { return new Part(this, PART_OFF + i * PART_LEN); }
  get parts() { return Array.from({ length: 16 }, (_, i) => this.part(i)); }
  motion(slot: number) {
    const o = 256;
    const partSlot = this.data[o + slot];
    const dest = this.data[o + 24 + slot];
    return {
      part: partSlot,
      dest,
      values: this.data.subarray(o + 48 + slot * 64, o + 48 + slot * 64 + 64),
    };
  }
  get isEmpty() {
    for (let i = 0; i < 16; i++) {
      const p = this.part(i);
      for (let s = 0; s < 64; s++) if (p.step(s).trig) return false;
    }
    return true;
  }
  noteCount() {
    let n = 0;
    for (let i = 0; i < 16; i++) {
      const p = this.part(i);
      for (let s = 0; s < 64; s++) if (p.step(s).trig) n++;
    }
    return n;
  }
}

const S8 = (v: number) => (v > 127 ? v - 256 : v);

export class Part {
  p: Pattern;
  o: number;
  d: Uint8Array;
  dv: DataView;

  constructor(pat: Pattern, off: number) {
    this.p = pat;
    this.o = off;
    this.d = pat.data;
    this.dv = pat.dv;
  }
  b(i: number) { return this.d[this.o + i]; }
  sb(i: number) { return S8(this.d[this.o + i]); }
  set(i: number, v: number) { this.d[this.o + i] = v & 0xff; }
  get lastStep() { return this.b(0) || 16; }
  set lastStep(v: number) { this.set(0, v >= 16 ? 0 : v); }
  get mute() { return !!this.b(1); }
  set mute(v: boolean) { this.set(1, v ? 1 : 0); }
  get voiceAssign() { return this.b(2) & 3; }
  set voiceAssign(v: number) { this.set(2, v); }
  get motionMode() { return this.b(3); }
  get osc() { return this.dv.getUint16(this.o + 8, true); }
  set osc(v: number) { this.dv.setUint16(this.o + 8, Math.max(0, Math.min(998, v | 0)), true); }
  get oscEdit() { return this.b(11); }
  set oscEdit(v: number) { this.set(11, v); }
  get filterType() { return this.b(12); }
  set filterType(v: number) { this.set(12, v); }
  get cutoff() { return this.b(13); }
  set cutoff(v: number) { this.set(13, v); }
  get resonance() { return this.b(14); }
  set resonance(v: number) { this.set(14, v); }
  get egInt() { return this.sb(15); }
  set egInt(v: number) { this.set(15, v); }
  get modType() { return Math.min(this.b(16), 71); }
  set modType(v: number) { this.set(16, v); }
  get modSpeed() { return this.b(17); }
  set modSpeed(v: number) { this.set(17, v); }
  get modDepth() { return this.b(18); }
  set modDepth(v: number) { this.set(18, v); }
  get attack() { return this.b(20); }
  set attack(v: number) { this.set(20, v); }
  get decay() { return this.b(21); }
  set decay(v: number) { this.set(21, v); }
  get level() { return this.b(24); }
  set level(v: number) { this.set(24, v); }
  get pan() { return this.sb(25); }
  set pan(v: number) { this.set(25, v); }
  get egOn() { return !!this.b(26); }
  set egOn(v: boolean) { this.set(26, v ? 1 : 0); }
  get mfxSend() { return !!this.b(27); }
  set mfxSend(v: boolean) { this.set(27, v ? 1 : 0); }
  get grooveType() { return this.b(28); }
  get grooveDepth() { return this.b(29); }
  get ifxOn() { return !!this.b(32); }
  set ifxOn(v: boolean) { this.set(32, v ? 1 : 0); }
  get ifxType() { return Math.min(this.b(33), 37); }
  set ifxType(v: number) { this.set(33, v); }
  get ifxEdit() { return this.b(34); }
  set ifxEdit(v: number) { this.set(34, v); }
  get pitch() { return this.sb(36); }
  set pitch(v: number) { this.set(36, v); }
  get glide() { return this.b(37); }
  set glide(v: number) { this.set(37, v); }
  step(i: number) { return new Step(this.d, this.o + STEP_OFF + i * STEP_LEN); }
}

export class Step {
  d: Uint8Array;
  o: number;

  constructor(d: Uint8Array, o: number) {
    this.d = d;
    this.o = o;
  }
  get on() { return !!this.d[this.o]; }
  set on(v: boolean) { this.d[this.o] = v ? 1 : 0; }
  get gate() { return this.d[this.o + 1]; }
  set gate(v: number) { this.d[this.o + 1] = v; }
  get tie() {
    const g = this.d[this.o + 1];
    return g === 127 || g === 255;
  }
  get velocity() { return this.d[this.o + 2] || 96; }
  set velocity(v: number) { this.d[this.o + 2] = Math.max(1, Math.min(127, v)); }
  get trig() { return !!this.d[this.o + 3] && !!this.d[this.o]; }
  set trig(v: boolean) { this.d[this.o + 3] = v ? 1 : 0; }
  get notes() {
    const n: number[] = [];
    for (let k = 0; k < 4; k++) {
      const v = this.d[this.o + 4 + k];
      if (v) n.push(v - 1);
    }
    return n;
  }
  setNote(slot: number, note: number | null) {
    this.d[this.o + 4 + slot] = note == null ? 0 : Math.max(0, Math.min(127, note | 0)) + 1;
  }
  clear() {
    for (let k = 0; k < 8; k++) this.d[this.o + k] = 0;
    this.d[this.o + 1] = 72;
    this.d[this.o + 2] = 96;
  }
}

export function oscName(osc: number, lib: SampleLibrary | null): string {
  if (osc < 18) return ANALOG_OSCS[osc];
  const s = lib && lib.byIndex.get(osc);
  return s ? s.name : `Empty ${osc + 1}`;
}

export interface MakeSampleRiffOptions {
  index: number;
  name: string;
  category: number;
  pcm: Int16Array;
  channels: number;
  rate: number;
  oneShot?: boolean;
  start?: number | null;
  loopStart?: number | null;
  end?: number | null;
  volume?: number;
  plus12?: boolean;
  tune?: number;
}

export function makeSampleRiff({
  index,
  name,
  category,
  pcm,
  channels,
  rate,
  oneShot = true,
  start = null,
  loopStart = null,
  end: endFrame = null,
  volume = 65535,
  plus12 = false,
  tune = 0,
}: MakeSampleRiffOptions): Uint8Array<ArrayBuffer> {
  const ch = Math.max(1, Math.min(2, channels | 0));
  const safeRate = Math.max(8000, Math.min(192000, rate | 0));
  const idx = Math.max(0, Math.min(998, index | 0));
  const blockAlign = 2 * ch;
  const usableSamples = pcm.length >= ch ? pcm.length - (pcm.length % ch) : ch * 2;
  const safePcm = pcm.length >= ch ? pcm.subarray(0, usableSamples) : new Int16Array(ch * 2);
  const dataSize = safePcm.length * 2;
  const pad = dataSize & 1;
  const riffSize = 4 + (8 + 16) + (8 + dataSize + pad) + (8 + 1180);
  const out = new Uint8Array(8 + riffSize);
  const dv = new DataView(out.buffer);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  w(0, 'RIFF'); dv.setUint32(4, riffSize, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, ch, true); dv.setUint32(24, safeRate, true);
  dv.setUint32(28, safeRate * blockAlign, true); dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, dataSize, true);
  new Uint8Array(out.buffer, 44, dataSize).set(new Uint8Array(safePcm.buffer, safePcm.byteOffset, dataSize));
  const k = 44 + dataSize + pad;
  w(k, 'korg'); dv.setUint32(k + 4, 1180, true);
  w(k + 8, 'esli'); dv.setUint32(k + 12, 1172, true);
  const e = k + 16;
  const maxEnd = Math.max(0, dataSize - blockAlign);
  const startOff = start != null ? Math.min(maxEnd, Math.max(0, Math.round(start) * blockAlign)) : 0;
  const endOff = endFrame != null ? Math.min(maxEnd, Math.max(startOff, Math.round(endFrame) * blockAlign)) : maxEnd;
  dv.setUint16(e, idx, true);
  const nm = String(name).replace(/[^\x20-\x7e]/g, '').trim().slice(0, 16) || `Sample ${idx + 1}`;
  w(e + 2, nm);
  dv.setUint16(e + 0x12, Math.max(0, Math.min(17, category | 0)), true);
  dv.setUint16(e + 0x14, idx >= 500 ? 550 + idx - 500 : 50 + idx, true);
  out.set([0, 0, 0, 0x7f, 0, 1, 0, 0, 0, 0, 0, 0], e + 0x16);
  dv.setUint16(e + 0x22, Math.round(63132 - Math.log2(safeRate) * 3072), true);
  dv.setUint16(e + 0x24, Math.max(0, Math.min(65535, Math.round(volume))), true);
  dv.setUint32(e + 0x28, startOff, true);
  const loopOff =
    loopStart != null
      ? Math.min(endOff, Math.max(startOff, Math.round(loopStart) * blockAlign))
      : oneShot
        ? endOff
        : startOff;
  dv.setUint32(e + 0x2c, loopOff, true);
  dv.setUint32(e + 0x30, endOff, true);
  out[e + 0x34] = oneShot ? 1 : 0;
  dv.setUint32(e + 0x3c, dataSize, true);
  out[e + 0x40] = 1;
  out[e + 0x41] = ch === 2 ? 1 : 0;
  out[e + 0x42] = plus12 ? 1 : 0;
  out.set([0x01, 0xb0, 0x04, 0x00, 0x00], e + 0x43);
  dv.setUint32(e + 0x48, safeRate, true);
  dv.setInt8(e + 0x4d, Math.max(-64, Math.min(63, tune | 0)));
  dv.setUint16(e + 0x4e, idx, true);
  return out;
}

function findEsliOffset(s: SampleEntry): number | null {
  const u8 = new Uint8Array(s.buf);
  const dv = new DataView(s.buf);
  const end = Math.min(s.buf.byteLength, s.riffOff + s.riffLen);
  let p = s.riffOff + 12;
  while (p < end - 8) {
    const id = td.decode(u8.subarray(p, p + 4));
    const sz = dv.getUint32(p + 4, true);
    if (id === 'korg' && p + 16 + 1172 <= end && td.decode(u8.subarray(p + 8, p + 12)) === 'esli') {
      return p + 16;
    }
    p += 8 + sz + (sz & 1);
  }
  return null;
}

export function cleanSampleRiffBytes(s: SampleEntry, slotOverride?: number): Uint8Array<ArrayBuffer> {
  const idx = Math.max(0, Math.min(998, (slotOverride ?? s.index) | 0));
  const esliOff = findEsliOffset(s);
  if (s.fmt.format !== 1 || s.fmt.bits !== 16 || s.data.size < s.fmt.blockAlign || esliOff == null) {
    const p = samplePCM(s);
    const ch = Math.max(1, Math.min(2, p.channels.length));
    const pcm = new Int16Array(p.frames * ch);
    for (let i = 0; i < p.frames; i++) {
      for (let c = 0; c < ch; c++) {
        const v = Math.max(-1, Math.min(1, p.channels[c][i] || 0));
        pcm[i * ch + c] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      }
    }
    const blockAlign = Math.max(1, s.fmt.blockAlign || ch * 2);
    return makeSampleRiff({
      index: idx,
      name: s.name,
      category: s.category,
      pcm,
      channels: ch,
      rate: p.rate || 44100,
      oneShot: s.oneShot,
      loopStart: s.oneShot ? null : Math.floor(s.loopStart / blockAlign),
      volume: s.volume,
      plus12: s.plus12,
      tune: s.tune,
    });
  }

  const ch = Math.max(1, Math.min(2, s.fmt.channels));
  const blockAlign = 2 * ch;
  const frames = Math.floor(s.data.size / blockAlign);
  const dataSize = Math.max(blockAlign, frames * blockAlign);
  const pad = dataSize & 1;
  const riffSize = 4 + (8 + 16) + (8 + dataSize + pad) + (8 + 1180);
  const out = new Uint8Array(8 + riffSize);
  const dv = new DataView(out.buffer);
  writeAscii(out, 0, 'RIFF'); dv.setUint32(4, riffSize, true); writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, ch, true); dv.setUint32(24, s.fmt.rate, true);
  dv.setUint32(28, s.fmt.rate * blockAlign, true); dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, 16, true);
  writeAscii(out, 36, 'data'); dv.setUint32(40, dataSize, true);
  out.set(new Uint8Array(s.buf, s.data.off, Math.min(dataSize, s.data.size)), 44);
  const k = 44 + dataSize + pad;
  writeAscii(out, k, 'korg'); dv.setUint32(k + 4, 1180, true);
  writeAscii(out, k + 8, 'esli'); dv.setUint32(k + 12, 1172, true);
  const e = k + 16;
  out.set(new Uint8Array(s.buf, esliOff, 1172), e);
  const end = Math.max(0, dataSize - blockAlign);
  dv.setUint16(e, idx, true);
  dv.setUint16(e + 0x14, idx >= 500 ? 550 + idx - 500 : 50 + idx, true);
  dv.setUint16(e + 0x22, Math.round(63132 - Math.log2(Math.max(1, s.fmt.rate)) * 3072), true);
  dv.setUint32(e + 0x28, Math.min(s.start, end), true);
  dv.setUint32(e + 0x2c, Math.min(Math.max(s.start, s.loopStart), end), true);
  dv.setUint32(e + 0x30, Math.min(s.end, end), true);
  dv.setUint32(e + 0x3c, dataSize, true);
  out[e + 0x40] = 1;
  out[e + 0x41] = ch === 2 ? 1 : 0;
  dv.setUint32(e + 0x48, s.fmt.rate, true);
  dv.setUint16(e + 0x4e, idx, true);
  return out;
}

export function patchSampleEsli(
  s: SampleEntry,
  patch: {
    index?: number;
    name?: string;
    category?: number;
    startFrame?: number;
    loopStartFrame?: number;
    endFrame?: number;
    oneShot?: boolean;
    volume?: number;
    plus12?: boolean;
    tune?: number;
  }
): Uint8Array<ArrayBuffer> {
  const idx = Math.max(0, Math.min(998, (patch.index ?? s.index) | 0));
  const out = cleanSampleRiffBytes(s, idx);
  const dv = new DataView(out.buffer);
  const dataSize = dv.getUint32(40, true);
  const blockAlign = Math.max(2, dv.getUint16(32, true));
  const maxEnd = Math.max(0, dataSize - blockAlign);
  const pad = dataSize & 1;
  const e = 44 + dataSize + pad + 16;
  const nm =
    String(patch.name ?? s.name)
      .replace(/[^\x20-\x7e]/g, '')
      .trim()
      .slice(0, 16) || `Sample ${idx + 1}`;
  for (let i = 0; i < 16; i++) out[e + 2 + i] = i < nm.length ? nm.charCodeAt(i) : 0;
  dv.setUint16(e + 0x12, Math.max(0, Math.min(17, (patch.category ?? s.category) | 0)), true);
  const oneShot = patch.oneShot ?? s.oneShot;
  const startOff =
    patch.startFrame != null
      ? Math.min(maxEnd, Math.max(0, Math.round(patch.startFrame) * blockAlign))
      : Math.min(maxEnd, s.start - (s.start % blockAlign));
  const endOff =
    patch.endFrame != null
      ? Math.min(maxEnd, Math.max(startOff, Math.round(patch.endFrame) * blockAlign))
      : Math.min(maxEnd, Math.max(startOff, s.end - (s.end % blockAlign)));
  const loopOff =
    patch.loopStartFrame != null
      ? Math.min(endOff, Math.max(startOff, Math.round(patch.loopStartFrame) * blockAlign))
      : Math.min(endOff, Math.max(startOff, s.loopStart - (s.loopStart % blockAlign)));
  dv.setUint16(e + 0x24, Math.max(0, Math.min(65535, Math.round(patch.volume ?? s.volume))), true);
  dv.setUint32(e + 0x28, startOff, true);
  dv.setUint32(e + 0x2c, loopOff, true);
  dv.setUint32(e + 0x30, endOff, true);
  out[e + 0x34] = oneShot ? 1 : 0;
  out[e + 0x42] = (patch.plus12 ?? s.plus12) ? 1 : 0;
  dv.setInt8(e + 0x4d, Math.max(-64, Math.min(63, (patch.tune ?? s.tune) | 0)));
  dv.setUint16(e + 0x4e, idx, true);
  return out;
}

export function buildSampleAllBuffer(entries: { index: number; bytes: Uint8Array }[]): ArrayBuffer {
  const deduped = new Map<number, { index: number; bytes: Uint8Array }>();
  for (const s of entries) {
    if (s.index >= 0 && s.index <= 998) deduped.set(s.index, s);
  }
  const sorted = [...deduped.values()].sort((a, b) => a.index - b.index);
  const total = 0x1000 + sorted.reduce((a, s) => a + s.bytes.length + (s.bytes.length & 1), 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  const magic = 'e2s sample all';
  for (let i = 0; i < magic.length; i++) out[i] = magic.charCodeAt(i);
  out[14] = 0x1a;
  out[15] = 0;
  let p = 0x1000;
  for (const s of sorted) {
    dv.setUint32(0x10 + s.index * 4, p, true);
    out.set(s.bytes, p);
    p += s.bytes.length + (s.bytes.length & 1);
  }
  return out.buffer;
}

export function buildSampleAll(entries: { index: number; bytes: Uint8Array }[]): Blob {
  return new Blob([buildSampleAllBuffer(entries)], { type: 'application/octet-stream' });
}

export function upsertSampleInLibrary(
  lib: SampleLibrary | null,
  index: number,
  riffBytes: Uint8Array
): SampleLibrary {
  const idx = Math.max(0, Math.min(998, index | 0));
  const entries: { index: number; bytes: Uint8Array }[] = [];
  if (lib) {
    for (const s of lib.samples) {
      if (s.index !== idx) entries.push({ index: s.index, bytes: sampleRiffBytes(s) });
    }
  }
  entries.push({ index: idx, bytes: riffBytes });
  const next = parseSampleAll(buildSampleAllBuffer(entries));
  if (lib?.isStarter) next.isStarter = true;
  return next;
}

export function deleteSampleFromLibrary(lib: SampleLibrary, index: number): SampleLibrary {
  const entries: { index: number; bytes: Uint8Array }[] = [];
  for (const s of lib.samples) {
    if (s.index !== index) entries.push({ index: s.index, bytes: sampleRiffBytes(s) });
  }
  const next = parseSampleAll(buildSampleAllBuffer(entries));
  if (lib.isStarter) next.isStarter = true;
  return next;
}

export function findNextFreeUserSlot(lib: SampleLibrary | null, from = 500): number | null {
  for (let i = Math.max(500, from); i <= 998; i++) {
    if (!lib || !lib.byIndex.has(i)) return i;
  }
  return null;
}

export function sampleRiffBytes(s: SampleEntry): Uint8Array {
  return new Uint8Array(s.buf.slice(s.riffOff, Math.min(s.buf.byteLength, s.riffOff + s.riffLen)));
}
