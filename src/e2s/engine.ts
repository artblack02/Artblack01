// Audio engine: voices, 16 part strips with insert FX, master FX, and the step sequencer.
import { MOD_TYPES, Pattern, SampleEntry, SampleLibrary, filterKind, samplePCM } from './formats';
import { IFXSlot, MFXSlot, makeIFX, makeMFX } from './fx';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const expMap = (x: number, lo: number, hi: number) => lo * Math.pow(hi / lo, x);
const attackTime = (v: number) => (v <= 0 ? 0.001 : expMap(v / 127, 0.002, 4));
const releaseTime = (v: number) => expMap(v / 127, 0.008, 6);
const cutoffHz = (v: number) => expMap(clamp(v, 0, 127) / 127, 25, 20000);

export interface PartStrip {
  input: GainNode;
  ifxSlot: IFXSlot | null;
  ifxType: number;
  pan: StereoPannerNode;
  level: GainNode;
  direct: GainNode;
  send: GainNode;
  voices: Set<VoiceHandle>;
}

export interface SampleBufferInfo {
  buf: AudioBuffer;
  start: number;
  loopStart: number;
  end: number;
  gain: number;
}

export interface VoiceHandle {
  part: number;
  src: {
    start: (tt: number) => void;
    stop: (tt: number) => void;
    natural: number;
  };
  vca: GainNode;
  filter: BiquadFilterNode | null;
  modAmp: GainNode;
  vpan: StereoPannerNode;
  peak: number;
  mods: AudioNode[];
  egOn: boolean;
  decay: number;
  released: boolean;
  t0: number;
  end: number;
  detuneParams?: AudioParam[];
  timer?: ReturnType<typeof setTimeout>;
}

export type EngineEvent =
  | { type: 'transport'; playing: boolean }
  | { type: 'tick'; n: number; patStep: number }
  | { type: 'trigger'; part: number; time: number; vel: number };

export class Engine {
  ctx: BaseAudioContext | null = null;
  pattern: Pattern | null = null;
  lib: SampleLibrary | null = null;
  playing = false;
  listeners = new Set<(ev: EngineEvent) => void>();
  bufferCache = new Map<number, SampleBufferInfo>();
  noiseBuf: AudioBuffer | null = null;
  mfxActive = false;
  mfxTouch: { x: number; y: number } | null = null;
  motion: Record<string, any>[] = Array.from({ length: 17 }, () => ({}));
  solo = new Set<number>();
  stepCounter = 0;
  nextTime = 0;
  t0 = 0;
  timer: ReturnType<typeof setInterval> | null = null;
  lastNote: (number | null)[] = new Array(16).fill(null);
  master!: GainNode;
  limiter!: DynamicsCompressorNode;
  analyser?: AnalyserNode;
  clip!: WaveShaperNode;
  mfxIn!: GainNode;
  mfxOut!: GainNode;
  mfx: MFXSlot | null = null;
  strips: PartStrip[] = [];
  private _pw = new Map<number, PeriodicWave>();
  private runId = 0;
  pitchBendCents = new Float32Array(16);

