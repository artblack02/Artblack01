// Sample Edit Mode: interactive waveform editor, S/L/E trim & loop markers,
// zero-crossing snap, ESLI metadata editing, destructive DSP operations with Undo,
// audio file import to user slots 501-999, and Hacktribe-ready e2sSample.all export.

import * as F from './formats';
import { Engine } from './engine';
import { guessCategory } from './populate';
import { parseWavLoose } from './wav';

export interface SampleEditContext {
  root: HTMLElement;
  engine: Engine;
  toast: (msg: string, ms?: number) => void;
  download: (blob: Blob, name: string) => void;
  getLib: () => F.SampleLibrary | null;
  getSelectedPart: () => number;
  onLibraryChanged: (lib: F.SampleLibrary, editedIndex?: number) => void;
  onAssignToPart: (sampleIndex: number) => void;
}

const TARGET_RATE = 44100;
const USER_FIRST_SLOT = 500;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pad3 = (n: number) => String(n).padStart(3, '0');
const pad2 = (n: number) => String(n).padStart(2, '0');

const asciiName = (s: string, fallback: string) =>
  s
    .replace(/\.[a-z0-9]+$/i, '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16) || fallback;

function el(tag: string, attrs: Record<string, any> = {}, ...kids: any[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : String(v));
  }
  kids.flat().forEach((c) => c != null && e.append(c));
  return e;
}

function sampleEntryToInt16(s: F.SampleEntry): { pcm: Int16Array; channels: number; frames: number; rate: number } {
  const ch = Math.max(1, Math.min(2, s.fmt.channels));
  const p = F.samplePCM(s);
  const frames = p.frames;
  const pcm = new Int16Array(frames * ch);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const v = clamp(p.channels[c]?.[i] ?? 0, -1, 1);
      pcm[i * ch + c] = clamp(Math.round(v * 32767), -32768, 32767);
    }
  }
  return { pcm, channels: ch, frames, rate: s.fmt.rate || TARGET_RATE };
}

function getSampleFrames(s: F.SampleEntry) {
  const fb = Math.max(2, s.fmt.blockAlign || s.fmt.channels * 2);
  const total = Math.max(1, Math.floor(s.data.size / fb));
  const start = clamp(Math.floor(s.start / fb), 0, total - 1);
  const end = clamp(Math.floor(s.end / fb), start, total - 1);
  const loopStart = clamp(Math.floor(s.loopStart / fb), start, end);
  return { fb, total, start, loopStart, end };
}

function findNearestZeroCrossing(s: F.SampleEntry, targetFrame: number, radius = 256): number {
  const p = F.samplePCM(s);
  const n = p.frames;
  if (n < 2) return clamp(targetFrame, 0, Math.max(0, n - 1));
  const ch0 = p.channels[0];
  const ch1 = p.channels[1] || ch0;
  const val = (i: number) => (ch0[i] + ch1[i]) * 0.5;
  const start = clamp(targetFrame, 0, n - 1);
  let best = start;
  let bestDist = Infinity;
  const lo = Math.max(1, start - radius);
  const hi = Math.min(n - 1, start + radius);
  for (let i = lo; i <= hi; i++) {
    const a = val(i - 1);
    const b = val(i);
    if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) {
      const d = Math.abs(i - start);
      if (d < bestDist) {
        bestDist = d;
        best = Math.abs(a) < Math.abs(b) ? i - 1 : i;
      }
    }
  }
  return best;
}

async function decodeFileToInt16(
  file: File,
  engine: Engine
): Promise<{ pcm: Int16Array; channels: number; rate: number }> {
  const buf = await file.arrayBuffer();
  await engine.init();
  const ctx = engine.ctx!;

  let channels: Float32Array[] = [];
  let srcRate = TARGET_RATE;
  let frames = 0;

  try {
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    srcRate = decoded.sampleRate;
    frames = decoded.length;
    const chCount = Math.min(2, decoded.numberOfChannels);
    for (let c = 0; c < chCount; c++) {
      channels.push(new Float32Array(decoded.getChannelData(c)));
    }
  } catch {
    const wav = parseWavLoose(buf);
    srcRate = wav.rate;
    frames = wav.frames;
    channels = wav.channels.slice(0, 2);
  }

  let outRate = srcRate;
  let outChannels = channels;
  let outFrames = frames;

  // Resample to 44.1 kHz if needed for hardware compatibility
  if (srcRate !== TARGET_RATE && typeof OfflineAudioContext !== 'undefined') {
    try {
      const chCount = Math.max(1, Math.min(2, channels.length));
      const srcBuf = new AudioBuffer({ numberOfChannels: chCount, length: Math.max(1, frames), sampleRate: srcRate });
      for (let c = 0; c < chCount; c++) srcBuf.copyToChannel(new Float32Array(channels[c]), c);
      const targetLen = Math.max(2, Math.ceil((frames * TARGET_RATE) / srcRate));
      const oc = new OfflineAudioContext(chCount, targetLen, TARGET_RATE);
      const node = oc.createBufferSource();
      node.buffer = srcBuf;
      node.connect(oc.destination);
      node.start();
      const rendered = await oc.startRendering();
      outRate = TARGET_RATE;
      outFrames = rendered.length;
      outChannels = Array.from({ length: chCount }, (_, c) => new Float32Array(rendered.getChannelData(c)));
    } catch {
      // Keep original rate if OfflineAudioContext fails
    }
  }

  const ch = Math.max(1, Math.min(2, outChannels.length));
  const pcm = new Int16Array(outFrames * ch);
  for (let i = 0; i < outFrames; i++) {
    for (let c = 0; c < ch; c++) {
      const v = clamp(outChannels[c][i] || 0, -1, 1);
      pcm[i * ch + c] = clamp(Math.round(v * 32767), -32768, 32767);
    }
  }
  return { pcm, channels: ch, rate: outRate };
}

