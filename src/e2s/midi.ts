// Web MIDI API controller for USB MIDI keyboards & controllers (Chrome/Edge/Opera/Desktop).
// Supports playing the selected part chromatically on all channels OR triggering all 16 parts
// across MIDI channels 1-16, with velocity, sustain pedal (CC 64), pitch bend, and note recording.

import { VoiceHandle } from './engine';
import { noteName } from './formats';

export type MidiRouteMode = 'active' | 'channels';

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface MidiStateSnapshot {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  devices: MidiDeviceInfo[];
  selectedInputId: string;
  routeMode: MidiRouteMode;
  useVelocity: boolean;
  lastEvent: string;
  activeVoices: number;
}

interface RawMIDIInput {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  state: string;
  connection: string;
  onmidimessage: ((e: { data: Uint8Array | null }) => void) | null;
  open?: () => Promise<unknown>;
}

interface RawMIDIAccess {
  inputs: Map<string, RawMIDIInput>;
  onstatechange: ((e: unknown) => void) | null;
}

interface HeldVoice {
  part: number;
  ch: number;
  note: number;
  voices: VoiceHandle[] | null;
}

export interface MidiControllerOptions {
  getSelectedPart: () => number;
  ensureAudio: () => Promise<void> | void;
  onNoteOn: (partIdx: number, note: number, velocity: number, ch: number) => VoiceHandle[] | null;
  onNoteOff: (voices: VoiceHandle[] | null, partIdx: number, note: number) => void;
  onPitchBend: (partIdx: number, semitones: number) => void;
  onStateChange: (snapshot: MidiStateSnapshot) => void;
}

export class MidiController {
  private opts: MidiControllerOptions;
  private access: RawMIDIAccess | null = null;
  private boundInputs = new Map<string, RawMIDIInput>();
  private held = new Map<string, HeldVoice>();
  private sustained = new Map<number, HeldVoice[]>();
  private sustainDown = new Array<boolean>(16).fill(false);

  private supported: boolean;
  private connecting = false;
  private error: string | null = null;
  private selectedInputId = 'all';
  private routeMode: MidiRouteMode = 'active';
  private useVelocity = true;
  private lastEvent = '—';
  private disposed = false;