  on(fn: (ev: EngineEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(ev: EngineEvent) {
    this.listeners.forEach((f) => f(ev));
  }

  async init() {
    if (this.ctx) {
      if (this.ctx instanceof AudioContext && this.ctx.state !== 'running') {
        await this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AudioCtx({ latencyHint: 'interactive' }));
    this.master = ctx.createGain();
    this.master.gain.value = this.pattern ? (this.pattern.level / 127) * 0.6 : 0.6;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -4;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.12;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.clip = ctx.createWaveShaper();
    this.clip.curve = softClip();
    this.master.connect(this.limiter);
    this.limiter.connect(this.clip);
    this.clip.connect(this.analyser);
    this.analyser.connect(ctx.destination);
    this.mfxIn = ctx.createGain();
    this.mfxOut = ctx.createGain();
    this.mfxOut.connect(this.master);
    this.strips = Array.from({ length: 16 }, () => this.makeStrip());
    if (this.pattern) this.applyPattern();
    if (ctx.state !== 'running') await ctx.resume();
  }

  makeStrip(): PartStrip {
    const ctx = this.ctx!;
    const st: PartStrip = {
      input: ctx.createGain(),
      ifxSlot: null,
      ifxType: -1,
      pan: ctx.createStereoPanner(),
      level: ctx.createGain(),
      direct: ctx.createGain(),
      send: ctx.createGain(),
      voices: new Set(),
    };
    st.pan.connect(st.level);
    st.level.connect(st.direct);
    st.level.connect(st.send);
    st.direct.connect(this.master);
    st.send.connect(this.mfxIn);
    st.send.gain.value = 0;
    st.input.connect(st.pan);
    return st;
  }

  setLibrary(lib: SampleLibrary) {
    this.lib = lib;
    this.bufferCache.clear();
  }

  invalidateSample(index: number) {
    this.bufferCache.delete(index);
  }

  setPattern(p: Pattern) {
    this.pattern = p;
    this.motion = Array.from({ length: 17 }, () => ({}));
    if (this.ctx) this.applyPattern();
  }

  pv(i: number, key: string): any {
    const m = this.motion[i];
    if (m && m[key] != null) return m[key];
    return (this.pattern!.part(i) as unknown as Record<string, any>)[key];
  }

  applyPattern() {
    for (let i = 0; i < 16; i++) this.updatePart(i);
    this.updateMFX(true);
  }

  updatePart(i: number) {
    if (!this.ctx || !this.pattern || !this.strips[i]) return;
    const st = this.strips[i];
    const t = this.ctx.currentTime;
    const tempo = this.pattern.tempo;
    const lvl = this.pv(i, 'level') as number;
    const pan = this.pv(i, 'pan') as number;
    st.level.gain.setTargetAtTime(Math.pow(lvl / 127, 1.6) * 1.1, t, 0.015);
    st.pan.pan.setTargetAtTime(clamp(pan / 63, -1, 1), t, 0.015);
    const ifxOn = this.pv(i, 'ifxOn') as boolean;
    const type = this.pv(i, 'ifxType') as number;
    const edit = this.pv(i, 'ifxEdit') as number;
    const want = ifxOn ? type : -1;
    if (want !== st.ifxType) {
      st.input.disconnect();
      if (st.ifxSlot) {
        const old = st.ifxSlot;
        setTimeout(() => old.dispose(), 400);
        st.ifxSlot = null;
      }
      if (want >= 0) {
        st.ifxSlot = makeIFX(this.ctx, want, edit, tempo);
        st.input.connect(st.ifxSlot.input);
        st.ifxSlot.output.connect(st.pan);
      } else {
        st.input.connect(st.pan);
      }
      st.ifxType = want;
    } else if (st.ifxSlot) {
      st.ifxSlot.set(edit, tempo);
    }
    this.updateRouting(i);
  }

  audible(i: number) {
    const p = this.pattern!.part(i);
    if (this.solo.size) return this.solo.has(i);
    return !p.mute;
  }

  updateRouting(i: number) {
    const st = this.strips[i];
    if (!st || !this.ctx) return;
    const t = this.ctx.currentTime;
    const toMfx = this.mfxActive && !!this.pv(i, 'mfxSend');
    st.direct.gain.setTargetAtTime(toMfx ? 0 : 1, t, 0.01);
    st.send.gain.setTargetAtTime(toMfx ? 1 : 0, t, 0.01);
  }

  updateMFX(rebuild = false) {
    if (!this.ctx || !this.pattern) return;
    const pat = this.pattern;
    const type = pat.mfxType;
    if (rebuild || !this.mfx || this.mfx.type !== type) {
      if (this.mfx) {
        this.mfxIn.disconnect();
        const old = this.mfx;
        setTimeout(() => old.dispose(), 400);
      }
      this.mfx = makeMFX(this.ctx, type, pat.tempo);
      this.mfxIn.connect(this.mfx.input);
      this.mfx.output.connect(this.mfxOut);
    }
    const x = this.mfxTouch ? this.mfxTouch.x : (this.motion[16]?.mfxX ?? pat.mfxX);
    const y = this.mfxTouch ? this.mfxTouch.y : (this.motion[16]?.mfxY ?? pat.mfxY);
    this.mfx.setXY(x, y, pat.tempo);
    const active = !!this.mfxTouch || pat.mfxHold || !!this.motion[16]?.pad;
    if (active !== this.mfxActive) {
      this.mfxActive = active;
      for (let i = 0; i < 16; i++) this.updateRouting(i);
    }
  }

  touchMFX(x: number | null, y?: number | null) {
    this.mfxTouch = x == null || y == null ? null : { x, y };
    if (x != null && y != null && this.pattern) {
      this.pattern.mfxX = x;
      this.pattern.mfxY = y;
    }
    this.updateMFX();
  }

  sampleBuffer(s: SampleEntry): SampleBufferInfo {
    const cached = this.bufferCache.get(s.index);
    if (cached) return cached;
    const pcm = samplePCM(s);
    const ch = pcm.channels.length;
    const ctx = this.ctx!;
    let buf: AudioBuffer;
    try {
      buf = ctx.createBuffer(ch, Math.max(1, pcm.frames), pcm.rate);
      for (let c = 0; c < ch; c++) {
        buf.copyToChannel(new Float32Array(pcm.channels[c]), c);
      }
    } catch {
      const ratio = ctx.sampleRate / pcm.rate;
      const n = Math.max(1, Math.floor(pcm.frames * ratio));
      buf = ctx.createBuffer(ch, n, ctx.sampleRate);
      for (let c = 0; c < ch; c++) {
        const src = pcm.channels[c];
        const d = buf.getChannelData(c);
        for (let k = 0; k < n; k++) {
          const x = k / ratio;
          const i0 = Math.floor(x);
          const f = x - i0;
          d[k] = (src[i0] || 0) * (1 - f) + (src[i0 + 1] || 0) * f;
        }
      }
    }
    const fb = s.fmt.blockAlign || 2 * ch;
    const dur = buf.duration;
    const frames = pcm.frames;
    const toSec = (bytes: number) => clamp(bytes / fb / frames, 0, 1) * dur;
    const info: SampleBufferInfo = {
      buf,
      start: toSec(s.start),
      loopStart: toSec(s.loopStart),
      end: Math.max(toSec(s.end + fb), toSec(s.start) + 0.001),
      gain: (s.volume / 65535) * (s.plus12 ? 4 : 1),
    };
    this.bufferCache.set(s.index, info);
    return info;
  }

  noise() {
    if (this.noiseBuf) return this.noiseBuf;
    const ctx = this.ctx!;
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (this.noiseBuf = b);
  }

  pulseWave(width: number) {
    const key = Math.round(width * 64);
    const cached = this._pw.get(key);
    if (cached) return cached;
    const N = 64;
    const re = new Float32Array(N);
    const im = new Float32Array(N);
    const w = key / 64;
    for (let n = 1; n < N; n++) {
      im[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * w) * Math.sin(n * Math.PI * w) * 2;
      re[n] = (2 / (n * Math.PI)) * Math.sin(2 * n * Math.PI * w) * 0.5;
    }
    const pw = this.ctx!.createPeriodicWave(re, im);
    this._pw.set(key, pw);
    return pw;
  }

  buildSource(i: number, note: number) {
    const ctx = this.ctx!;
    const osc = this.pattern!.part(i).osc;
    const edit = this.pv(i, 'oscEdit') as number;
    const sampleObj = osc >= 18 && this.lib ? this.lib.byIndex.get(osc) : undefined;
    const sampleTuneSemis = sampleObj ? ((sampleObj.tune || 0) * 24) / 63 : 0;
    const semis = note - 60 + (this.pv(i, 'pitch') as number) * (24 / 63) + sampleTuneSemis;
    if (osc >= 18) {
      const s = sampleObj;
      if (!s) return null;
      const info = this.sampleBuffer(s);
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = info.buf;
      src.playbackRate.value = Math.pow(2, semis / 12);
      g.gain.value = info.gain;
      src.connect(g);
      if (!s.oneShot) {
        src.loop = true;
        src.loopStart = info.loopStart;
        src.loopEnd = info.end;
      }
      const startAt = info.start + (edit / 127) * (info.end - info.start) * 0.95;
      const playLen = s.oneShot ? Math.max(0.001, info.end - startAt) : undefined;
      return {
        out: g,
        rateParams: [src.playbackRate],
        detuneParams: [src.detune],
        baseRate: Math.pow(2, semis / 12),
        freqParams: [] as [AudioParam, number][],
        freq: 0,
        start: (tt: number) => (playLen != null ? src.start(tt, startAt, playLen) : src.start(tt, startAt)),
        stop: (tt: number) => src.stop(tt),
        natural: playLen != null ? playLen / Math.pow(2, semis / 12) : Infinity,
      };
    }
    if (osc >= 16) return null;
    const freq = 440 * Math.pow(2, (semis + 60 - 69) / 12);
    const out = ctx.createGain();
    const oscs: (OscillatorNode | AudioBufferSourceNode)[] = [];
    const freqParams: [AudioParam, number][] = [];
    const detuneParams: AudioParam[] = [];
    const mk = (type: OscillatorType | 'pulse', f: number, det = 0, gain = 1) => {
      const o = ctx.createOscillator();
      if (type === 'pulse') o.setPeriodicWave(this.pulseWave(0.5 - (edit / 127) * 0.45));
      else o.type = type;
      o.frequency.value = f;
      o.detune.value = det;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g);
      g.connect(out);
      oscs.push(o);
      freqParams.push([o.frequency, f / freq]);
      detuneParams.push(o.detune);
      return o;
    };
    const kind: (OscillatorType | 'pulse')[] = ['sawtooth', 'pulse', 'triangle', 'sine'];
    if (osc <= 3) {
      mk(kind[osc], freq, 0, 0.5);
      if (osc === 0 && edit) mk('sawtooth', freq, edit * 0.4, 0.25);
      if (osc >= 2 && edit) mk('sine', freq * 2, 0, (edit / 127) * 0.3);
    } else if (osc <= 7) {
      const d = 4 + (edit / 127) * 40;
      const k: OscillatorType = kind[osc - 4] === 'pulse' ? 'square' : (kind[osc - 4] as OscillatorType);
      [-d, -d / 3, d / 3, d].forEach((dd) => mk(k, freq, dd, 0.2));
    } else if (osc <= 11) {
      const k: OscillatorType = kind[osc - 8] === 'pulse' ? 'square' : (kind[osc - 8] as OscillatorType);
      mk(k, freq, 0, 0.32);
      mk(k, freq * (1 + (edit / 127) * 4), 0, 0.28);
    } else {
      const src = ctx.createBufferSource();
      src.buffer = this.noise();
      src.loop = true;
      const f = ctx.createBiquadFilter();
      if (osc === 12) {
        f.type = 'highpass';
        f.frequency.value = expMap(edit / 127, 200, 12000);
      } else if (osc === 13) {
        f.type = 'lowpass';
        f.frequency.value = expMap(edit / 127, 200, 16000);
      } else if (osc === 14) {
        f.type = 'lowpass';
        f.frequency.value = freq * 4;
        src.playbackRate.value = 0.05 + (edit / 127) * 0.6;
      } else {
        f.type = 'bandpass';
        f.frequency.value = freq;
        f.Q.value = 5 + (edit / 127) * 60;
      }
      const g = ctx.createGain();
      g.gain.value = osc === 15 ? 3 : 0.4;
      src.connect(f);
      f.connect(g);
      g.connect(out);
      oscs.push(src);
      if (osc >= 14) freqParams.push([f.frequency, osc === 14 ? 4 : 1]);
    }
    return {
      out,
      rateParams: [] as AudioParam[],
      baseRate: 1,
      freqParams,
      detuneParams,
      freq,
      start: (tt: number) => oscs.forEach((o) => o.start(tt)),
      stop: (tt: number) =>
        oscs.forEach((o) => {
          try {
            o.stop(tt);
          } catch {}
        }),
      natural: Infinity,
    };
  }

  trigger(i: number, notes: number[], t: number, dur: number | null, vel = 100): VoiceHandle[] {
    if (!this.ctx || !this.pattern) return [];
    const p = this.pattern.part(i);
    const va = p.voiceAssign;
    const st = this.strips[i];
    if (!notes.length) return [];
    if (va <= 1) notes = [notes[0]];
    const choke = (k: number) => this.strips[k].voices.forEach((v) => this.releaseVoice(v, t, 0.012));
    if (va <= 1) choke(i);
    const alt = this.pattern;
    const pair = i === 12 ? 13 : i === 13 ? 12 : i === 14 ? 15 : i === 15 ? 14 : -1;
    if (pair >= 0 && ((i < 14 && alt.alt1314) || (i >= 14 && alt.alt1516))) {
      choke(pair);
      choke(i);
    }
    const voices: VoiceHandle[] = [];
    for (const note of notes) {
      const v = this.voice(i, note, t, dur, vel);
      if (v) {
        st.voices.add(v);
        voices.push(v);
      }
    }
    if (voices.length) this.emit({ type: 'trigger', part: i, time: t, vel });
    return voices;
  }

  voice(i: number, note: number, t: number, dur: number | null, vel: number): VoiceHandle | null {
    const ctx = this.ctx!;
    const st = this.strips[i];
    const src = this.buildSource(i, note);
    if (!src) return null;
    const pv = (k: string) => this.pv(i, k) as number;
    const glide = pv('glide');
    const prev = this.lastNote[i];
    if (glide > 0 && prev != null && prev !== note) {
      const gt = Math.pow(glide / 127, 2) * 1.2;
      const ratio = Math.pow(2, (prev - note) / 12);
      src.rateParams.forEach((pr) => {
        pr.setValueAtTime(src.baseRate * ratio, t);
        pr.exponentialRampToValueAtTime(src.baseRate, t + gt);
      });
      src.freqParams.forEach(([pr, m]) => {
        pr.setValueAtTime(src.freq * m * ratio, t);
        pr.exponentialRampToValueAtTime(src.freq * m, t + gt);
      });
    }
    this.lastNote[i] = note;

    const fk = filterKind(this.pattern!.part(i).filterType);
    let filter: BiquadFilterNode | null = null;
    let head: AudioNode = src.out;
    if (fk !== 'off') {
      filter = ctx.createBiquadFilter();
      filter.type = { lpf: 'lowpass', hpf: 'highpass', bpf: 'bandpass' }[fk] as BiquadFilterType;
      filter.frequency.value = cutoffHz(pv('cutoff'));
      filter.Q.value = 0.5 + Math.pow(pv('resonance') / 127, 2) * 22;
      src.out.connect(filter);
      head = filter;
    }
    const vca = ctx.createGain();
    const modAmp = ctx.createGain();
    const vpan = ctx.createStereoPanner();
    head.connect(vca);
    vca.connect(modAmp);
    modAmp.connect(vpan);
    vpan.connect(st.input);
    const peak = Math.pow(vel / 127, 1.4);
    const egOn = !!this.pv(i, 'egOn');
    const A = attackTime(pv('attack'));
    const dk = pv('decay');
    vca.gain.setValueAtTime(0, t);
    let end: number | undefined;
    if (egOn) {
      vca.gain.linearRampToValueAtTime(peak, t + A);
      if (dur != null) {
        const rel = releaseTime(dk);
        const off = Math.max(t + 0.005, t + dur);
        vca.gain.setValueAtTime(peak, Math.max(off, t + A));
        vca.gain.setTargetAtTime(0, Math.max(off, t + A), rel / 4);
        end = Math.max(off, t + A) + rel * 1.2;
      }
    } else {
      vca.gain.linearRampToValueAtTime(peak, t + Math.max(0.002, A));
      if (dk >= 127 && src.natural !== Infinity) {
        end = t + src.natural;
      } else if (dur != null) {
        const hold = dur * Math.pow(2, (dk - 64) / 16);
        vca.gain.setValueAtTime(peak, t + Math.max(0.004, hold));
        vca.gain.linearRampToValueAtTime(0, t + Math.max(0.004, hold) + 0.015);
        end = t + hold + 0.03;
      }
    }
    if (src.natural !== Infinity) end = Math.min(end ?? Infinity, t + src.natural + 0.02);
    if (filter) {
      const eg = pv('egInt');
      if (eg) {
        const cents = (eg / 63) * 6000;
        const fA = egOn ? A : 0.002;
        const fD = releaseTime(dk) * 0.6;
        filter.detune.setValueAtTime(0, t);
        filter.detune.linearRampToValueAtTime(cents, t + fA);
        filter.detune.setTargetAtTime(0, t + fA, fD / 3);
      }
    }
    const mods = this.buildMod(i, t, { filter, detuneParams: src.detuneParams, modAmp, vpan });
    const pb = this.pitchBendCents[i] || 0;
    if (pb && src.detuneParams?.length) {
      src.detuneParams.forEach((dp) => {
        try {
          dp.setValueAtTime(dp.value + pb, t);
        } catch {}
      });
    }
    src.start(t);
    const v: VoiceHandle = {
      part: i,
      src,
      vca,
      filter,
      modAmp,
      vpan,
      peak,
      mods,
      egOn,
      decay: dk,
      released: false,
      t0: t,
      end: end ?? Infinity,
      detuneParams: src.detuneParams,
    };
    if (end != null && end !== Infinity) this.scheduleStop(v, end);
    st.voices.add(v);
    return v;
  }

  buildMod(
    i: number,
    t: number,
    {
      filter,
      detuneParams,
      modAmp,
      vpan,
    }: {
      filter: BiquadFilterNode | null;
      detuneParams: AudioParam[];
      modAmp: GainNode;
      vpan: StereoPannerNode;
    }
  ): AudioNode[] {
    const depth = this.pv(i, 'modDepth') as number;
    if (!depth) return [];
    const m = MOD_TYPES[this.pattern!.part(i).modType];
    if (!m) return [];
    const ctx = this.ctx!;
    const speed = this.pv(i, 'modSpeed') as number;
    const tempo = this.pattern!.tempo;
    const d = depth / 127;
    let target: AudioParam[];
    let scale: number;
    if (m.dst === 'filter') {
      if (!filter) return [];
      target = [filter.detune];
      scale = 4800;
    } else if (m.dst === 'pitch') {
      target = detuneParams || [];
      scale = 1200;
    } else if (m.dst === 'osc') {
      target = detuneParams || [];
      scale = 60;
    } else if (m.dst === 'level') {
      target = [modAmp.gain];
      scale = 1;
    } else if (m.dst === 'pan') {
      target = [vpan.pan];
      scale = 1;
    } else {
      return [];
    }
    if (!target.length) return [];

    let hz: number;
    if (m.bpm) {
      const DIV = [16, 8, 4, 2, 1, 0.5, 0.25, 0.125, 0.0625];
      const beats = DIV[Math.min(DIV.length - 1, Math.floor((speed / 128) * DIV.length))];
      hz = tempo / 60 / beats;
    } else {
      hz = expMap(speed / 127, 0.05, 30);
    }
    const g = ctx.createGain();
    target.forEach((p) => g.connect(p));
    const nodes: AudioNode[] = [g];

    if (m.src === 'eg+' || m.src === 'eg-') {
      const c = ctx.createConstantSource();
      c.offset.value = 0;
      c.connect(g);
      c.start(t);
      nodes.push(c);
      const sign = m.src === 'eg+' ? 1 : -1;
      const len = 1 / hz;
      g.gain.value = scale * d * sign * (m.dst === 'level' ? -1 : 1);
      if (m.dst === 'level') {
        c.offset.setValueAtTime(0, t);
        c.offset.linearRampToValueAtTime(1, t + len);
      } else {
        c.offset.setValueAtTime(1, t);
        c.offset.setTargetAtTime(0, t, len / 3);
      }
    } else if (m.src === 'sh' || m.src === 'rnd') {
      const steps = 16;
      const n = Math.floor(ctx.sampleRate / hz) || 1;
      const big = ctx.createBuffer(1, n * steps, ctx.sampleRate);
      const bd = big.getChannelData(0);
      for (let s = 0; s < steps; s++) {
        const v = Math.random() * 2 - 1;
        for (let k = 0; k < n; k++) bd[s * n + k] = v;
      }
      const bs = ctx.createBufferSource();
      bs.buffer = big;
      bs.loop = true;
      bs.connect(g);
      bs.start(t);
      nodes.push(bs);
      g.gain.value = scale * d * (m.dst === 'level' ? 0.5 : 1);
      if (m.dst === 'level') {
        const c = ctx.createConstantSource();
        c.offset.value = -0.5 * d;
        c.connect(modAmp.gain);
        c.start(t);
        nodes.push(c);
      }
    } else {
      const o = ctx.createOscillator();
      o.type = (
        {
          tri: 'triangle',
          sawup: 'sawtooth',
          sawdn: 'sawtooth',
          squp: 'square',
          squdn: 'square',
        } as Record<string, OscillatorType>
      )[m.src];
      o.frequency.value = hz;
      o.connect(g);
      o.start(t);
      nodes.push(o);
      g.gain.value = scale * d * (m.src.endsWith('dn') ? -1 : 1) * (m.dst === 'level' ? 0.5 : 1);
      if (m.dst === 'level') {
        const c = ctx.createConstantSource();
        c.offset.value = -0.5 * d;
        c.connect(modAmp.gain);
        c.start(t);
        nodes.push(c);
      }
    }
    return nodes;
  }

  scheduleStop(v: VoiceHandle, end: number) {
    try {
      v.src.stop(end + 0.05);
    } catch {}
    v.mods.forEach((n) => {
      if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
        try {
          (n as OscillatorNode).stop(end + 0.05);
        } catch {}
      }
    });
    v.end = end;
    const ms = Math.max(0, (end - this.ctx!.currentTime) * 1000 + 200);
    clearTimeout(v.timer);
    v.timer = setTimeout(() => this.cleanup(v), ms);
  }

  cleanup(v: VoiceHandle) {
    this.strips[v.part]?.voices.delete(v);
    [v.vca, v.modAmp, v.vpan, v.filter, ...v.mods].forEach((n) => {
      try {
        n && n.disconnect();
      } catch {}
    });
  }

  releaseVoice(v: VoiceHandle, t = this.ctx!.currentTime, fast: number | null = null) {
    if (v.released && !fast) return;
    v.released = true;
    const g = v.vca.gain;
    const rel = fast ?? (v.egOn ? releaseTime(v.decay) : v.decay >= 127 ? Infinity : 0.03);
    if (rel === Infinity) return;
    if (t >= v.end) return;
    if (typeof g.cancelAndHoldAtTime === 'function') {
      try {
        g.cancelAndHoldAtTime(t);
      } catch {
        g.cancelScheduledValues(t);
      }
    } else {
      g.cancelScheduledValues(t);
      try {
        g.setValueAtTime(g.value, t);
      } catch {}
    }
    g.setTargetAtTime(0, t, Math.max(0.003, rel / 4));
    this.scheduleStop(v, Math.min(v.end, t + rel * 1.2 + 0.01));
  }

  setPitchBend(i: number, semitones: number) {
    if (i < 0 || i > 15) return;
    const prev = this.pitchBendCents[i] || 0;
    const next = clamp(semitones, -12, 12) * 100;
    const delta = next - prev;
    this.pitchBendCents[i] = next;
    if (!this.ctx || !delta) return;
    const st = this.strips[i];
    if (!st) return;
    const t = this.ctx.currentTime;
    st.voices.forEach((v) => {
      (v.detuneParams || []).forEach((dp) => {
        try {
          dp.setValueAtTime(dp.value + delta, t);
        } catch {}
      });
    });
  }

  noteOn(i: number, note = 60, vel = 100) {
    if (!this.ctx) return null;
    if (this.ctx instanceof AudioContext && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    const t = this.ctx.currentTime + 0.005;
    return this.trigger(i, [note], t, null, vel);
  }

  noteOff(voices: VoiceHandle[] | null | undefined) {
    (voices || []).forEach((v) => this.releaseVoice(v));
  }

  stepDur() {
    const tp = this.pattern!.tempo;
    const b = this.pattern!.beat;
    return 60 / tp / [4, 8, 3, 6][b];
  }

  start() {
    if (!this.ctx || !this.pattern || this.playing) return;
    this.playing = true;
    this.runId++;
    this.stepCounter = 0;
    this.nextTime = this.ctx.currentTime + 0.06;
    this.t0 = this.nextTime;
    this.motion = Array.from({ length: 17 }, () => ({}));
    this.timer = setInterval(() => this.schedule(), 20);
    this.schedule();
    this.emit({ type: 'transport', playing: true });
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.runId++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const t = this.ctx!.currentTime;
    this.strips.forEach((st) => st.voices.forEach((v) => this.releaseVoice(v, t, 0.03)));
    this.motion = Array.from({ length: 17 }, () => ({}));
    this.applyPattern();
    this.emit({ type: 'transport', playing: false });
  }

  partStep(i: number, n: number) {
    const p = this.pattern!.part(i);
    const L = p.lastStep;
    const len = this.pattern!.length;
    const idx = n % (L * len);
    return Math.floor(idx / L) * 16 + (idx % L);
  }

  nextPartStep(i: number, s: number) {
    const p = this.pattern!.part(i);
    const L = p.lastStep;
    const len = this.pattern!.length;
    let bar = Math.floor(s / 16);
    let k = (s % 16) + 1;
    if (k >= L) {
      k = 0;
      bar = (bar + 1) % len;
    }
    return bar * 16 + k;
  }

  noteSteps(i: number, s: number) {
    const p = this.pattern!.part(i);
    let total = 0;
    let cur = s;
    let guard = 0;
    while (guard++ < 64) {
      const st = p.step(cur);
      if (!st.tie) {
        total += Math.max(1, st.gate) / 96;
        break;
      }
      const nx = this.nextPartStep(i, cur);
      const ns = p.step(nx);
      total += 1;
      if (ns.on && !ns.trig) {
        cur = nx;
        continue;
      }
      break;
    }
    return total;
  }

  schedule() {
    const ctx = this.ctx!;
    const horizon = ctx.currentTime + 0.12;
    while (this.nextTime < horizon) {
      this.playTick(this.stepCounter, this.nextTime);
      this.nextTime += this.stepDur();
      this.stepCounter++;
    }
  }

  playTick(n: number, t: number) {
    const pat = this.pattern!;
    const sd = this.stepDur();
    const swing = pat.swing;
    const swingOff = n % 2 === 1 ? sd * (swing / 48) * 0.33 : 0;
    const tt = t + Math.max(0, swingOff);
    const patStep = n % (16 * pat.length);
    for (let slot = 0; slot < 24; slot++) {
      const m = pat.motion(slot);
      if (!m.part || !m.dest) continue;
      const pi = m.part - 1;
      const s = pi < 16 ? this.partStep(pi, n) : patStep;
      const val = m.values[s];
      if (val > 127) continue;
      if (pi < 16 && !pat.part(pi).motionMode) continue;
      this.applyMotion(pi, m.dest, val);
    }
    for (let i = 0; i < 16; i++) {
      const s = this.partStep(i, n);
      const st = pat.part(i).step(s);
      if (!st.trig) continue;
      if (!this.audible(i)) continue;
      const notes = st.notes.length ? st.notes : [60];
      this.trigger(i, notes, tt, this.noteSteps(i, s) * sd, st.velocity);
    }
    if (this.playing) {
      const delay = Math.max(0, (t - this.ctx!.currentTime) * 1000);
      const run = this.runId;
      setTimeout(() => {
        if (this.playing && this.runId === run) this.emit({ type: 'tick', n, patStep });
      }, delay);
    }
  }

  applyMotion(pi: number, dest: number, val: number) {
    const keys: Record<number, string> = {
      2: 'pitch', 3: 'glide', 4: 'oscEdit', 5: 'cutoff', 6: 'resonance',
      7: 'egInt', 8: 'modDepth', 9: 'modSpeed', 10: 'level', 11: 'pan',
      12: 'attack', 13: 'decay', 14: 'ifxEdit', 17: 'ifxOn', 18: 'mfxSend',
    };
    if (pi >= 16) {
      const m = (this.motion[16] = this.motion[16] || {});
      if (dest === 15) m.mfxX = val;
      else if (dest === 16) m.mfxY = val;
      else if (dest === 19) m.pad = val >= 64;
      this.updateMFX();
      return;
    }
    const key = keys[dest];
    if (!key) return;
    let v: number | boolean = val;
    if (key === 'pitch' || key === 'pan' || key === 'egInt') v = val - 64;
    if (key === 'ifxOn' || key === 'mfxSend') v = val >= 64;
    this.motion[pi][key] = v;
    if (['level', 'pan', 'ifxOn', 'ifxEdit', 'mfxSend'].includes(key)) this.updatePart(pi);
    if (key === 'cutoff' || key === 'resonance') {
      this.strips[pi].voices.forEach((vv) => {
        if (vv.filter) {
          const tt = this.ctx!.currentTime;
          if (key === 'cutoff') vv.filter.frequency.setTargetAtTime(cutoffHz(v as number), tt, 0.01);
          else vv.filter.Q.setTargetAtTime(0.5 + Math.pow((v as number) / 127, 2) * 22, tt, 0.01);
        }
      });
    }
  }

  async renderToWav(bars: number | null = null) {
    const pat = this.pattern!;
    const sd = this.stepDur();
    const steps = 16 * pat.length * (bars ? bars / pat.length : 1);
    const seconds = steps * sd + 3;
    const rate = 44100;
    const off = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
    const eng = new Engine();
    eng.lib = this.lib;
    eng.pattern = pat;
    eng.solo = new Set(this.solo);
    eng.ctx = off;
    eng.master = off.createGain();
    eng.master.gain.value = (pat.level / 127) * 0.6;
    eng.limiter = off.createDynamicsCompressor();
    eng.limiter.threshold.value = -4;
    eng.limiter.ratio.value = 12;
    const clip = off.createWaveShaper();
    clip.curve = softClip();
    eng.master.connect(eng.limiter);
    eng.limiter.connect(clip);
    clip.connect(off.destination);
    eng.mfxIn = off.createGain();
    eng.mfxOut = off.createGain();
    eng.mfxOut.connect(eng.master);
    eng.strips = Array.from({ length: 16 }, () => eng.makeStrip());
    eng.motion = Array.from({ length: 17 }, () => ({}));
    eng.applyPattern();
    eng.scheduleStop = (v, end) => {
      try {
        v.src.stop(end + 0.05);
      } catch {}
      v.mods.forEach((n) => {
        if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
          try {
            (n as OscillatorNode).stop(end + 0.05);
          } catch {}
        }
      });
      v.end = end;
    };
    eng.emit = () => {};
    for (let n = 0; n < steps; n++) eng.playTick(n, 0.05 + n * sd);
    const buf = await off.startRendering();
    return encodeWav(buf);
  }
}

function softClip() {
  const n = 4096;
  const c = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.abs(x) < 0.75 ? x : Math.sign(x) * (0.75 + 0.24 * Math.tanh((Math.abs(x) - 0.75) / 0.24));
  }
  return c;
}

export function encodeWav(buf: AudioBuffer): Blob {
  const ch = buf.numberOfChannels;
  const len = buf.length;
  const rate = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
  out.setUint16(22, ch, true); out.setUint32(24, rate, true);
  out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, len * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const raw = data[c][i];
      const s = Number.isFinite(raw) ? clamp(raw, -1, 1) : 0;
      out.setInt16(o, clamp(Math.round(s * 32767), -32768, 32767), true);
      o += 2;
    }
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