export function createSampleEditor(ctx: SampleEditContext) {
  const { root, engine, toast, download, getLib, getSelectedPart, onLibraryChanged, onAssignToPart } = ctx;

  const state = {
    selectedIndex: null as number | null,
    scope: 'all' as 'user' | 'all',
    query: '',
    zoom: 1,
    pan: 0, // 0..1 normalized start of viewport
    snapZero: true,
    undo: new Map<number, Uint8Array[]>(),
    preview: null as {
      src: AudioBufferSourceNode;
      gain: GainNode;
      startedAt: number;
      offsetSec: number;
      startSec: number;
      loopStartSec: number;
      endSec: number;
      loop: boolean;
      rate: number;
    } | null,
    rafId: 0,
    disposed: false,
  };

  function getSamplesList(): F.SampleEntry[] {
    const lib = getLib();
    if (!lib) return [];
    const q = state.query.trim().toLowerCase();
    return lib.samples.filter((s) => {
      if (state.scope === 'user' && s.index < USER_FIRST_SLOT) return false;
      if (!q) return true;
      const catName = (F.CATEGORIES[s.category] || '').toLowerCase();
      return s.name.toLowerCase().includes(q) || String(s.index + 1).includes(q) || catName.includes(q);
    });
  }

  function currentSample(): F.SampleEntry | null {
    const lib = getLib();
    if (!lib || !lib.samples.length) return null;
    if (state.selectedIndex != null) {
      const found = lib.byIndex.get(state.selectedIndex);
      if (found) return found;
    }
    const firstUser = lib.samples.find((s) => s.index >= USER_FIRST_SLOT);
    const pick = firstUser || lib.samples[0];
    state.selectedIndex = pick.index;
    return pick;
  }

  function stopPreview() {
    if (state.preview) {
      try {
        state.preview.src.onended = null;
        state.preview.src.stop();
        state.preview.src.disconnect();
        state.preview.gain.disconnect();
      } catch {}
      state.preview = null;
    }
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }

  async function startPreview(mode: 'selection' | 'loop' | 'fromLoop') {
    const s = currentSample();
    if (!s) return;
    await engine.init();
    const actx = engine.ctx!;
    stopPreview();

    const info = engine.sampleBuffer(s);
    const src = actx.createBufferSource();
    const g = actx.createGain();
    src.buffer = info.buf;
    g.gain.value = clamp(info.gain * 0.85, 0, 2);
    src.connect(g);
    g.connect(engine.master);

    const loop = mode === 'loop' || (!s.oneShot && mode !== 'selection');
    const startSec = mode === 'fromLoop' ? info.loopStart : info.start;
    const endSec = Math.max(startSec + 0.002, info.end);

    if (loop) {
      src.loop = true;
      src.loopStart = clamp(info.loopStart, 0, Math.max(0, endSec - 0.002));
      src.loopEnd = endSec;
    }

    const startedAt = actx.currentTime + 0.01;
    if (loop) {
      src.start(startedAt, startSec);
    } else {
      src.start(startedAt, startSec, Math.max(0.002, endSec - startSec));
    }

    state.preview = {
      src,
      gain: g,
      startedAt,
      offsetSec: startSec,
      startSec: info.start,
      loopStartSec: info.loopStart,
      endSec,
      loop,
      rate: 1,
    };

    src.onended = () => {
      if (state.preview?.src === src) {
        stopPreview();
        drawWaveform();
      }
    };

    const tick = () => {
      if (state.disposed || !state.preview) return;
      drawWaveform();
      state.rafId = requestAnimationFrame(tick);
    };
    tick();
  }

  function pushUndo(index: number, s: F.SampleEntry) {
    const stack = state.undo.get(index) || [];
    stack.push(F.sampleRiffBytes(s));
    if (stack.length > 16) stack.shift();
    state.undo.set(index, stack);
  }

  function applySampleMutation(
    s: F.SampleEntry,
    riffBytes: Uint8Array,
    recordUndo = true,
    rerenderFull = true
  ) {
    if (recordUndo) pushUndo(s.index, s);
    const nextLib = F.upsertSampleInLibrary(getLib(), s.index, riffBytes);
    engine.invalidateSample(s.index);
    onLibraryChanged(nextLib, s.index);
    if (rerenderFull) render();
  }

  function applyDsp(op: 'crop' | 'trim' | 'normalize' | 'reverse' | 'fadeIn' | 'fadeOut' | 'mono') {
    const s = currentSample();
    if (!s) return;
    stopPreview();

    const { total, start, loopStart, end } = getSampleFrames(s);
    const decoded = sampleEntryToInt16(s);
    const ch = decoded.channels;

    if (op === 'trim') {
      const p = F.samplePCM(s);
      const L = p.channels[0];
      const R = p.channels[1] || L;
      const th = 0.004; // ~ -48 dB
      let a = 0;
      let b = p.frames - 1;
      while (a < b && Math.abs(L[a]) < th && Math.abs(R[a]) < th) a++;
      while (b > a && Math.abs(L[b]) < th && Math.abs(R[b]) < th) b--;
      a = Math.max(0, a - 16);
      b = Math.min(p.frames - 1, b + 64);
      const nextLoop = clamp(loopStart, a, b);
      const riff = F.patchSampleEsli(s, {
        startFrame: a,
        loopStartFrame: nextLoop,
        endFrame: b,
      });
      applySampleMutation(s, riff);
      toast(`Auto-trimmed markers to ${a}–${b}`);
      return;
    }

    if (op === 'crop') {
      const len = Math.max(2, end - start + 1);
      if (len >= total && start === 0) {
        toast('Sample is already cropped to full bounds');
        return;
      }
      const nextPcm = new Int16Array(len * ch);
      for (let i = 0; i < len; i++) {
        for (let c = 0; c < ch; c++) {
          nextPcm[i * ch + c] = decoded.pcm[(start + i) * ch + c] || 0;
        }
      }
      const nextLoop = clamp(loopStart - start, 0, len - 1);
      const riff = F.makeSampleRiff({
        index: s.index,
        name: s.name,
        category: s.category,
        pcm: nextPcm,
        channels: ch,
        rate: decoded.rate,
        oneShot: s.oneShot,
        start: 0,
        loopStart: s.oneShot ? len - 1 : nextLoop,
        end: len - 1,
        volume: s.volume,
        plus12: s.plus12,
        tune: s.tune,
      });
      state.zoom = 1;
      state.pan = 0;
      applySampleMutation(s, riff);
      toast(`Cropped to ${len} frames (${(len / decoded.rate).toFixed(3)} s)`);
      return;
    }

    if (op === 'mono') {
      if (ch === 1) {
        toast('Sample is already mono');
        return;
      }
      const nextPcm = new Int16Array(decoded.frames);
      for (let i = 0; i < decoded.frames; i++) {
        const l = decoded.pcm[i * 2] || 0;
        const r = decoded.pcm[i * 2 + 1] || 0;
        nextPcm[i] = clamp(Math.round((l + r) * 0.5), -32768, 32767);
      }
      const riff = F.makeSampleRiff({
        index: s.index,
        name: s.name,
        category: s.category,
        pcm: nextPcm,
        channels: 1,
        rate: decoded.rate,
        oneShot: s.oneShot,
        start,
        loopStart,
        end,
        volume: s.volume,
        plus12: s.plus12,
        tune: s.tune,
      });
      applySampleMutation(s, riff);
      toast('Converted stereo → mono');
      return;
    }

    const nextPcm = decoded.pcm.slice(0);
    if (op === 'normalize') {
      let peak = 0;
      for (let i = 0; i < nextPcm.length; i++) {
        const a = Math.abs(nextPcm[i]);
        if (a > peak) peak = a;
      }
      if (peak < 16) {
        toast('Sample is silent');
        return;
      }
      const scale = (32767 * 0.977) / peak;
      for (let i = 0; i < nextPcm.length; i++) {
        nextPcm[i] = clamp(Math.round(nextPcm[i] * scale), -32768, 32767);
      }
      toast('Normalized peak to -0.2 dB');
    } else if (op === 'reverse') {
      const a = start;
      const b = end;
      const half = Math.floor((b - a + 1) / 2);
      for (let i = 0; i < half; i++) {
        for (let c = 0; c < ch; c++) {
          const i1 = (a + i) * ch + c;
          const i2 = (b - i) * ch + c;
          const tmp = nextPcm[i1];
          nextPcm[i1] = nextPcm[i2];
          nextPcm[i2] = tmp;
        }
      }
      toast(`Reversed frames ${a}–${b}`);
    } else if (op === 'fadeIn') {
      const fadeLen = clamp(Math.round(decoded.rate * 0.025), 8, Math.max(8, end - start));
      for (let i = 0; i < fadeLen; i++) {
        const g = 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
        for (let c = 0; c < ch; c++) {
          const idx = (start + i) * ch + c;
          nextPcm[idx] = Math.round(nextPcm[idx] * g);
        }
      }
      toast(`Applied ${Math.round((fadeLen / decoded.rate) * 1000)} ms fade-in at Start`);
    } else if (op === 'fadeOut') {
      const fadeLen = clamp(Math.round(decoded.rate * 0.045), 8, Math.max(8, end - start));
      const fStart = end - fadeLen + 1;
      for (let i = 0; i < fadeLen; i++) {
        const g = 0.5 * (1 + Math.cos((Math.PI * i) / fadeLen));
        for (let c = 0; c < ch; c++) {
          const idx = (fStart + i) * ch + c;
          nextPcm[idx] = Math.round(nextPcm[idx] * g);
        }
      }
      toast(`Applied ${Math.round((fadeLen / decoded.rate) * 1000)} ms fade-out before End`);
    }

    const riff = F.makeSampleRiff({
      index: s.index,
      name: s.name,
      category: s.category,
      pcm: nextPcm,
      channels: ch,
      rate: decoded.rate,
      oneShot: s.oneShot,
      start,
      loopStart,
      end,
      volume: s.volume,
      plus12: s.plus12,
      tune: s.tune,
    });
    applySampleMutation(s, riff);
  }

  function undoSample() {
    const s = currentSample();
    if (!s) return;
    const stack = state.undo.get(s.index);
    if (!stack || !stack.length) return;
    stopPreview();
    const prevRiff = stack.pop()!;
    applySampleMutation(s, prevRiff, false);
    toast(`Reverted last edit on #${pad3(s.index + 1)}`);
  }

  function cloneToUserSlot(s: F.SampleEntry) {
    const slot = F.findNextFreeUserSlot(getLib(), USER_FIRST_SLOT);
    if (slot == null) {
      toast('All user slots 501–999 are full');
      return;
    }
    stopPreview();
    const { start, loopStart, end } = getSampleFrames(s);
    const riff = F.patchSampleEsli(s, {
      index: slot,
      name: s.name,
      startFrame: start,
      loopStartFrame: loopStart,
      endFrame: end,
    });
    const nextLib = F.upsertSampleInLibrary(getLib(), slot, riff);
    state.selectedIndex = slot;
    state.zoom = 1;
    state.pan = 0;
    onLibraryChanged(nextLib, slot);
    render();
    toast(`Cloned "${s.name}" to user slot #${pad3(slot + 1)}`);
  }

  function deleteUserSample(s: F.SampleEntry) {
    const lib = getLib();
    if (!lib || s.index < USER_FIRST_SLOT) return;
    stopPreview();
    engine.invalidateSample(s.index);
    const nextLib = F.deleteSampleFromLibrary(lib, s.index);
    state.undo.delete(s.index);
    const nextPick =
      nextLib.samples.find((x) => x.index >= USER_FIRST_SLOT) || nextLib.samples[0] || null;
    state.selectedIndex = nextPick ? nextPick.index : null;
    state.zoom = 1;
    state.pan = 0;
    onLibraryChanged(nextLib);
    render();
    toast(`Removed sample #${pad3(s.index + 1)}`);
  }

  async function importAudioFiles(files: File[]) {
    if (!files.length) return;
    let lib = getLib();
    let imported = 0;
    let lastSlot: number | null = null;
    for (const f of files) {
      const slot = F.findNextFreeUserSlot(lib, USER_FIRST_SLOT);
      if (slot == null) {
        toast('User sample slots 501–999 are full', 3500);
        break;
      }
      try {
        const { pcm, channels, rate } = await decodeFileToInt16(f, engine);
        const cat = guessCategory(f.name) ?? 17;
        const name = asciiName(f.name, `User ${slot + 1}`);
        const riff = F.makeSampleRiff({
          index: slot,
          name,
          category: cat,
          pcm,
          channels,
          rate,
          oneShot: true,
        });
        lib = F.upsertSampleInLibrary(lib, slot, riff);
        lastSlot = slot;
        imported++;
      } catch (err: any) {
        toast(`${f.name}: ${err?.message || 'decode failed'}`, 3500);
      }
    }
    if (imported > 0 && lib) {
      if (lastSlot != null) {
        state.selectedIndex = lastSlot;
        state.zoom = 1;
        state.pan = 0;
      }
      onLibraryChanged(lib, lastSlot ?? undefined);
      render();
      toast(`Imported ${imported} audio file${imported === 1 ? '' : 's'} into user slots`);
    }
  }

  function exportUserAll() {
    const lib = getLib();
    if (!lib) {
      toast('No sample library loaded');
      return;
    }
    const userSamples = lib.samples.filter((s) => s.index >= USER_FIRST_SLOT);
    if (!userSamples.length) {
      toast('No user samples (501–999) to export — import or clone a sample first', 3800);
      return;
    }
    const entries = userSamples.map((s) => ({ index: s.index, bytes: F.cleanSampleRiffBytes(s) }));
    download(F.buildSampleAll(entries), 'e2sSample.all');
    toast(`Exported ${userSamples.length} user sample${userSamples.length === 1 ? '' : 's'} to e2sSample.all`);
  }

  // Viewport frame bounds under current zoom & pan
  function viewWindow(totalFrames: number) {
    const span = Math.max(8, Math.round(totalFrames / state.zoom));
    const maxStart = Math.max(0, totalFrames - span);
    const vStart = clamp(Math.round(state.pan * maxStart), 0, maxStart);
    const vEnd = Math.min(totalFrames, vStart + span);
    return { vStart, vEnd, span: Math.max(1, vEnd - vStart), maxStart };
  }

  function drawWaveform() {
    const cv = root.querySelector('#seWave') as HTMLCanvasElement | null;
    if (!cv) return;
    const s = currentSample();
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 720;
    const h = cv.clientHeight || 240;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const c = cv.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#111215';
    c.fillRect(0, 0, w, h);

    if (!s) {
      c.fillStyle = '#6b6a65';
      c.font = '13px Barlow, sans-serif';
      c.fillText('Select or import a sample to edit its waveform', 16, h / 2);
      return;
    }

    const p = F.samplePCM(s);
    const { total, start, loopStart, end } = getSampleFrames(s);
    const { vStart, vEnd, span } = viewWindow(total);

    const frameToX = (f: number) => ((f - vStart) / span) * w;

    // Loop tint band
    if (!s.oneShot) {
      const lx0 = clamp(frameToX(loopStart), 0, w);
      const lx1 = clamp(frameToX(end + 1), 0, w);
      if (lx1 > lx0) {
        c.fillStyle = 'rgba(255, 181, 71, 0.08)';
        c.fillRect(lx0, 0, lx1 - lx0, h);
      }
    }

    // Horizontal center & subtle dB guides
    const chCount = Math.min(2, p.channels.length);
    for (let chIdx = 0; chIdx < chCount; chIdx++) {
      const laneH = h / chCount;
      const midY = chIdx * laneH + laneH / 2;
      c.strokeStyle = 'rgba(255,255,255,0.06)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, midY);
      c.lineTo(w, midY);
      c.stroke();

      const data = p.channels[chIdx];
      c.strokeStyle = '#e5322b';
      c.lineWidth = 1;
      c.beginPath();
      const stepPerPx = span / w;
      if (stepPerPx <= 1.2) {
        for (let x = 0; x < w; x++) {
          const f = vStart + (x / w) * span;
          const i0 = clamp(Math.floor(f), 0, total - 1);
          const i1 = clamp(i0 + 1, 0, total - 1);
          const frac = f - i0;
          const v = data[i0] * (1 - frac) + data[i1] * frac;
          const y = midY - v * (laneH * 0.44);
          x === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
        }
      } else {
        for (let x = 0; x < w; x++) {
          const a = clamp(Math.floor(vStart + (x / w) * span), 0, total - 1);
          const b = clamp(Math.max(a + 1, Math.floor(vStart + ((x + 1) / w) * span)), a + 1, total);
          let mn = 1;
          let mx = -1;
          const stride = Math.max(1, ((b - a) / 64) | 0);
          for (let k = a; k < b; k += stride) {
            const v = data[k];
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
          c.moveTo(x + 0.5, midY - mx * (laneH * 0.44));
          c.lineTo(x + 0.5, midY - mn * (laneH * 0.44) + 1);
        }
      }
      c.stroke();
    }

    // Dim trimmed-out regions
    const sx = frameToX(start);
    const ex = frameToX(end + 1);
    c.fillStyle = 'rgba(0, 0, 0, 0.55)';
    if (sx > 0) c.fillRect(0, 0, Math.min(w, sx), h);
    if (ex < w) c.fillRect(Math.max(0, ex), 0, w - Math.max(0, ex), h);

    // Draw S, L, E marker flags
    const drawMarker = (frame: number, col: string, tag: string) => {
      const x = frameToX(frame);
      if (x < -8 || x > w + 8) return;
      c.fillStyle = col;
      c.fillRect(Math.round(x) - 0.5, 0, 2, h);
      c.fillRect(Math.min(w - 18, Math.max(0, Math.round(x))), 0, 18, 16);
      c.fillStyle = '#0e0f11';
      c.font = 'bold 11px JetBrains Mono, monospace';
      c.fillText(tag, Math.min(w - 13, Math.max(5, Math.round(x) + 5)), 12);
    };
    drawMarker(start, '#5ad17a', 'S');
    drawMarker(loopStart, s.oneShot ? '#9c6c28' : '#ffb547', 'L');
    drawMarker(end, '#5aa9e6', 'E');

    // Live playhead
    if (state.preview && engine.ctx) {
      const elapsed = engine.ctx.currentTime - state.preview.startedAt;
      if (elapsed >= 0) {
        let posSec = state.preview.offsetSec + elapsed;
        if (state.preview.loop && posSec > state.preview.endSec) {
          const loopDur = Math.max(0.002, state.preview.endSec - state.preview.loopStartSec);
          posSec =
            state.preview.loopStartSec +
            ((posSec - state.preview.loopStartSec) % loopDur);
        }
        const posFrame = (posSec / (total / (s.fmt.rate || TARGET_RATE))) * total;
        const px = frameToX(posFrame);
        if (px >= 0 && px <= w) {
          c.fillStyle = '#ffffff';
          c.fillRect(Math.round(px), 0, 1.5, h);
        }
      }
    }

    // Bottom viewport ruler info
    c.fillStyle = 'rgba(230,228,223,0.45)';
    c.font = '10px JetBrains Mono, monospace';
    c.fillText(`${vStart}`, 6, h - 6);
    const endLbl = `${vEnd - 1}`;
    c.fillText(endLbl, w - c.measureText(endLbl).width - 6, h - 6);
  }

  function render() {
    const lib = getLib();
    const s = currentSample();
    root.innerHTML = '';

    // Left slot list panel
    const leftPanel = el('section', { class: 'panel se-sidebar' });
    const scopeSeg = el(
      'div',
      { class: 'seg' },
      el('button', {
        type: 'button',
        class: state.scope === 'user' ? 'on' : '',
        text: 'User 501–999',
        onclick: () => {
          state.scope = 'user';
          render();
        },
      }),
      el('button', {
        type: 'button',
        class: state.scope === 'all' ? 'on' : '',
        text: 'All Slots',
        onclick: () => {
          state.scope = 'all';
          render();
        },
      })
    );

    const searchInp = el('input', {
      type: 'search',
      placeholder: 'Search slot or name…',
      value: state.query,
      'aria-label': 'Search sample slots',
    }) as HTMLInputElement;
    searchInp.addEventListener('input', () => {
      state.query = searchInp.value;
      drawSlotList();
    });

    const importInput = el('input', {
      type: 'file',
      accept: '.wav,.wave,.aif,.aiff,.flac,.mp3,.ogg,.m4a,.aac,audio/*',
      multiple: true,
      hidden: true,
    }) as HTMLInputElement;
    importInput.addEventListener('change', () => {
      const files = [...(importInput.files || [])];
      importInput.value = '';
      void importAudioFiles(files);
    });

    const userCount = lib ? lib.samples.filter((x) => x.index >= USER_FIRST_SLOT).length : 0;

    leftPanel.append(
      el(
        'div',
        { class: 'se-side-head' },
        el('div', { class: 'label', text: `Sample slots · ${userCount} user` }),
        scopeSeg
      ),
      searchInp,
      el(
        'div',
        { class: 'row se-side-actions' },
        importInput,
        el('button', {
          type: 'button',
          class: 'btn sm primary',
          text: 'Import audio',
          title: 'Decode WAV/MP3/OGG/FLAC into next free user slot 501–999',
          onclick: () => importInput.click(),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'Export e2sSample.all',
          title: 'Download user samples 501–999 as e2sSample.all for Korg Electribe / Hacktribe',
          onclick: exportUserAll,
        })
      )
    );

    const slotList = el('div', { class: 'se-list' });
    leftPanel.append(slotList);

    function drawSlotList() {
      slotList.innerHTML = '';
      const filtered = getSamplesList();
      if (!filtered.length) {
        slotList.append(
          el('div', {
            class: 'empty',
            text:
              state.scope === 'user'
                ? 'No user samples yet. Import audio or clone any preset slot to 501+.'
                : 'No samples match your search.',
          })
        );
        return;
      }
      const frag = document.createDocumentFragment();
      for (const item of filtered) {
        const isUser = item.index >= USER_FIRST_SLOT;
        const dur = (item.data.size / Math.max(2, item.fmt.blockAlign) / Math.max(1, item.fmt.rate)).toFixed(2);
        frag.append(
          el(
            'div',
            {
              class: 'sitem se-sitem' + (s && item.index === s.index ? ' sel' : '') + (isUser ? ' user' : ''),
              onclick: () => {
                stopPreview();
                state.selectedIndex = item.index;
                state.zoom = 1;
                state.pan = 0;
                render();
              },
            },
            el('span', { class: 'snum', text: pad3(item.index + 1) }),
            el('span', { class: 'sname', text: item.name }),
            el('span', {
              class: 'smeta',
              text: `${F.CATEGORIES[item.category] || 'User'} · ${dur}s${item.oneShot ? '' : ' · LOOP'}`,
            })
          )
        );
      }
      slotList.append(frag);
    }
    drawSlotList();

    // Right workbench panel
    const workPanel = el('section', { class: 'panel se-work' });
    if (!s) {
      workPanel.append(el('div', { class: 'empty', text: 'Load or import a sample to begin editing.' }));
      root.append(el('div', { class: 'se-layout' }, leftPanel, workPanel));
      return;
    }

    const { total, start, loopStart, end } = getSampleFrames(s);
    const rate = s.fmt.rate || TARGET_RATE;
    const isUser = s.index >= USER_FIRST_SLOT;
    const undoDepth = state.undo.get(s.index)?.length || 0;
    const activeFrames = Math.max(1, end - start + 1);
    const kb = Math.round(s.data.size / 1024);

    const header = el(
      'div',
      { class: 'se-head' },
      el(
        'div',
        { class: 'se-title-wrap' },
        el('div', { class: 'part-badge se-slot-badge', text: pad3(s.index + 1) }),
        el(
          'div',
          {},
          el('div', { class: 'osc-name', text: s.name }),
          el('div', {
            class: 'osc-meta',
            text: `${F.CATEGORIES[s.category] || 'User'} · ${s.fmt.channels === 2 ? 'Stereo' : 'Mono'} ${rate} Hz · ${total} frames (${(total / rate).toFixed(3)} s) · ${kb} KB`,
          })
        )
      ),
      el(
        'div',
        { class: 'row se-head-btns' },
        el('button', {
          type: 'button',
          id: 'seUndoBtn',
          class: 'btn sm',
          text: undoDepth ? `Undo (${undoDepth})` : 'Undo',
          disabled: undoDepth === 0,
          onclick: undoSample,
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'Clone → 501+',
          title: 'Copy this sample into the next free user slot 501–999',
          onclick: () => cloneToUserSlot(s),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm primary',
          text: `Assign P${pad2(getSelectedPart() + 1)}`,
          title: 'Assign this sample to the active part in the Player',
          onclick: () => onAssignToPart(s.index),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'WAV',
          onclick: () => download(F.sampleWavBlob(s), `${pad3(s.index + 1)}_${s.name.replace(/[^\w\-]+/g, '_')}.wav`),
        }),
        isUser
          ? el('button', {
              type: 'button',
              class: 'btn sm',
              text: 'Delete',
              onclick: () => deleteUserSample(s),
            })
          : null
      )
    );
    workPanel.append(header);

    if (!isUser) {
      workPanel.append(
        el(
          'div',
          { class: 'se-notice' },
          el('span', {
            text: `Slot ${pad3(s.index + 1)} is a preset/factory slot (< 501). Edits apply live in the Web Player; clone to a user slot 501–999 to include it in e2sSample.all hardware exports.`,
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Clone to user slot',
            onclick: () => cloneToUserSlot(s),
          })
        )
      );
    }

    // Waveform canvas + pointer marker dragging + zoom/pan
    const waveCv = el('canvas', { class: 'se-wave', id: 'seWave' }) as HTMLCanvasElement;
    let draggingMarker: 'start' | 'loop' | 'end' | null = null;
    let draftStart = start;
    let draftLoop = loopStart;
    let draftEnd = end;
    const activeSample = () => currentSample() || s;

    const syncMarkerControls = () => {
      const startIn = root.querySelector('#seStartInp') as HTMLInputElement | null;
      const startRng = root.querySelector('#seStartRange') as HTMLInputElement | null;
      const loopIn = root.querySelector('#seLoopInp') as HTMLInputElement | null;
      const loopRng = root.querySelector('#seLoopRange') as HTMLInputElement | null;
      const endIn = root.querySelector('#seEndInp') as HTMLInputElement | null;
      const endRng = root.querySelector('#seEndRange') as HTMLInputElement | null;
      const readout = root.querySelector('#seMarkerReadout');
      if (startIn) {
        startIn.max = String(draftEnd);
        if (document.activeElement !== startIn) startIn.value = String(draftStart);
      }
      if (startRng) {
        startRng.max = String(draftEnd);
        startRng.value = String(draftStart);
      }
      if (loopIn) {
        loopIn.min = String(draftStart);
        loopIn.max = String(draftEnd);
        if (document.activeElement !== loopIn) loopIn.value = String(draftLoop);
      }
      if (loopRng) {
        loopRng.min = String(draftStart);
        loopRng.max = String(draftEnd);
        loopRng.value = String(draftLoop);
      }
      if (endIn) {
        endIn.min = String(draftStart);
        if (document.activeElement !== endIn) endIn.value = String(draftEnd);
      }
      if (endRng) {
        endRng.min = String(draftStart);
        endRng.value = String(draftEnd);
      }
      if (readout) {
        readout.textContent = `S ${draftStart} · L ${draftLoop} · E ${draftEnd} · Sel ${((draftEnd - draftStart + 1) / rate).toFixed(3)} s`;
      }
    };

    const refreshUndoBtn = () => {
      const cur = activeSample();
      const btn = root.querySelector('#seUndoBtn') as HTMLButtonElement | null;
      if (!btn) return;
      const depth = state.undo.get(cur.index)?.length || 0;
      btn.disabled = depth === 0;
      btn.textContent = depth ? `Undo (${depth})` : 'Undo';
    };

    const xToFrame = (clientX: number) => {
      const rect = waveCv.getBoundingClientRect();
      const frac = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const { vStart, span } = viewWindow(total);
      return clamp(Math.round(vStart + frac * span), 0, total - 1);
    };

    waveCv.addEventListener('pointerdown', (e) => {
      const cur = activeSample();
      const rect = waveCv.getBoundingClientRect();
      const { vStart, span } = viewWindow(total);
      const frameToX = (f: number) => ((f - vStart) / span) * rect.width;
      const px = e.clientX - rect.left;
      const candidates: { key: 'start' | 'loop' | 'end'; dist: number }[] = [
        { key: 'start', dist: Math.abs(px - frameToX(draftStart)) },
        { key: 'loop', dist: Math.abs(px - frameToX(draftLoop)) },
        { key: 'end', dist: Math.abs(px - frameToX(draftEnd)) },
      ];
      candidates.sort((a, b) => a.dist - b.dist);
      if (candidates[0].dist <= 18) {
        draggingMarker = candidates[0].key;
      } else {
        // Click outside a handle sets Start (normal) or End (Shift) or Loop (Alt)
        draggingMarker = e.shiftKey ? 'end' : e.altKey ? 'loop' : 'start';
      }
      waveCv.setPointerCapture(e.pointerId);
      updateMarkerFromX(e.clientX, false);
    });

    const updateMarkerFromX = (clientX: number, commit: boolean) => {
      if (!draggingMarker) return;
      const cur = activeSample();
      let f = xToFrame(clientX);
      if (state.snapZero) f = findNearestZeroCrossing(cur, f);
      if (draggingMarker === 'start') {
        draftStart = clamp(f, 0, draftEnd);
        if (draftLoop < draftStart) draftLoop = draftStart;
      } else if (draggingMarker === 'end') {
        draftEnd = clamp(f, draftStart, total - 1);
        if (draftLoop > draftEnd) draftLoop = draftEnd;
      } else {
        draftLoop = clamp(f, draftStart, draftEnd);
      }

      syncMarkerControls();

      if (commit) {
        const riff = F.patchSampleEsli(cur, {
          startFrame: draftStart,
          loopStartFrame: draftLoop,
          endFrame: draftEnd,
        });
        applySampleMutation(cur, riff, true, false);
        refreshUndoBtn();
        drawWaveform();
      } else {
        // Live visual preview of updated markers
        const fb = Math.max(2, cur.fmt.blockAlign || 2);
        cur.start = draftStart * fb;
        cur.loopStart = draftLoop * fb;
        cur.end = draftEnd * fb;
        drawWaveform();
      }
    };

    waveCv.addEventListener('pointermove', (e) => {
      if (!draggingMarker) return;
      updateMarkerFromX(e.clientX, false);
    });
    const finishDrag = (e: PointerEvent) => {
      if (!draggingMarker) return;
      updateMarkerFromX(e.clientX, true);
      draggingMarker = null;
    };
    waveCv.addEventListener('pointerup', finishDrag);
    waveCv.addEventListener('pointercancel', finishDrag);

    waveCv.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) < 1) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.35 : 1 / 1.35;
        state.zoom = clamp(state.zoom * factor, 1, 64);
        const panSlider = root.querySelector('#sePan') as HTMLInputElement | null;
        if (panSlider) {
          panSlider.disabled = state.zoom <= 1.01;
          panSlider.value = String(state.pan);
        }
        drawWaveform();
      },
      { passive: false }
    );

    const panSlider = el('input', {
      type: 'range',
      id: 'sePan',
      min: 0,
      max: 1,
      step: 0.002,
      value: state.pan,
      disabled: state.zoom <= 1.01,
      'aria-label': 'Waveform horizontal pan',
    }) as HTMLInputElement;
    panSlider.addEventListener('input', () => {
      state.pan = +panSlider.value;
      drawWaveform();
    });

    const waveBar = el(
      'div',
      { class: 'se-wavebar' },
      el(
        'div',
        { class: 'row' },
        el('button', {
          type: 'button',
          class: 'btn sm primary',
          text: 'Play S→E',
          onclick: () => void startPreview('selection'),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'Loop preview',
          onclick: () => void startPreview('loop'),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'From Loop',
          onclick: () => void startPreview('fromLoop'),
        }),
        el('button', {
          type: 'button',
          class: 'btn sm',
          text: 'Stop',
          onclick: () => {
            stopPreview();
            drawWaveform();
          },
        }),
        el('button', {
          type: 'button',
          class: 'led-btn' + (state.snapZero ? ' on' : ''),
          text: 'Snap 0X',
          title: 'Snap dragged markers to nearest zero-crossing',
          onclick: () => {
            state.snapZero = !state.snapZero;
            render();
          },
        })
      ),
      el(
        'div',
        { class: 'row' },
        el('span', {
          id: 'seMarkerReadout',
          class: 'mono se-readout',
          text: `S ${start} · L ${loopStart} · E ${end} · Sel ${(activeFrames / rate).toFixed(3)} s`,
        }),
        el(
          'div',
          { class: 'seg' },
          el('button', {
            type: 'button',
            text: '−',
            'aria-label': 'Zoom out',
            onclick: () => {
              state.zoom = clamp(state.zoom / 1.5, 1, 64);
              render();
            },
          }),
          el('button', {
            type: 'button',
            text: `${state.zoom.toFixed(state.zoom < 10 ? 1 : 0)}×`,
            'aria-label': 'Reset zoom',
            onclick: () => {
              state.zoom = 1;
              state.pan = 0;
              render();
            },
          }),
          el('button', {
            type: 'button',
            text: '+',
            'aria-label': 'Zoom in',
            onclick: () => {
              state.zoom = clamp(state.zoom * 1.5, 1, 64);
              render();
            },
          })
        )
      )
    );

    const waveBox = el('div', { class: 'se-wavebox' }, waveCv, panSlider, waveBar);
    workPanel.append(waveBox);

    // Metadata & marker parameters section
    const nameInp = el('input', {
      type: 'text',
      value: s.name,
      maxlength: 16,
      'aria-label': 'Sample name',
    }) as HTMLInputElement;
    nameInp.addEventListener('change', () => {
      const cur = activeSample();
      const clean = asciiName(nameInp.value, `Sample ${cur.index + 1}`);
      applySampleMutation(cur, F.patchSampleEsli(cur, { name: clean }));
    });

    const catSel = el('select', { 'aria-label': 'Sample category' }) as HTMLSelectElement;
    F.CATEGORIES.forEach((cName, idx) =>
      catSel.append(el('option', { value: idx, text: `${pad2(idx + 1)} ${cName}` }))
    );
    catSel.value = String(s.category);
    catSel.addEventListener('change', () => {
      const cur = activeSample();
      applySampleMutation(cur, F.patchSampleEsli(cur, { category: +catSel.value }));
    });

    const playModeSeg = el(
      'div',
      { class: 'seg' },
      el('button', {
        type: 'button',
        class: s.oneShot ? 'on' : '',
        text: 'One-shot',
        onclick: () => {
          const cur = activeSample();
          if (cur.oneShot) return;
          applySampleMutation(cur, F.patchSampleEsli(cur, { oneShot: true }));
        },
      }),
      el('button', {
        type: 'button',
        class: !s.oneShot ? 'on' : '',
        text: 'Loop',
        onclick: () => {
          const cur = activeSample();
          if (!cur.oneShot) return;
          applySampleMutation(cur, F.patchSampleEsli(cur, { oneShot: false }));
        },
      })
    );

    const volPct = Math.round((s.volume / 65535) * 100);
    const volLbl = el('span', { class: 'mono', text: `${volPct}%` });
    const volInp = el('input', {
      type: 'range',
      min: 0,
      max: 100,
      value: volPct,
      'aria-label': 'Sample volume',
    }) as HTMLInputElement;
    volInp.addEventListener('input', () => {
      volLbl.textContent = `${volInp.value}%`;
    });
    volInp.addEventListener('change', () => {
      const cur = activeSample();
      const volU16 = Math.round((+volInp.value / 100) * 65535);
      applySampleMutation(cur, F.patchSampleEsli(cur, { volume: volU16 }));
    });

    const plus12Btn = el('button', {
      type: 'button',
      class: 'led-btn' + (s.plus12 ? ' on' : ''),
      text: '+12 dB',
      onclick: () => {
        const cur = activeSample();
        applySampleMutation(cur, F.patchSampleEsli(cur, { plus12: !cur.plus12 }));
      },
    });

    const fmtTune = (t: number) => `${t >= 0 ? '+' : ''}${t} (${((t * 24) / 63).toFixed(1)} st)`;
    const tuneLbl = el('span', { class: 'mono', text: fmtTune(s.tune || 0) });
    const tuneInp = el('input', {
      type: 'range',
      min: -63,
      max: 63,
      value: s.tune || 0,
      'aria-label': 'Sample tune',
    }) as HTMLInputElement;
    tuneInp.addEventListener('input', () => {
      tuneLbl.textContent = fmtTune(+tuneInp.value);
    });
    tuneInp.addEventListener('change', () => {
      const cur = activeSample();
      applySampleMutation(cur, F.patchSampleEsli(cur, { tune: +tuneInp.value }));
    });

    const parseFrameInput = (raw: string, fallback: number) => {
      if (raw.trim() === '') return fallback;
      const v = Number(raw);
      return Number.isFinite(v) ? Math.round(v) : fallback;
    };

    const startInp = el('input', {
      type: 'number',
      id: 'seStartInp',
      min: 0,
      max: draftEnd,
      step: 1,
      value: draftStart,
      'aria-label': 'Start frame',
    }) as HTMLInputElement;
    const startRange = el('input', {
      type: 'range',
      id: 'seStartRange',
      min: 0,
      max: draftEnd,
      step: 1,
      value: draftStart,
      'aria-label': 'Start frame scrubber',
    }) as HTMLInputElement;

    const loopInp = el('input', {
      type: 'number',
      id: 'seLoopInp',
      min: draftStart,
      max: draftEnd,
      step: 1,
      value: draftLoop,
      'aria-label': 'Loop start frame',
    }) as HTMLInputElement;
    const loopRange = el('input', {
      type: 'range',
      id: 'seLoopRange',
      min: draftStart,
      max: draftEnd,
      step: 1,
      value: draftLoop,
      'aria-label': 'Loop start frame scrubber',
    }) as HTMLInputElement;

    const endInp = el('input', {
      type: 'number',
      id: 'seEndInp',
      min: draftStart,
      max: total - 1,
      step: 1,
      value: draftEnd,
      'aria-label': 'End frame',
    }) as HTMLInputElement;
    const endRange = el('input', {
      type: 'range',
      id: 'seEndRange',
      min: draftStart,
      max: total - 1,
      step: 1,
      value: draftEnd,
      'aria-label': 'End frame scrubber',
    }) as HTMLInputElement;

    const previewNumericMarker = (which: 'start' | 'loop' | 'end', rawVal: number) => {
      const cur = activeSample();
      if (which === 'start') {
        draftStart = clamp(rawVal, 0, draftEnd);
        if (draftLoop < draftStart) draftLoop = draftStart;
      } else if (which === 'loop') {
        draftLoop = clamp(rawVal, draftStart, draftEnd);
      } else {
        draftEnd = clamp(rawVal, draftStart, total - 1);
        if (draftLoop > draftEnd) draftLoop = draftEnd;
      }
      const fb = Math.max(2, cur.fmt.blockAlign || 2);
      cur.start = draftStart * fb;
      cur.loopStart = draftLoop * fb;
      cur.end = draftEnd * fb;
      syncMarkerControls();
      drawWaveform();
    };

    const commitNumericMarker = (which: 'start' | 'loop' | 'end', rawVal: number) => {
      const cur = activeSample();
      previewNumericMarker(which, rawVal);
      if (which === 'start') startInp.value = String(draftStart);
      if (which === 'loop') loopInp.value = String(draftLoop);
      if (which === 'end') endInp.value = String(draftEnd);
      const riff = F.patchSampleEsli(cur, {
        startFrame: draftStart,
        loopStartFrame: draftLoop,
        endFrame: draftEnd,
      });
      applySampleMutation(cur, riff, true, false);
      refreshUndoBtn();
      drawWaveform();
    };

    startInp.addEventListener('input', () => {
      if (startInp.value.trim() === '') return;
      const v = parseFrameInput(startInp.value, draftStart);
      if (v >= 0 && v <= draftEnd) previewNumericMarker('start', v);
    });
    startInp.addEventListener('change', () => {
      commitNumericMarker('start', parseFrameInput(startInp.value, draftStart));
    });
    startRange.addEventListener('input', () => {
      previewNumericMarker('start', parseFrameInput(startRange.value, draftStart));
    });
    startRange.addEventListener('change', () => {
      commitNumericMarker('start', parseFrameInput(startRange.value, draftStart));
    });

    loopInp.addEventListener('input', () => {
      if (loopInp.value.trim() === '') return;
      const v = parseFrameInput(loopInp.value, draftLoop);
      if (v >= draftStart && v <= draftEnd) previewNumericMarker('loop', v);
    });
    loopInp.addEventListener('change', () => {
      commitNumericMarker('loop', parseFrameInput(loopInp.value, draftLoop));
    });
    loopRange.addEventListener('input', () => {
      previewNumericMarker('loop', parseFrameInput(loopRange.value, draftLoop));
    });
    loopRange.addEventListener('change', () => {
      commitNumericMarker('loop', parseFrameInput(loopRange.value, draftLoop));
    });

    endInp.addEventListener('input', () => {
      if (endInp.value.trim() === '') return;
      const v = parseFrameInput(endInp.value, draftEnd);
      if (v >= draftStart && v <= total - 1) previewNumericMarker('end', v);
    });
    endInp.addEventListener('change', () => {
      commitNumericMarker('end', parseFrameInput(endInp.value, draftEnd));
    });
    endRange.addEventListener('input', () => {
      previewNumericMarker('end', parseFrameInput(endRange.value, draftEnd));
    });
    endRange.addEventListener('change', () => {
      commitNumericMarker('end', parseFrameInput(endRange.value, draftEnd));
    });

    const metaGrid = el(
      'div',
      { class: 'se-params' },
      el(
        'div',
        { class: 'se-section' },
        el('div', { class: 'label', text: 'ESLI metadata & loop points' }),
        el(
          'div',
          { class: 'se-form-grid' },
          el('label', { class: 'field' }, el('span', { class: 'label', text: 'Name' }), nameInp),
          el('label', { class: 'field' }, el('span', { class: 'label', text: 'Category' }), catSel),
          el('div', { class: 'field' }, el('span', { class: 'label', text: 'Play mode' }), playModeSeg),
          el(
            'div',
            { class: 'field' },
            el('span', { class: 'label', text: 'Gain boost' }),
            el('div', { class: 'row' }, plus12Btn)
          ),
          el(
            'label',
            { class: 'field se-span2' },
            el('span', { class: 'label', text: 'Volume' }),
            el('div', { class: 'se-slider' }, volInp, volLbl)
          ),
          el(
            'label',
            { class: 'field se-span2' },
            el('span', { class: 'label', text: 'Tune' }),
            el('div', { class: 'se-slider' }, tuneInp, tuneLbl)
          ),
          el(
            'label',
            { class: 'field' },
            el('span', { class: 'label', text: 'Start frame' }),
            el('div', { class: 'se-marker-ctl' }, startInp, startRange)
          ),
          el(
            'label',
            { class: 'field' },
            el('span', { class: 'label', text: 'Loop start' }),
            el('div', { class: 'se-marker-ctl' }, loopInp, loopRange)
          ),
          el(
            'label',
            { class: 'field' },
            el('span', { class: 'label', text: 'End frame' }),
            el('div', { class: 'se-marker-ctl' }, endInp, endRange)
          ),
          el(
            'div',
            { class: 'field' },
            el('span', { class: 'label', text: 'Bounds' }),
            el('button', {
              type: 'button',
              class: 'btn sm',
              text: 'Reset S/E',
              onclick: () => {
                const cur = activeSample();
                applySampleMutation(
                  cur,
                  F.patchSampleEsli(cur, { startFrame: 0, loopStartFrame: 0, endFrame: total - 1 })
                );
              },
            })
          )
        )
      ),
      el(
        'div',
        { class: 'se-section' },
        el('div', { class: 'label', text: 'Audio edits (with undo)' }),
        el(
          'div',
          { class: 'se-dsp-grid' },
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Crop to S–E',
            title: 'Trim audio outside Start and End markers',
            onclick: () => applyDsp('crop'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Auto-trim silence',
            title: 'Detect leading/trailing silence and snap Start & End markers',
            onclick: () => applyDsp('trim'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Normalize (-0.2 dB)',
            onclick: () => applyDsp('normalize'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Reverse S–E',
            onclick: () => applyDsp('reverse'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Fade in (25 ms)',
            onclick: () => applyDsp('fadeIn'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Fade out (45 ms)',
            onclick: () => applyDsp('fadeOut'),
          }),
          el('button', {
            type: 'button',
            class: 'btn sm',
            text: 'Stereo → Mono',
            disabled: s.fmt.channels === 1,
            onclick: () => applyDsp('mono'),
          })
        )
      )
    );
    workPanel.append(metaGrid);

    root.append(el('div', { class: 'se-layout' }, leftPanel, workPanel));
    requestAnimationFrame(() => drawWaveform());
  }

  return {
    openSample(index?: number) {
      if (index != null) state.selectedIndex = index;
      state.zoom = 1;
      state.pan = 0;
      render();
    },
    refresh() {
      if (!root.hidden) render();
    },
    stop() {
      stopPreview();
    },
    dispose() {
      state.disposed = true;
      stopPreview();
    },
  };
}