  constructor(opts: MidiControllerOptions) {
    this.opts = opts;
    this.supported =
      typeof navigator !== 'undefined' &&
      typeof (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess === 'function';
  }

  getSnapshot(): MidiStateSnapshot {
    const devices = this.listDevices();
    let activeVoices = this.held.size;
    for (const list of this.sustained.values()) activeVoices += list.length;
    return {
      supported: this.supported,
      connected: !!this.access,
      connecting: this.connecting,
      error: this.error,
      devices,
      selectedInputId: this.selectedInputId,
      routeMode: this.routeMode,
      useVelocity: this.useVelocity,
      lastEvent: this.lastEvent,
      activeVoices,
    };
  }

  private emit() {
    if (!this.disposed) this.opts.onStateChange(this.getSnapshot());
  }

  private listDevices(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const list: MidiDeviceInfo[] = [];
    this.access.inputs.forEach((inp) => {
      if (inp.state === 'connected') {
        list.push({
          id: inp.id,
          name: inp.name || 'USB MIDI Device',
          manufacturer: inp.manufacturer || '',
          state: inp.state,
        });
      }
    });
    return list;
  }

  async tryAutoConnect(): Promise<void> {
    if (!this.supported || this.access || this.connecting) return;
    try {
      const perms = navigator.permissions as unknown as {
        query?: (d: { name: string }) => Promise<{ state: string }>;
      };
      if (!perms?.query) return;
      const status = await perms.query({ name: 'midi' });
      if (status.state === 'granted' && !this.disposed) {
        await this.connect(false);
      }
    } catch {
      // Permissions API 'midi' query not supported on every browser; user clicks Connect instead.
    }
  }

  async connect(ensureAudio = true): Promise<boolean> {
    if (!this.supported) {
      this.error = 'Web MIDI requires Chrome, Edge, Opera, or a Chromium desktop app.';
      this.emit();
      return false;
    }
    if (ensureAudio) {
      try {
        await this.opts.ensureAudio();
      } catch {}
    }
    if (this.access) {
      this.refreshInputs();
      this.emit();
      return true;
    }
    this.connecting = true;
    this.error = null;
    this.emit();
    try {
      const req = (navigator as unknown as {
        requestMIDIAccess: (opts?: { sysex?: boolean }) => Promise<RawMIDIAccess>;
      }).requestMIDIAccess;
      const access = await req.call(navigator, { sysex: false });
      if (this.disposed) return false;
      this.access = access;
      access.onstatechange = () => {
        this.refreshInputs();
        this.emit();
      };
      this.refreshInputs();
      this.connecting = false;
      this.error = null;
      this.emit();
      return true;
    } catch (err: unknown) {
      this.connecting = false;
      const e = err as { name?: string; message?: string };
      if (e?.name === 'SecurityError') {
        this.error = 'MIDI blocked by browser security or iframe policy. Open directly in Chrome/Edge HTTPS or desktop.';
      } else if (e?.name === 'NotAllowedError') {
        this.error = 'MIDI permission denied. Allow MIDI devices in browser site settings.';
      } else {
        this.error = e?.message || 'Unable to access MIDI devices.';
      }
      this.emit();
      return false;
    }
  }

  private refreshInputs() {
    if (!this.access) return;
    const validIds = new Set<string>();
    this.access.inputs.forEach((inp) => {
      if (inp.state !== 'connected') return;
      validIds.add(inp.id);
      const shouldBind = this.selectedInputId === 'all' || this.selectedInputId === inp.id;
      if (shouldBind && !this.boundInputs.has(inp.id)) {
        this.bindInput(inp);
      } else if (!shouldBind && this.boundInputs.has(inp.id)) {
        inp.onmidimessage = null;
        this.boundInputs.delete(inp.id);
      }
    });
    for (const [id, inp] of [...this.boundInputs.entries()]) {
      if (!validIds.has(id)) {
        inp.onmidimessage = null;
        this.boundInputs.delete(id);
        this.releaseForPrefix(`${id}:`);
      }
    }
    if (this.selectedInputId !== 'all' && !validIds.has(this.selectedInputId)) {
      this.selectedInputId = 'all';
      this.refreshInputs();
    }
  }

  private bindInput(inp: RawMIDIInput) {
    inp.onmidimessage = (ev) => {
      if (ev.data && ev.data.length) this.handleMessage(inp.id, ev.data);
    };
    if (typeof inp.open === 'function' && inp.connection !== 'open') {
      inp.open().catch(() => {});
    }
    this.boundInputs.set(inp.id, inp);
  }

  setSelectedInput(id: string) {
    this.panic();
    this.selectedInputId = id || 'all';
    this.refreshInputs();
    this.emit();
  }

  setRouteMode(mode: MidiRouteMode) {
    if (this.routeMode === mode) return;
    this.panic();
    this.routeMode = mode;
    this.emit();
  }

  setUseVelocity(on: boolean) {
    this.useVelocity = on;
    this.emit();
  }

  private targetPart(ch: number): number {
    return this.routeMode === 'channels' ? ch : this.opts.getSelectedPart();
  }

  private handleMessage(inputId: string, data: Uint8Array) {
    const status = data[0];
    // Ignore MIDI realtime system messages (clock 0xF8, active sensing 0xFE, etc.)
    if (status >= 0xf0) return;

    const cmd = status & 0xf0;
    const ch = status & 0x0f;
    const d1 = data.length > 1 ? data[1] & 0x7f : 0;
    const d2 = data.length > 2 ? data[2] & 0x7f : 0;

    if (cmd === 0x90 && d2 > 0) {
      const part = this.targetPart(ch);
      const vel = this.useVelocity ? Math.max(1, d2) : 100;
      const key = `${inputId}:${ch}:${d1}`;
      const existing = this.held.get(key);
      if (existing) {
        this.opts.onNoteOff(existing.voices, existing.part, existing.note);
        this.held.delete(key);
      }
      const voices = this.opts.onNoteOn(part, d1, vel, ch);
      this.held.set(key, { part, ch, note: d1, voices });
      this.lastEvent = `CH ${String(ch + 1).padStart(2, '0')} · P${String(part + 1).padStart(2, '0')} · ${noteName(d1)} · V${vel}`;
      this.emit();
      return;
    }

    if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
      const key = `${inputId}:${ch}:${d1}`;
      const existing = this.held.get(key);
      if (!existing) return;
      this.held.delete(key);
      if (this.sustainDown[ch]) {
        const list = this.sustained.get(ch) || [];
        list.push(existing);
        this.sustained.set(ch, list);
      } else {
        this.opts.onNoteOff(existing.voices, existing.part, existing.note);
      }
      this.emit();
      return;
    }

    if (cmd === 0xb0) {
      if (d1 === 64) {
        const down = d2 >= 64;
        this.sustainDown[ch] = down;
        if (!down) {
          const list = this.sustained.get(ch);
          if (list?.length) {
            list.forEach((item) => this.opts.onNoteOff(item.voices, item.part, item.note));
            this.sustained.delete(ch);
          }
        }
        this.emit();
      } else if (d1 === 120 || d1 === 123) {
        this.releaseChannel(ch);
      }
      return;
    }

    if (cmd === 0xe0) {
      const raw14 = ((d2 << 7) | d1) - 8192;
      const semis = (raw14 / 8192) * 2;
      this.opts.onPitchBend(this.targetPart(ch), semis);
    }
  }

  private releaseChannel(ch: number) {
    for (const [k, item] of [...this.held.entries()]) {
      if (item.ch === ch) {
        this.opts.onNoteOff(item.voices, item.part, item.note);
        this.held.delete(k);
      }
    }
    const list = this.sustained.get(ch);
    if (list?.length) {
      list.forEach((item) => this.opts.onNoteOff(item.voices, item.part, item.note));
      this.sustained.delete(ch);
    }
    this.sustainDown[ch] = false;
    this.emit();
  }

  private releaseForPrefix(prefix: string) {
    for (const [k, item] of [...this.held.entries()]) {
      if (k.startsWith(prefix)) {
        this.opts.onNoteOff(item.voices, item.part, item.note);
        this.held.delete(k);
      }
    }
  }

  panic() {
    for (const item of this.held.values()) {
      this.opts.onNoteOff(item.voices, item.part, item.note);
    }
    this.held.clear();
    for (const list of this.sustained.values()) {
      list.forEach((item) => this.opts.onNoteOff(item.voices, item.part, item.note));
    }
    this.sustained.clear();
    this.sustainDown.fill(false);
    for (let i = 0; i < 16; i++) this.opts.onPitchBend(i, 0);
    this.emit();
  }

  dispose() {
    this.disposed = true;
    this.panic();
    for (const inp of this.boundInputs.values()) {
      inp.onmidimessage = null;
    }
    this.boundInputs.clear();
    if (this.access) {
      this.access.onstatechange = null;
      this.access = null;
    }
  }
}
