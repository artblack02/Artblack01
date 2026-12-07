// Tolerant WAV reader used when the browser decoder rejects a file.
// Handles 8/16/24/32-bit PCM, 32/64-bit float, WAVE_FORMAT_EXTENSIBLE, odd chunk
// padding, junk/bext/iXML/LIST chunks before or after the audio, wrong RIFF or
// data sizes and RF64 placeholders.

export interface LooseWav {
  rate: number;
  channels: Float32Array[];
  frames: number;
  bits: number;
  format: 'float' | 'pcm';
}

interface RawFmt {
  format: number;
  channels: number;
  rate: number;
  blockAlign: number;
  bits: number;
}

export function parseWavLoose(buf: ArrayBuffer): LooseWav {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  const n = u8.length;
  const tag = (p: number) => String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
  if (n < 12) throw new Error('file too short');
  const head = tag(0);
  if (head !== 'RIFF' && head !== 'RF64' && head !== 'RIFX') throw new Error('not a WAV file');
  const be = head === 'RIFX';
  const u16 = (p: number) => dv.getUint16(p, !be);
  const u32 = (p: number) => dv.getUint32(p, !be);

  function readFmt(o: number, size: number): RawFmt {
    const format = u16(o);
    const r: RawFmt = {
      format,
      channels: u16(o + 2),
      rate: u32(o + 4),
      blockAlign: u16(o + 12),
      bits: u16(o + 14),
    };
    if (format === 0xfffe && size >= 40 && o + 26 <= n) {
      r.format = u16(o + 24);
    }
    if (r.bits === 0 && r.blockAlign && r.channels) {
      r.bits = (r.blockAlign / r.channels) * 8;
    }
    return r;
  }

  function find(t: string): number {
    for (let q = 12; q + 8 <= n; q++) {
      if (u8[q] === t.charCodeAt(0) && tag(q) === t) return q;
    }
    return -1;
  }

  let fmt: RawFmt | null = null;
  let data: { off: number; size: number } | null = null;
  let p = 12;

  while (p + 8 <= n) {
    const id = tag(p);
    let size = u32(p + 4);
    if (!/^[\x20-\x7e]{4}$/.test(id)) break;
    if (id === 'fmt ' && p + 24 <= n) {
      fmt = readFmt(p + 8, size);
    } else if (id === 'data') {
      if (size === 0 || size === 0xffffffff || p + 8 + size > n) size = n - (p + 8);
      data = { off: p + 8, size };
      if (fmt) break;
    }
    p += 8 + size + (size & 1);
  }

  if (!fmt) {
    const q = find('fmt ');
    if (q >= 0 && q + 24 <= n) fmt = readFmt(q + 8, u32(q + 4));
  }
  if (!data) {
    const q = find('data');
    if (q >= 0) {
      let size = u32(q + 4);
      if (!size || q + 8 + size > n) size = n - (q + 8);
      data = { off: q + 8, size };
    }
  }
  if (!fmt || !data) throw new Error('missing fmt or data chunk');

  const { format, channels, rate, bits } = fmt;
  if (!channels || !rate || !bits) throw new Error('bad fmt chunk');
  const bps = Math.ceil(bits / 8);
  const block = fmt.blockAlign && fmt.blockAlign >= bps * channels ? fmt.blockAlign : bps * channels;
  const frames = Math.floor(data.size / block);
  if (frames < 2) throw new Error('no audio frames');

  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const isFloat = format === 3;
  if (!isFloat && format !== 1) throw new Error('unsupported WAV encoding ' + format);

  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const o = data.off + i * block + c * bps;
      let v: number;
      if (isFloat) v = bps === 8 ? dv.getFloat64(o, !be) : dv.getFloat32(o, !be);
      else if (bps === 1) v = (u8[o] - 128) / 128;
      else if (bps === 2) v = dv.getInt16(o, !be) / 32768;
      else if (bps === 3) {
        let x = be
          ? (u8[o] << 16) | (u8[o + 1] << 8) | u8[o + 2]
          : u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16);
        if (x & 0x800000) x -= 0x1000000;
        v = x / 8388608;
      } else {
        v = dv.getInt32(o, !be) / 2147483648;
      }
      out[c][i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
    }
  }
  return { rate, channels: out, frames, bits, format: isFloat ? 'float' : 'pcm' };
}

export function makePlainWav(pcm: Int16Array, channels: number, rate: number): Uint8Array {
  const dataSize = pcm.length * 2;
  const out = new Uint8Array(44 + dataSize + (dataSize & 1));
  const dv = new DataView(out.buffer);
  const w = (p: number, s: string) => {
    for (let i = 0; i < 4; i++) out[p + i] = s.charCodeAt(i);
  };
  w(0, 'RIFF'); dv.setUint32(4, out.length - 8, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, channels, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * channels * 2, true); dv.setUint16(32, channels * 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, dataSize, true);
  new Int16Array(out.buffer, 44, pcm.length).set(pcm);
  return out;
}
