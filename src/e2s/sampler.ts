import * as F from './formats';
import { AudioFeatures, DrumModel } from './analyze';
import { Engine, VoiceHandle } from './engine';
import { createBank } from './bank';
import { createDefaultAllPattern, createDefaultSampleLibrary } from './defaults';
import { MidiController, MidiRouteMode, MidiStateSnapshot } from './midi';
import { createSampleEditor } from './sampleEdit';
import {
  USER_FIRST_SLOT,
  applyStarterBeatToPattern,
  extractSampleFeatures,
  planAutoPopulatePatterns,
  scoreKickSnareSimilarity,
  trainLibraryModel,
} from './populate';

export function mountSampler(root: HTMLElement): () => void {
  const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = root): T => {
    const found = r.querySelector(s);
    if (!found) throw new Error(`Missing element ${s}`);
    return found as T;
  };

  const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]): HTMLElement => {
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
  };

  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');

  const engine = new Engine();
  const S = {
    lib: null as F.SampleLibrary | null,
    libName: '',
    file: null as F.PatternFile | null,
    fileName: '',
    patIdx: 0,
    part: 0,
    mode: 'player' as 'player' | 'edit' | 'bank',
    selStep: null as { p: number; s: number } | null,
    padMode: 'trigger' as 'trigger' | 'seq' | 'keyboard',
    bar: 0,
    octave: 4,
    rec: false,
    sampleCat: -1,
    sampleQuery: '',
    sampleSel: null as number | null,
    clipboard: null as Uint8Array | null,
    autoStart: 1,
    autoBeat: false,
  };

  const pat = () => S.file!.patterns[S.patIdx];
  const part = () => pat().part(S.part);

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function toast(msg: string, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  let lcdTimer: ReturnType<typeof setTimeout> | undefined;
  function lcd(msg: string, hold = 1400) {
    $('#lcdMsg').textContent = msg;
    clearTimeout(lcdTimer);
    lcdTimer = setTimeout(() => {
      if (S.file) {
        $('#lcdMsg').textContent = `PART ${pad2(S.part + 1)} ${F.oscName(part().osc, S.lib).toUpperCase()}`;
      }
    }, hold);
  }

  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name, rel: 'noopener' }) as HTMLAnchorElement;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    setTimeout(() => a.remove(), 0);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function audio() {
    await engine.init();
  }

  const fileSafe = (s: string) => s.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_') || 'pattern';

  const sampleInfo = (osc: number) => {
    if (osc < 16) return { name: F.ANALOG_OSCS[osc], cat: 'Analog', s: undefined };
    if (osc < 18) return { name: F.ANALOG_OSCS[osc], cat: 'Audio In', s: undefined };
    const s = S.lib && S.lib.byIndex.get(osc);
    return s ? { name: s.name, cat: F.CATEGORIES[s.category] || 'User', s } : { name: `Empty ${osc + 1}`, cat: '—', s: undefined };
  };

  // ------------------------------------------------------------ knob component
  const knobs: { root: HTMLElement; draw: () => void }[] = [];
  function knob({
    label,
    min = 0,
    max = 127,
    get,
    set,
    fmt = (v: number) => String(v),
    center = null,
    small = false,
    step = 1,
    onchange,
  }: {
    label: string;
    min?: number;
    max?: number;
    get: () => number;
    set: (v: number) => void;
    fmt?: (v: number) => string | number;
    center?: number | null;
    small?: boolean;
    step?: number;
    onchange?: (v: number) => void;
  }) {
    const size = 42;
    const r = 16;
    const c = size / 2;
    const svg = `<svg viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${r + 3}" fill="#121316" stroke="#000" /><path class="trk" fill="none" stroke="#3a3d44" stroke-width="3" stroke-linecap="round"/><path class="arc" fill="none" stroke="var(--red)" stroke-width="3" stroke-linecap="round"/><circle cx="${c}" cy="${c}" r="${r - 3}" fill="url(#kg)" stroke="#0a0a0b"/><line class="ind" x1="${c}" y1="${c}" x2="${c}" y2="${c - r + 5}" stroke="#eee" stroke-width="2" stroke-linecap="round"/></svg>`;
    const rootEl = el(
      'div',
      {
        class: 'knob' + (small ? ' small' : ''),
        tabindex: 0,
        role: 'slider',
        'aria-label': label,
        'aria-valuemin': min,
        'aria-valuemax': max,
      },
      el('div', { html: svg }),
      el('div', { class: 'k-label', text: label }),
      el('div', { class: 'k-val' })
    );
    const arcP = rootEl.querySelector('.arc')!;
    const trk = rootEl.querySelector('.trk')!;
    const ind = rootEl.querySelector('.ind')!;
    const val = rootEl.querySelector('.k-val')!;
    const A0 = -135;
    const A1 = 135;
    const pt = (a: number, rr = r): [number, number] => {
      const t = ((a - 90) * Math.PI) / 180;
      return [c + rr * Math.cos(t), c + rr * Math.sin(t)];
    };
    const arc = (a: number, b: number) => {
      if (Math.abs(b - a) < 0.5) return '';
      const [x0, y0] = pt(a);
      const [x1, y1] = pt(b);
      return `M${x0} ${y0} A${r} ${r} 0 ${Math.abs(b - a) > 180 ? 1 : 0} 1 ${x1} ${y1}`;
    };
    trk.setAttribute('d', arc(A0, A1));
    const draw = () => {
      const v = get();
      const f = (v - min) / (max - min || 1);
      const a = A0 + f * (A1 - A0);
      const ca = center != null ? A0 + ((center - min) / (max - min)) * (A1 - A0) : A0;
      arcP.setAttribute('d', a >= ca ? arc(ca, a) : arc(a, ca));
      const [x, y] = pt(a, r - 6);
      ind.setAttribute('x2', String(x));
      ind.setAttribute('y2', String(y));
      val.textContent = String(fmt(v));
      rootEl.setAttribute('aria-valuenow', String(v));
      rootEl.setAttribute('aria-valuetext', String(fmt(v)));
    };
    const apply = (v: number) => {
      v = clamp(Math.round(v / step) * step, min, max);
      if (v === get()) return;
      set(v);
      draw();
      lcd(`${label.toUpperCase()} ${fmt(v)}`);
      onchange && onchange(v);
    };
    let startY: number | null = null;
    let startV = 0;
    rootEl.addEventListener('pointerdown', (e) => {
      rootEl.setPointerCapture(e.pointerId);
      startY = e.clientY;
      startV = get();
      rootEl.classList.add('active');
      e.preventDefault();
      lcd(`${label.toUpperCase()} ${fmt(get())}`);
    });
    rootEl.addEventListener('pointermove', (e) => {
      if (startY == null) return;
      const range = max - min;
      const sens = e.shiftKey ? 600 : 160;
      apply(startV + ((startY - e.clientY) / sens) * range);
    });
    const end = () => {
      startY = null;
      rootEl.classList.remove('active');
    };
    rootEl.addEventListener('pointerup', end);
    rootEl.addEventListener('pointercancel', end);
    rootEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        apply(get() + (e.deltaY < 0 ? 1 : -1) * step * (e.shiftKey ? 1 : Math.max(1, Math.round((max - min) / 64))));
      },
      { passive: false }
    );
    rootEl.addEventListener('dblclick', () => apply(center != null ? center : min + Math.round((max - min) / 2)));
    rootEl.addEventListener('keydown', (e) => {
      const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 } as Record<string, number>)[e.key];
      if (d) {
        e.preventDefault();
        apply(get() + d * step);
      }
    });
    const k = { root: rootEl, draw };
    knobs.push(k);
    draw();
    return rootEl;
  }

  function refreshKnobs() {
    knobs.forEach((k) => k.draw());
  }

  function select(options: readonly string[], get: () => number, set: (v: number) => void, label: string) {
    const s = el('select', { 'aria-label': label }) as HTMLSelectElement & { refresh?: () => void };
    options.forEach((o, i) => s.append(el('option', { value: i, text: o })));
    s.value = String(get());
    s.addEventListener('change', () => set(+s.value));
    s.refresh = () => (s.value = String(get()));
    return s;
  }

  function ledBtn(label: string, get: () => boolean, set: (v: boolean) => void) {
    const b = el('button', { class: 'led-btn', text: label, type: 'button' }) as HTMLButtonElement & { refresh?: () => void };
    b.refresh = () => b.classList.toggle('on', !!get());
    b.addEventListener('click', () => {
      set(!get());
      b.refresh!();
      lcd(`${label.toUpperCase()} ${get() ? 'ON' : 'OFF'}`);
    });
    b.refresh();
    return b;
  }

  const refreshers: { refresh: () => void }[] = [];
  const reg = <T extends { refresh?: () => void }>(x: T): T => {
    if (x.refresh) refreshers.push(x as { refresh: () => void });
    return x;
  };

  function buildPatParams() {
    const box = $('#patParams');
    box.innerHTML = '';
    box.append(
      knob({
        label: 'Tempo',
        min: 20,
        max: 300,
        step: 0.5,
        get: () => pat().tempo,
        set: (v) => (pat().tempo = v),
        fmt: (v) => v.toFixed(1),
        onchange: () => engine.updateMFX(),
      }),
      knob({ label: 'Swing', min: -48, max: 48, center: 0, get: () => pat().swing, set: (v) => (pat().swing = v) }),
      knob({
        label: 'Level',
        get: () => pat().level,
        set: (v) => (pat().level = v),
        onchange: (v) => engine.master && (engine.master.gain.value = (v / 127) * 0.6),
      })
    );
    const f = (label: string, ctl: HTMLElement) => el('div', { class: 'field' }, el('span', { class: 'label', text: label }), ctl);
    box.append(
      f('Length', reg(select(['1 bar', '2 bars', '3 bars', '4 bars'], () => pat().length - 1, (v) => { pat().length = v + 1; renderGrid(); renderBarSel(); }, 'Length'))),
      f('Beat', reg(select(F.BEATS, () => pat().beat, (v) => (pat().beat = v), 'Beat'))),
      f('Key', reg(select(F.KEYS, () => pat().key, (v) => { pat().key = v; renderPads(); }, 'Key'))),
      f('Scale', reg(select(F.SCALES.map((s) => s[0]), () => pat().scale, (v) => { pat().scale = v; renderPads(); }, 'Scale'))),
      f('Alternate', el('div', { class: 'row' }, reg(ledBtn('13-14', () => pat().alt1314, (v) => (pat().alt1314 = v))), reg(ledBtn('15-16', () => pat().alt1516, (v) => (pat().alt1516 = v)))))
    );
  }

  function buildPartEdit() {
    const box = $('#knobGroups');
    box.innerHTML = '';
    const P = () => part();
    const upd = () => engine.updatePart(S.part);
    const g = (title: string, ...items: HTMLElement[]) =>
      el('div', { class: 'kgroup' }, el('span', { class: 'label', text: title }), el('div', { class: 'kgroup-body' }, items));
    const maxOsc = S.lib ? Math.max(420, ...S.lib.samples.map((s) => s.index)) : 420;
    const filtSeg = el('div', { class: 'mini-seg' }) as HTMLDivElement & { refresh?: () => void };
    (['off', 'lpf', 'hpf', 'bpf'] as const).forEach((k) =>
      filtSeg.append(
        el('button', {
          'data-k': k,
          text: k.toUpperCase(),
          type: 'button',
          onclick: () => {
            P().filterType = F.FILTER_CODE[k];
            filtSeg.refresh!();
            lcd(`FILTER ${k.toUpperCase()}`);
          },
        })
      )
    );
    filtSeg.refresh = () => {
      const k = F.filterKind(P().filterType);
      filtSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.k === k));
    };
    const vaSel = reg(select(F.VOICE_ASSIGN, () => P().voiceAssign, (v) => (P().voiceAssign = v), 'Voice assign'));
    const modSel = reg(select(F.MOD_TYPES.map((m) => m.name), () => P().modType, (v) => (P().modType = v), 'Modulation type'));
    const ifxSel = reg(select(F.IFX_TYPES, () => P().ifxType, (v) => { P().ifxType = v; upd(); }, 'Insert FX type'));
    const lastSel = reg(select(Array.from({ length: 16 }, (_, i) => `Last step ${i + 1}`), () => P().lastStep - 1, (v) => { P().lastStep = v + 1; renderGrid(); }, 'Last step'));
    box.append(
      g(
        'Oscillator',
        knob({
          label: 'Sample',
          min: 0,
          max: maxOsc,
          get: () => P().osc,
          set: (v) => (P().osc = v),
          fmt: (v) => pad3(v + 1),
          onchange: () => {
            renderPartHead();
            renderRowNames();
            renderSamples(false);
          },
        }),
        knob({ label: 'Edit', get: () => P().oscEdit, set: (v) => (P().oscEdit = v) }),
        knob({ label: 'Pitch', min: -63, max: 63, center: 0, get: () => P().pitch, set: (v) => (P().pitch = v) }),
        knob({ label: 'Glide', get: () => P().glide, set: (v) => (P().glide = v) })
      ),
      g(
        'Filter',
        el('div', { class: 'kcol' }, reg(filtSeg)),
        knob({ label: 'Cutoff', get: () => P().cutoff, set: (v) => (P().cutoff = v) }),
        knob({ label: 'Reso', get: () => P().resonance, set: (v) => (P().resonance = v) }),
        knob({ label: 'EG Int', min: -63, max: 63, center: 0, get: () => P().egInt, set: (v) => (P().egInt = v) })
      ),
      g(
        'Modulation',
        el('div', { class: 'kcol' }, modSel),
        knob({ label: 'Speed', get: () => P().modSpeed, set: (v) => (P().modSpeed = v) }),
        knob({ label: 'Depth', get: () => P().modDepth, set: (v) => (P().modDepth = v) })
      ),
      g(
        'Amp / EG',
        knob({ label: 'Level', get: () => P().level, set: (v) => (P().level = v), onchange: upd }),
        knob({
          label: 'Pan',
          min: -63,
          max: 63,
          center: 0,
          get: () => P().pan,
          set: (v) => (P().pan = v),
          fmt: (v) => (v === 0 ? 'C' : v < 0 ? `L${-v}` : `R${v}`),
          onchange: upd,
        }),
        knob({ label: 'Attack', get: () => P().attack, set: (v) => (P().attack = v) }),
        knob({ label: 'Decay', get: () => P().decay, set: (v) => (P().decay = v), fmt: (v) => (v === 127 && !P().egOn ? 'FULL' : v) }),
        el('div', { class: 'kcol' }, reg(ledBtn('Amp EG', () => P().egOn, (v) => (P().egOn = v))))
      ),
      g(
        'Insert FX',
        el('div', { class: 'kcol' }, ifxSel, reg(ledBtn('IFX on', () => P().ifxOn, (v) => { P().ifxOn = v; upd(); }))),
        knob({ label: 'Edit', get: () => P().ifxEdit, set: (v) => (P().ifxEdit = v), onchange: upd })
      ),
      g(
        'Part',
        el(
          'div',
          { class: 'kcol' },
          vaSel,
          lastSel,
          el(
            'div',
            { class: 'row' },
            reg(ledBtn('MFX send', () => P().mfxSend, (v) => { P().mfxSend = v; upd(); })),
            reg(ledBtn('Mute', () => P().mute, (v) => { P().mute = v; renderRowStates(); }))
          )
        )
      )
    );
    renderPartHead();
  }

  function renderPartHead() {
    const p = part();
    const info = sampleInfo(p.osc);
    $('#partBadge').textContent = pad2(S.part + 1);
    $('#partOscName').textContent = info.name;
    const extra = info.s
      ? ` · ${info.s.oneShot ? 'one-shot' : 'loop'} · ${info.s.stereo ? 'stereo' : 'mono'} · ${(info.s.fmt.rate / 1000).toFixed(1)} kHz`
      : '';
    $('#partOscMeta').textContent = `${info.cat} · #${pad3(p.osc + 1)}${extra}`;
  }

  function refreshAll() {
    refreshKnobs();
    refreshers.forEach((r) => r.refresh());
    renderPartHead();
  }

  // ------------------------------------------------------------ grid
  let cells: HTMLElement[][] = [];
  let rowHeads: HTMLElement[] = [];
  let playheadEl: HTMLElement;

  function buildGrid() {
    const g = $('#grid');
    g.innerHTML = '';
    cells = [];
    rowHeads = [];
    g.append(el('div', { class: 'ghead' }));
    for (let s = 0; s < 64; s++) {
      g.append(
        el('div', {
          class: 'ghead' + (s % 16 === 0 ? ' bar' : ''),
          text: s % 16 === 0 ? `B${s / 16 + 1}` : s % 4 === 0 ? String((s % 16) + 1) : '',
        })
      );
    }
    for (let i = 0; i < 16; i++) {
      const mute = el('button', {
        class: 'ms m',
        type: 'button',
        text: 'M',
        title: 'Mute',
        'aria-label': `Mute part ${i + 1}`,
        onclick: (e: Event) => {
          e.stopPropagation();
          const p = pat().part(i);
          p.mute = !p.mute;
          renderRowStates();
          refreshers.forEach((r) => r.refresh());
        },
      });
      const solo = el('button', {
        class: 'ms s',
        type: 'button',
        text: 'S',
        title: 'Solo',
        'aria-label': `Solo part ${i + 1}`,
        onclick: (e: Event) => {
          e.stopPropagation();
          engine.solo.has(i) ? engine.solo.delete(i) : engine.solo.add(i);
          renderRowStates();
        },
      });
      const h = el(
        'div',
        { class: 'rowh', onclick: () => selectPart(i) },
        el('span', { class: 'rnum', text: pad2(i + 1) }),
        el('span', { class: 'rled' }),
        el('span', { class: 'rname' }),
        mute,
        solo
      );
      g.append(h);
      rowHeads.push(h);
      const row: HTMLElement[] = [];
      for (let s = 0; s < 64; s++) {
        const c = el('div', { class: 'cell', 'data-p': i, 'data-s': s });
        g.append(c);
        row.push(c);
      }
      cells.push(row);
    }
    playheadEl = el('div', { class: 'playhead' });
    g.append(playheadEl);
    g.addEventListener('click', onCellClick);
    g.addEventListener('contextmenu', (e) => {
      const c = (e.target as Element).closest('.cell') as HTMLElement | null;
      if (!c) return;
      e.preventDefault();
      inspect(+c.dataset.p!, +c.dataset.s!);
    });
  }

  function renderRowNames() {
    rowHeads.forEach((h, i) => (h.querySelector('.rname')!.textContent = sampleInfo(pat().part(i).osc).name));
  }

  function renderRowStates() {
    rowHeads.forEach((h, i) => {
      const p = pat().part(i);
      h.classList.toggle('sel', i === S.part);
      h.classList.toggle('muted', p.mute || (engine.solo.size > 0 && !engine.solo.has(i)));
      h.querySelector('.m')!.classList.toggle('on', p.mute);
      h.querySelector('.s')!.classList.toggle('on', engine.solo.has(i));
    });
  }

  function renderRow(i: number) {
    const p = pat().part(i);
    const len = pat().length;
    const L = p.lastStep;
    for (let s = 0; s < 64; s++) {
      const st = p.step(s);
      const c = cells[i][s];
      const inStep = s % 16;
      let cls = 'cell';
      if (inStep % 4 === 0) cls += ' beat';
      if (Math.floor(s / 16) >= len) cls += ' dimbar';
      if (inStep >= L) cls += ' past';
      if (st.trig) {
        cls += ' trig';
        if (st.velocity < 70) cls += ' lowvel';
        if (st.notes.length > 1) cls += ' chord';
      } else if (st.on) cls += ' tie';
      if (st.on && st.tie && s < 63 && p.step(s + 1).on && !p.step(s + 1).trig) cls += ' tie-out';
      if (S.selStep && S.selStep.p === i && S.selStep.s === s) cls += ' selc';
      c.className = cls;
      c.innerHTML = st.trig && !st.tie ? `<div class="gate" style="width:${Math.min(100, (st.gate / 96) * 100)}%"></div>` : '';
      c.title = st.on
        ? `Part ${i + 1} step ${s + 1}: ${st.notes.map(F.noteName).join(' ') || '—'} · vel ${st.velocity} · gate ${st.tie ? 'TIE' : st.gate}`
        : '';
    }
  }

  function renderGrid() {
    for (let i = 0; i < 16; i++) renderRow(i);
    renderRowNames();
    renderRowStates();
  }

  function addNote(p: F.Part, s: number, note: number | null = null) {
    const st = p.step(s);
    st.clear();
    st.on = true;
    st.trig = true;
    st.gate = 72;
    st.velocity = 100;
    st.setNote(0, note != null ? note : p.osc < 18 ? 60 + pat().key : 60);
  }

  function removeNote(p: F.Part, s: number) {
    let cur = s;
    let guard = 0;
    const first = p.step(cur);
    const wasTie = first.tie;
    first.clear();
    if (!wasTie) return;
    while (guard++ < 63) {
      cur = (cur + 1) % 64;
      const st = p.step(cur);
      if (st.on && !st.trig) {
        const t = st.tie;
        st.clear();
        if (!t) break;
      } else break;
    }
  }

  function onCellClick(e: MouseEvent) {
    const c = (e.target as Element).closest('.cell') as HTMLElement | null;
    if (!c) return;
    const i = +c.dataset.p!;
    const s = +c.dataset.s!;
    const p = pat().part(i);
    if (e.shiftKey || e.altKey) {
      inspect(i, s);
      return;
    }
    const st = p.step(s);
    if (st.trig) removeNote(p, s);
    else if (st.on) {
      inspect(i, s);
      return;
    } else {
      addNote(p, s);
      audio()
        .then(() => engine.noteOn(i, p.step(s).notes[0] ?? 60, 100))
        .then((v) => setTimeout(() => engine.noteOff(v), 180));
    }
    if (i !== S.part) selectPart(i, false);
    S.selStep = { p: i, s };
    renderRow(i);
    renderStep();
    renderPads();
  }

  function inspect(i: number, s: number) {
    const prev = S.selStep;
    S.selStep = { p: i, s };
    if (prev) renderRow(prev.p);
    if (i !== S.part) selectPart(i, false);
    renderRow(i);
    renderStep();
    showTab('step');
  }

  function renderStep() {
    const box = $('#tab-step');
    box.innerHTML = '';
    if (!S.selStep) {
      box.append(
        el('h3', { text: 'Step inspector' }),
        el('p', { text: 'Shift-click (or right-click) any step in the grid to edit its gate, velocity and the four note slots. Plain clicks add and remove notes.' })
      );
      renderPartSummary(box);
      return;
    }
    const { p: i, s } = S.selStep;
    const P = pat().part(i);
    const st = P.step(s);
    box.append(
      el('h3', { text: `Part ${pad2(i + 1)} · Step ${s + 1}` }),
      el('p', { text: `Bar ${Math.floor(s / 16) + 1}, step ${(s % 16) + 1} · ${sampleInfo(P.osc).name}` })
    );
    const status = el(
      'div',
      { class: 'row' },
      el('button', {
        class: 'btn sm' + (st.trig ? ' on' : ''),
        type: 'button',
        text: st.trig ? 'Note on' : st.on ? 'Tie continuation' : 'Empty',
        onclick: () => {
          if (st.trig) removeNote(P, s);
          else addNote(P, s);
          renderRow(i);
          renderStep();
        },
      }),
      el('button', {
        class: 'btn sm',
        type: 'button',
        text: 'Audition',
        onclick: async () => {
          await audio();
          engine.trigger(
            i,
            st.notes.length ? st.notes : [60],
            engine.ctx!.currentTime + 0.01,
            engine.noteSteps(i, s) * engine.stepDur(),
            st.velocity
          );
        },
      })
    );
    box.append(status);
    if (st.on) {
      const range = (
        label: string,
        min: number,
        max: number,
        get: () => number,
        set: (v: number) => void,
        fmt: (v: number) => string | number = (v) => v
      ) => {
        const out = el('span', { text: fmt(get()) });
        const r = el('input', { type: 'range', min, max, value: get(), 'aria-label': label }) as HTMLInputElement;
        r.addEventListener('input', () => {
          set(+r.value);
          out.textContent = String(fmt(+r.value));
          renderRow(i);
        });
        return el('div', { class: 'range-row' }, el('span', { class: 'label', text: label }), r, out);
      };
      box.append(el('h4', { text: 'Gate & velocity' }));
      box.append(range('Gate', 0, 97, () => (st.tie ? 97 : st.gate), (v) => (st.gate = v >= 97 ? 127 : v), (v) => (v >= 97 ? 'TIE' : `${v}`)));
      box.append(range('Velocity', 1, 127, () => st.velocity, (v) => (st.velocity = v)));
      box.append(el('h4', { text: 'Notes (chord slots)' }));
      const row = el('div', { class: 'notes-row' });
      for (let k = 0; k < 4; k++) {
        const sel = el('select', { 'aria-label': `Note slot ${k + 1}` }) as HTMLSelectElement;
        sel.append(el('option', { value: '', text: '—' }));
        for (let n = 0; n < 128; n++) sel.append(el('option', { value: n, text: `${F.noteName(n)}` }));
        const v = st.d[st.o + 4 + k];
        sel.value = v ? String(v - 1) : '';
        sel.addEventListener('change', () => {
          st.setNote(k, sel.value === '' ? null : +sel.value);
          renderRow(i);
        });
        row.append(sel);
      }
      box.append(row, el('p', { text: 'C4 plays a sample at its original pitch. Mono voice-assign parts only use the first slot.' }));
    }
    renderPartSummary(box);
  }

  function renderPartSummary(box: HTMLElement) {
    const P = part();
    box.append(el('h4', { text: `Part ${pad2(S.part + 1)} details` }));
    const kv = el('dl', { class: 'kv' });
    const add = (k: string, v: string | number) => kv.append(el('dt', { text: k }), el('dd', { text: String(v) }));
    let notes = 0;
    for (let s = 0; s < 64; s++) if (P.step(s).trig) notes++;
    add('Oscillator', `${pad3(P.osc + 1)} ${sampleInfo(P.osc).name}`);
    add('Notes', notes);
    add('Voice assign', F.VOICE_ASSIGN[P.voiceAssign]);
    add('Last step', P.lastStep);
    add('Mod', F.MOD_TYPES[P.modType].name);
    add('IFX', `${F.IFX_TYPES[P.ifxType]} ${P.ifxOn ? 'on' : 'off'}`);
    add('Groove', P.grooveDepth ? `${F.GROOVE_TYPES[P.grooveType] || P.grooveType} / ${P.grooveDepth}` : 'off');
    const motions: (string | number)[] = [];
    for (let k = 0; k < 24; k++) {
      const m = pat().motion(k);
      if (m.part === S.part + 1 && m.dest) motions.push(F.MOTION_DEST[m.dest] || m.dest);
    }
    add('Motion seq', motions.join(', ') || 'none');
    box.append(kv);
  }

  function scaleNotes() {
    const [, iv] = F.SCALES[pat().scale] || F.SCALES[0];
    const rootNote = 12 * (S.octave + 1) + pat().key;
    const out: number[] = [];
    for (let k = 0; out.length < 16; k++) out.push(rootNote + 12 * Math.floor(k / iv.length) + iv[k % iv.length]);
    return out;
  }

  let padEls: HTMLElement[] = [];
  function renderBarSel() {
    const b = $('#barSel');
    b.innerHTML = '';
    for (let k = 0; k < pat().length; k++) {
      b.append(
        el('button', {
          type: 'button',
          class: k === S.bar ? 'on' : '',
          text: `Bar ${k + 1}`,
          onclick: () => {
            S.bar = k;
            renderBarSel();
            renderPads();
          },
        })
      );
    }
    if (S.bar >= pat().length) {
      S.bar = 0;
      renderBarSel();
    }
    b.hidden = S.padMode !== 'seq';
    $('#octSel').hidden = S.padMode !== 'keyboard';
    $('#octVal').textContent = `${F.KEYS[pat().key]}${S.octave}`;
  }

  function renderPads() {
    const box = $('#pads');
    if (!padEls.length) {
      for (let k = 0; k < 16; k++) {
        const p = el(
          'div',
          { class: 'pad', tabindex: 0, role: 'button' },
          el('span', { class: 'pn' }),
          el('span', { class: 'pl' })
        );
        p.addEventListener('pointerdown', (e) => padDown(k, e));
        p.addEventListener('pointerup', () => padUp(k));
        p.addEventListener('pointerleave', () => padUp(k));
        p.addEventListener('pointercancel', () => padUp(k));
        box.append(p);
        padEls.push(p);
      }
    }
    const notes = scaleNotes();
    padEls.forEach((p, k) => {
      let n = '';
      let l = '';
      let on = false;
      let cur = false;
      let rootNote = false;
      if (S.padMode === 'trigger') {
        n = pad2(k + 1);
        l = sampleInfo(pat().part(k).osc).name;
        cur = k === S.part;
      } else if (S.padMode === 'seq') {
        const s = S.bar * 16 + k;
        const st = part().step(s);
        n = String(k + 1);
        l = st.trig ? st.notes.map(F.noteName).join(' ') : st.on ? 'tie' : '';
        on = st.on;
        cur = !!(S.selStep && S.selStep.p === S.part && S.selStep.s === s);
      } else {
        n = F.noteName(notes[k]);
        l = '';
        rootNote = notes[k] % 12 === pat().key;
      }
      p.className = 'pad' + (on ? ' on' : '') + (cur ? ' cur' : '') + (rootNote ? ' root' : '');
      p.querySelector('.pn')!.textContent = n;
      p.querySelector('.pl')!.textContent = l;
      p.setAttribute('aria-label', S.padMode === 'trigger' ? `Part ${k + 1} ${l}` : S.padMode === 'seq' ? `Step ${k + 1}` : `Note ${n}`);
    });
  }

  const held = new Map<number, { voices: VoiceHandle[] | null; i: number; note: number; t: number }>();
  async function padDown(k: number, e?: Event) {
    if (e) e.preventDefault();
    await audio();
    const pe = padEls[k];
    pe?.classList.add('down');
    if (S.padMode === 'seq') {
      const s = S.bar * 16 + k;
      const P = part();
      if (P.step(s).trig) removeNote(P, s);
      else if (!P.step(s).on) addNote(P, s);
      S.selStep = { p: S.part, s };
      renderRow(S.part);
      renderPads();
      renderStep();
      return;
    }
    const i = S.padMode === 'trigger' ? k : S.part;
    const note = S.padMode === 'trigger' ? 60 : scaleNotes()[k];
    if (S.padMode === 'trigger' && k !== S.part) selectPart(k, false);
    const vel = 100;
    held.set(k, { voices: engine.noteOn(i, note, vel), i, note, t: engine.ctx!.currentTime });
    if (S.rec && engine.playing) recordNote(i, note, vel);
  }

  function padUp(k: number) {
    padEls[k]?.classList.remove('down');
    const h = held.get(k);
    if (!h) return;
    held.delete(k);
    engine.noteOff(h.voices);
  }

  function recordNote(i: number, note: number, vel: number) {
    const sd = engine.stepDur();
    const tick = Math.round((engine.ctx!.currentTime - engine.t0) / sd);
    const s = engine.partStep(i, Math.max(0, tick));
    const P = pat().part(i);
    const st = P.step(s);
    if (st.trig && P.voiceAssign >= 2) {
      const ns = st.notes;
      if (!ns.includes(note) && ns.length < 4) st.setNote(ns.length, note);
    } else {
      addNote(P, s, note);
      P.step(s).velocity = vel;
    }
    renderRow(i);
    if (S.padMode === 'seq' && i === S.part) renderPads();
    if (S.selStep && S.selStep.p === i && S.selStep.s === s) renderStep();
    lcd(`REC P${pad2(i + 1)} S${s + 1} ${F.noteName(note)}`);
  }

  function recordStepNote(i: number, note: number, vel: number) {
    const patTotalSteps = pat().length * 16;
    const s = S.selStep && S.selStep.p === i ? clamp(S.selStep.s, 0, patTotalSteps - 1) : 0;
    const P = pat().part(i);
    addNote(P, s, note);
    P.step(s).velocity = vel;
    const nextStep = (s + 1) % patTotalSteps;
    S.selStep = { p: i, s: nextStep };
    renderRow(i);
    if (S.padMode === 'seq' && i === S.part) renderPads();
    if (!$('#tab-step').hidden) renderStep();
    lcd(`STEP REC P${pad2(i + 1)} S${s + 1} ${F.noteName(note)}`);
  }

  function selectPart(i: number, rerenderStep = true) {
    S.part = i;
    refreshAll();
    renderRowStates();
    renderPads();
    lcd(`PART ${pad2(i + 1)} ${F.oscName(part().osc, S.lib).toUpperCase()}`, 1);
    if (rerenderStep) {
      if (S.selStep && S.selStep.p !== i) {
        const prev = S.selStep.p;
        S.selStep = null;
        renderRow(prev);
      }
      renderStep();
    }
    renderSamples(false);
  }

  function buildPatSelect() {
    const sel = $('#patSelect') as HTMLSelectElement;
    sel.innerHTML = '';
    S.file!.patterns.forEach((p, k) =>
      sel.append(el('option', { value: k, text: `${pad3(k + 1)} ${p.name || 'Init Pattern'}${p.isEmpty ? '' : '  ●'}` }))
    );
    sel.value = String(S.patIdx);
  }

  function loadPattern(k: number) {
    S.patIdx = clamp(k, 0, 249);
    S.selStep = null;
    ($('#patSelect') as HTMLSelectElement).value = String(S.patIdx);
    engine.setPattern(pat());
    $('#lcdPatNum').textContent = pad3(S.patIdx + 1);
    $('#lcdPatName').textContent = pat().name || 'Init Pattern';
    ($('#mfxType') as HTMLSelectElement).value = String(pat().mfxType);
    $('#mfxHold').classList.toggle('on', pat().mfxHold);
    placeXY(pat().mfxX, pat().mfxY);
    refreshAll();
    renderGrid();
    renderBarSel();
    renderPads();
    renderStep();
    renderPatterns();
    if (engine.master) engine.master.gain.value = (pat().level / 127) * 0.6;
  }

  function placeXY(x: number, y: number) {
    const d = $('#xyDot');
    d.style.left = `calc(11px + (100% - 22px) * ${x / 127})`;
    d.style.top = `calc(11px + (100% - 22px) * ${1 - y / 127})`;
  }

  function buildXY() {
    const pad = $('#xyPad');
    const typeSel = $('#mfxType') as HTMLSelectElement;
    typeSel.innerHTML = '';
    F.MFX_TYPES.forEach((n, k) => typeSel.append(el('option', { value: k, text: `${pad2(k + 1)} ${n}` })));
    typeSel.addEventListener('change', () => {
      pat().mfxType = +typeSel.value;
      engine.updateMFX(true);
      lcd(`MFX ${F.MFX_TYPES[+typeSel.value].toUpperCase()}`);
    });
    $('#mfxHold').addEventListener('click', () => {
      pat().mfxHold = !pat().mfxHold;
      $('#mfxHold').classList.toggle('on', pat().mfxHold);
      pad.classList.toggle('active', pat().mfxHold);
      engine.updateMFX();
    });
    let down = false;
    const pos = (e: PointerEvent): [number, number] => {
      const r = pad.getBoundingClientRect();
      return [
        Math.round(clamp((e.clientX - r.left - 11) / (r.width - 22), 0, 1) * 127),
        Math.round(clamp(1 - (e.clientY - r.top - 11) / (r.height - 22), 0, 1) * 127),
      ];
    };
    pad.addEventListener('pointerdown', async (e) => {
      await audio();
      down = true;
      pad.setPointerCapture(e.pointerId);
      pad.classList.add('active');
      const [x, y] = pos(e);
      placeXY(x, y);
      engine.touchMFX(x, y);
      lcd(`MFX X${x} Y${y}`);
    });
    pad.addEventListener('pointermove', (e) => {
      if (!down) return;
      const [x, y] = pos(e);
      placeXY(x, y);
      engine.touchMFX(x, y);
      lcd(`MFX X${x} Y${y}`);
    });
    const up = () => {
      if (!down) return;
      down = false;
      if (!pat().mfxHold) {
        pad.classList.remove('active');
        engine.touchMFX(null);
      } else engine.updateMFX();
    };
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
  }

  let previewSrc: AudioBufferSourceNode | null = null;
  async function previewSample(osc: number) {
    await audio();
    const ctx = engine.ctx!;
    if (previewSrc) {
      try {
        previewSrc.stop();
      } catch {}
      previewSrc = null;
    }
    if (osc < 18) {
      engine.trigger(S.part, [60], ctx.currentTime + 0.01, 0.5, 100);
      return;
    }
    const s = S.lib?.byIndex.get(osc);
    if (!s) return;
    const info = engine.sampleBuffer(s);
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    src.buffer = info.buf;
    g.gain.value = info.gain * 0.8;
    src.connect(g);
    g.connect(engine.master);
    const len = Math.min(s.oneShot ? info.end - info.start : 4, 8);
    src.start(ctx.currentTime + 0.01, info.start, len);
    previewSrc = src;
  }

  function drawWave(canvas: HTMLCanvasElement, s: F.SampleEntry | null) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 90;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const c = canvas.getContext('2d')!;
    c.scale(dpr, dpr);
    c.fillStyle = '#111215';
    c.fillRect(0, 0, w, h);
    if (!s) {
      c.fillStyle = '#6b6a65';
      c.font = '12px Barlow';
      c.fillText('Analog oscillator / audio input', 10, h / 2 + 4);
      return;
    }
    const pcm = F.samplePCM(s);
    const d = pcm.channels[0];
    const n = pcm.frames;
    const fb = s.fmt.blockAlign || 2;
    c.strokeStyle = '#e5322b';
    c.beginPath();
    for (let x = 0; x < w; x++) {
      const a = Math.floor((x / w) * n);
      const b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
      let mn = 1;
      let mx = -1;
      for (let k = a; k < b; k += Math.max(1, ((b - a) / 64) | 0)) {
        const v = d[k];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      c.moveTo(x + 0.5, h / 2 - mx * h * 0.45);
      c.lineTo(x + 0.5, h / 2 - mn * h * 0.45 + 1);
    }
    c.stroke();
    const mark = (bytes: number, col: string, label: string) => {
      const x = (bytes / fb / n) * w;
      c.fillStyle = col;
      c.fillRect(x, 0, 1.5, h);
      c.font = '10px JetBrains Mono';
      c.fillText(label, Math.min(x + 3, w - 30), 11);
    };
    mark(s.start, '#5ad17a', 'S');
    if (!s.oneShot) mark(s.loopStart, '#ffb547', 'L');
    mark(s.end, '#5aa9e6', 'E');
  }

  function allOscEntries() {
    const list: { osc: number; name: string; cat: number; s: F.SampleEntry | null }[] = [];
    for (let k = 0; k < 18; k++) list.push({ osc: k, name: F.ANALOG_OSCS[k], cat: k < 16 ? 0 : 1, s: null });
    if (S.lib) S.lib.samples.forEach((s) => list.push({ osc: s.index, name: s.name, cat: s.category, s }));
    return list;
  }

  function renderSamples(full = true) {
    const box = $('#tab-samples');
    if (box.hidden && !full) return;
    box.innerHTML = '';
    box.append(
      el(
        'div',
        { class: 'row', style: 'justify-content:space-between;align-items:center;margin-bottom:8px' },
        el('span', {
          class: 'hint',
          style: 'margin:0',
          text: S.lib ? `${S.libName} · ${S.lib.samples.length} samples` : 'No .all library loaded',
        }),
        el('button', {
          class: 'btn sm',
          type: 'button',
          text: 'Load .all',
          title: 'Load an e2sSample.all sample library file',
          onclick: () => ($('#loadAllInput') as HTMLInputElement).click(),
        })
      )
    );
    const sel = S.sampleSel != null ? S.sampleSel : part().osc;
    const entry = allOscEntries().find((e) => e.osc === sel);
    const det = el('div', { class: 'sdetail' });
    if (entry) {
      det.append(el('h3', { text: `${pad3(entry.osc + 1)} ${entry.name}` }));
      const cv = el('canvas', { class: 'wave' }) as HTMLCanvasElement;
      det.append(cv);
      requestAnimationFrame(() => drawWave(cv, entry.s));
      if (entry.s) {
        const s = entry.s;
        const kv = el('dl', { class: 'kv' });
        const add = (k: string, v: string) => kv.append(el('dt', { text: k }), el('dd', { text: v }));
        add('Category', F.CATEGORIES[s.category] || String(s.category));
        add('Format', `${s.fmt.channels === 2 ? 'Stereo' : 'Mono'} ${s.fmt.bits}-bit, ${s.fmt.rate} Hz`);
        add('Length', `${(s.data.size / s.fmt.blockAlign / s.fmt.rate).toFixed(3)} s`);
        add('Play mode', s.oneShot ? 'One-shot' : 'Loop');
        add('Volume', `${Math.round((s.volume / 65535) * 100)}%${s.plus12 ? ' +12 dB' : ''}`);
        det.append(kv);
      }
      det.append(
        el(
          'div',
          { class: 'row', style: 'margin-top:8px' },
          el('button', { class: 'btn sm', type: 'button', text: 'Preview', onclick: () => previewSample(entry.osc) }),
          el('button', {
            class: 'btn sm primary',
            type: 'button',
            text: `Assign to part ${S.part + 1}`,
            onclick: () => {
              part().osc = entry.osc;
              refreshAll();
              renderRowNames();
              renderPads();
              renderSamples();
              lcd(`P${pad2(S.part + 1)} ${entry.name.toUpperCase()}`);
            },
          }),
          entry.s
            ? el('button', {
                class: 'btn sm',
                type: 'button',
                text: 'Edit sample',
                title: 'Open this sample in Sample Edit Mode',
                onclick: () => openSampleEditor(entry.s!.index),
              })
            : null,
          entry.s
            ? el('button', {
                class: 'btn sm',
                type: 'button',
                text: 'WAV',
                title: 'Download this sample as WAV',
                onclick: () => download(F.sampleWavBlob(entry.s!), `${pad3(entry.osc + 1)}_${fileSafe(entry.name)}.wav`),
              })
            : null
        )
      );
    }
    box.append(det);
    const search = el('input', {
      type: 'search',
      placeholder: 'Search samples',
      value: S.sampleQuery,
      'aria-label': 'Search samples',
    }) as HTMLInputElement;
    search.addEventListener('input', () => {
      S.sampleQuery = search.value;
      drawList();
    });
    box.append(search);
    const chips = el('div', { class: 'chips' });
    const cats = [-1, ...new Set(allOscEntries().map((e) => e.cat))].sort((a, b) => a - b);
    cats.forEach((c) =>
      chips.append(
        el('button', {
          type: 'button',
          class: 'chip' + (S.sampleCat === c ? ' on' : ''),
          text: c < 0 ? 'All' : F.CATEGORIES[c] || 'User',
          onclick: () => {
            S.sampleCat = c;
            renderSamples();
          },
        })
      )
    );
    box.append(chips);
    const list = el('div', { class: 'slist' });
    box.append(list);
    function drawList() {
      list.innerHTML = '';
      const q = S.sampleQuery.toLowerCase();
      const items = allOscEntries().filter(
        (e) =>
          (S.sampleCat < 0 || e.cat === S.sampleCat) &&
          (!q || e.name.toLowerCase().includes(q) || String(e.osc + 1).includes(q))
      );
      const frag = document.createDocumentFragment();
      items.forEach((e) => {
        const meta = e.s
          ? `${F.CATEGORIES[e.cat] || ''}${e.s.oneShot ? '' : ' · loop'}${e.s.stereo ? ' · st' : ''}`
          : F.CATEGORIES[e.cat];
        frag.append(
          el(
            'div',
            {
              class: 'sitem' + (e.osc === sel ? ' sel' : '') + (e.osc === part().osc ? ' assigned' : ''),
              onclick: () => {
                S.sampleSel = e.osc;
                renderSamples();
                previewSample(e.osc);
              },
              ondblclick: () => {
                part().osc = e.osc;
                refreshAll();
                renderRowNames();
                renderPads();
                renderSamples();
              },
            },
            el('span', { class: 'snum', text: pad3(e.osc + 1) }),
            el('span', { class: 'sname', text: e.name }),
            el('span', { class: 'smeta', text: meta })
          )
        );
      });
      if (!items.length) frag.append(el('div', { class: 'empty', text: 'No samples match.' }));
      list.append(frag);
    }
    drawList();
  }

  const featCache = new WeakMap<F.SampleEntry, AudioFeatures | null>();
  let cachedModelLib: F.SampleLibrary | null = null;
  let cachedModel: DrumModel | null = null;
  let populating = false;

  async function autoPopulatePlayerPatterns() {
    if (populating) return;
    if (!S.file) {
      toast('Load a pattern set first');
      return;
    }
    if (!S.lib || !S.lib.samples.length) {
      toast('Load a .all sample library first');
      return;
    }
    populating = true;
    const btn = root.querySelector('#autoPopBtn') as HTMLButtonElement | null;
    const origBtnText = btn?.textContent || 'Auto-populate patterns';
    if (btn) btn.disabled = true;

    try {
      const lib = S.lib;
      const rawSamples = lib.samples
        .filter((s) => s.index >= USER_FIRST_SLOT && s.index <= 998)
        .sort((a, b) => a.index - b.index);
      if (!rawSamples.length) {
        toast('No user samples (slots 501–999) found — load a .all file with user samples or build one in Bank Builder', 4500);
        return;
      }
      if (cachedModelLib !== lib) {
        if (btn) btn.textContent = 'Analyzing…';
        cachedModel = trainLibraryModel(lib.samples);
        cachedModelLib = lib;
      }
      const startIdx = clamp(S.autoStart - 1, 0, 249);
      const analyzed = [];
      for (let i = 0; i < rawSamples.length; i++) {
        const s = rawSamples[i];
        let feat = featCache.get(s);
        if (feat === undefined) {
          feat = extractSampleFeatures(s);
          featCache.set(s, feat);
          if (i % 24 === 23) {
            if (btn) btn.textContent = `Analyzing ${i + 1}/${rawSamples.length}…`;
            await new Promise((r) => setTimeout(r, 0));
            if (disposed) return;
          }
        }
        const sim = scoreKickSnareSimilarity(feat, s.category, s.name, cachedModel);
        analyzed.push({
          slot: s.index,
          name: s.name,
          category: sim.cat,
          kickSim: sim.kickSim,
          snareSim: sim.snareSim,
          ref: s,
        });
      }

      const plan = planAutoPopulatePatterns({
        samples: analyzed,
        maxPatterns: 250 - startIdx,
      });
      if (!plan.patterns.length) {
        toast('No user samples found to populate patterns');
        return;
      }
      const tplPat =
        S.file.patterns.find((p) => p.name.trim() === 'Init Pattern' && p.isEmpty) ||
        S.file.patterns.find((p) => p.isEmpty) ||
        S.file.patterns[0];
      const tpl = tplPat.data.slice(0);
      const tempo = pat().tempo || 120;

      for (let k = 0; k < plan.patterns.length; k++) {
        const idx = startIdx + k;
        const newPat = new F.Pattern(tpl.slice(0));
        newPat.name = `Auto${pad3(idx + 1)}`;
        newPat.tempo = tempo;
        newPat.length = 1;
        const row = plan.patterns[k];
        const rowCats: (number | null)[] = [];
        for (let i = 0; i < 16; i++) {
          const p = newPat.part(i);
          for (let s = 0; s < 64; s++) p.step(s).clear();
          const m = row[i];
          if (!m) {
            rowCats.push(null);
            p.mute = true;
            continue;
          }
          rowCats.push(i === 0 || i === 1 ? 2 : i === 4 || i === 5 ? 3 : m.category);
          p.osc = m.slot;
          p.pitch = 0;
          p.mute = false;
          p.egOn = false;
          p.decay = 127;
          if ([14, 15, 16].includes(m.category)) p.voiceAssign = 1;
        }
        if (S.autoBeat) applyStarterBeatToPattern(newPat, rowCats);
        S.file.patterns[idx] = newPat;
      }

      buildPatSelect();
      loadPattern(startIdx);
      const extraNotes: string[] = [];
      if (plan.unplacedCount) extraNotes.push(`${plan.unplacedCount} unplaced beyond 250 limit`);
      toast(
        `Analyzed ${analyzed.length} user samples → populated ${plan.patterns.length} pattern${plan.patterns.length === 1 ? '' : 's'} (${pad3(startIdx + 1)}–${pad3(startIdx + plan.patterns.length)}, all 16 pads), kick-like on 1–2 & snare-like on 5–6${extraNotes.length ? ' · ' + extraNotes.join(', ') : ''}`,
        5000
      );
    } finally {
      populating = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origBtnText;
      }
    }
  }

  function renderPatterns() {
    const box = $('#tab-patterns');
    if (box.hidden) return;
    box.innerHTML = '';
    const name = el('input', {
      type: 'text',
      value: pat().name,
      maxlength: 16,
      'aria-label': 'Pattern name',
    }) as HTMLInputElement;
    name.addEventListener('change', () => {
      pat().name = name.value;
      $('#lcdPatName').textContent = pat().name;
      buildPatSelect();
      renderPatterns();
    });
    box.append(
      el('h3', { text: `Pattern ${pad3(S.patIdx + 1)}` }),
      el('div', { class: 'range-row', style: 'grid-template-columns:50px 1fr' }, el('span', { class: 'label', text: 'Name' }), name),
      el(
        'div',
        { class: 'row' },
        el('button', {
          class: 'btn sm',
          type: 'button',
          text: 'Copy',
          onclick: () => {
            S.clipboard = pat().data.slice(0);
            toast('Pattern copied');
          },
        }),
        el('button', {
          class: 'btn sm',
          type: 'button',
          text: 'Paste',
          onclick: () => {
            if (!S.clipboard) return toast('Copy a pattern first');
            pat().data.set(S.clipboard);
            loadPattern(S.patIdx);
            buildPatSelect();
            toast(`Pasted into pattern ${S.patIdx + 1}`);
          },
        }),
        el('button', {
          class: 'btn sm',
          type: 'button',
          text: 'Clear notes',
          onclick: () => {
            for (let i = 0; i < 16; i++) for (let s = 0; s < 64; s++) pat().part(i).step(s).clear();
            renderGrid();
            buildPatSelect();
            toast('All notes cleared');
          },
        })
      ),
      (() => {
        const startInp = el('input', {
          type: 'number',
          min: 1,
          max: 250,
          value: S.autoStart,
          class: 'num',
          style: 'width:58px',
          'aria-label': 'Auto-populate start pattern',
        }) as HTMLInputElement;
        startInp.addEventListener('change', () => {
          S.autoStart = clamp(+startInp.value || 1, 1, 250);
          startInp.value = String(S.autoStart);
        });
        const beatChip = el('button', {
          type: 'button',
          class: 'chip' + (S.autoBeat ? ' on' : ''),
          text: 'Starter beat',
          title: 'Include starter trigger steps for kicks, snares, and hihats',
          onclick: () => {
            S.autoBeat = !S.autoBeat;
            beatChip.classList.toggle('on', S.autoBeat);
          },
        });
        const sampleCount = S.lib ? S.lib.samples.filter((s) => s.index >= USER_FIRST_SLOT).length : 0;
        const patCount = Math.max(1, 250 - (S.autoStart - 1));
        return el(
          'div',
          { class: 'filecard', style: 'margin-top:12px' },
          el('h4', { text: 'Auto-populate from user samples', style: 'margin-top:0' }),
          el('p', {
            text: `Analyzes ${sampleCount} user sample${sampleCount === 1 ? '' : 's'} (slots 501–999) and fills all ${patCount} pattern${patCount === 1 ? '' : 's'} (every pad 1–16), placing kick-like sounds in slots 1–2 and snare-like sounds in slots 5–6.`,
          }),
          el(
            'div',
            { class: 'row', style: 'margin-top:8px' },
            el('span', { class: 'label', text: 'Start' }),
            startInp,
            beatChip,
            el('button', {
              class: 'btn sm primary',
              type: 'button',
              text: 'Auto-populate patterns',
              onclick: autoPopulatePlayerPatterns,
            })
          )
        );
      })()
    );
    box.append(el('h4', { text: 'All 250 patterns' }));
    const showAll = box.dataset.all === '1';
    const list = el('div', { class: 'slist plist' });
    S.file!.patterns.forEach((p, k) => {
      const n = p.noteCount();
      const named = p.name && p.name !== 'Init Pattern';
      if (!showAll && !n && !named && k !== S.patIdx && k > 7) return;
      const bars = el('span', { class: 'bars-mini' });
      for (let b = 0; b < 4; b++) bars.append(el('i', { class: b < p.length && n ? 'f' : '' }));
      list.append(
        el(
          'div',
          { class: 'sitem' + (k === S.patIdx ? ' sel' : ''), onclick: () => loadPattern(k) },
          el('span', { class: 'snum', text: pad3(k + 1) }),
          el('span', { class: 'sname', text: `${p.name || 'Init Pattern'}${n ? ` · ${n} notes` : ''}` }),
          bars
        )
      );
    });
    box.append(
      list,
      el('button', {
        class: 'btn sm',
        type: 'button',
        style: 'margin-top:8px',
        text: showAll ? 'Show patterns with notes' : 'Show all 250',
        onclick: () => {
          box.dataset.all = showAll ? '0' : '1';
          renderPatterns();
        },
      })
    );
  }

  function renderFiles() {
    const box = $('#tab-files');
    box.innerHTML = '';
    box.append(
      el(
        'div',
        { class: 'row', style: 'margin-bottom:10px' },
        el('button', {
          class: 'btn sm primary',
          type: 'button',
          text: 'Load .all sample file',
          onclick: () => ($('#loadAllInput') as HTMLInputElement).click(),
        }),
        el('button', {
          class: 'btn sm',
          type: 'button',
          text: 'Load files (.all / .e2sallpat / .e2spat)',
          onclick: () => ($('#fileInput') as HTMLInputElement).click(),
        })
      ),
      el('h3', { text: 'About these files' }),
      el('p', {
        text: 'Both files come from the Korg electribe sampler. The sample library holds every PCM sound the device can play; the pattern file holds all 250 sequencer patterns that play those sounds.',
      })
    );
    if (S.lib) {
      const L = S.lib;
      const c = el('div', { class: 'filecard' });
      const kv = el('dl', { class: 'kv' });
      const add = (k: string, v: string | number) => kv.append(el('dt', { text: k }), el('dd', { text: String(v) }));
      const st = L.samples.filter((s) => s.stereo).length;
      const loops = L.samples.filter((s) => !s.oneShot).length;
      const secs = L.samples.reduce((a, s) => a + s.data.size / s.fmt.blockAlign / s.fmt.rate, 0);
      add('File', S.libName);
      add('Size', `${(L.size / 1048576).toFixed(2)} MB`);
      add('Header', `"${L.magic}"`);
      add('Samples', L.samples.length);
      add('Index range', L.samples.length ? `${L.samples[0].index + 1}–${L.samples[L.samples.length - 1].index + 1}` : '—');
      add('Stereo', st);
      add('Looped', loops);
      add('Total audio', `${secs.toFixed(1)} s`);
      c.append(
        el('h4', { text: 'Sample library (.all)', style: 'margin-top:0' }),
        kv,
        el('p', {
          text: 'Layout: a 4 KB header with the magic string and a table of 1,020 little-endian offsets, followed by standard RIFF/WAVE files. Each WAV carries a Korg "korg/esli" chunk with the oscillator number, name, category, start/loop/end points, one-shot flag, volume and playback rate.',
        })
      );
      const counts: Record<number, number> = {};
      L.samples.forEach((s) => (counts[s.category] = (counts[s.category] || 0) + 1));
      const vals = Object.values(counts);
      if (vals.length) {
        const max = Math.max(...vals);
        const chart = el('div', { class: 'bar-chart' });
        Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .forEach(([k, v]) =>
            chart.append(
              el(
                'div',
                { class: 'bc' },
                el('span', { text: F.CATEGORIES[+k] || k }),
                el('span', {}, el('b', { style: `width:${(v / max) * 100}%` })),
                el('span', { text: v })
              )
            )
          );
        c.append(el('h4', { text: 'Samples per category' }), chart);
      }
      box.append(c);
    }
    if (S.file) {
      const P = S.file;
      const c = el('div', { class: 'filecard' });
      const kv = el('dl', { class: 'kv' });
      const add = (k: string, v: string | number) => kv.append(el('dt', { text: k }), el('dd', { text: String(v) }));
      const used = P.patterns.filter((p) => p.noteCount() > 0);
      add('File', S.fileName);
      add('Size', `${(P.raw.length / 1048576).toFixed(2)} MB`);
      add('Device', P.device);
      add('Patterns', P.patterns.length);
      add('With notes', used.length ? used.map((p) => `${pad3(P.patterns.indexOf(p) + 1)} ${p.name}`).join(', ') : 'none');
      c.append(
        el('h4', { text: 'Pattern set (.e2sallpat)', style: 'margin-top:0' }),
        kv,
        el('p', {
          text: 'Layout: a "KORG" file header, a global-parameter block, then 250 slots of 16 KB. Each slot holds a PTST pattern: name, tempo, swing, length, beat, key, scale, master FX and alternate settings, 24 motion-sequence lanes, and 16 parts. Each part stores its oscillator, filter, modulation, amp/EG and insert FX settings plus 64 steps (gate, velocity, trigger and four note slots).',
        }),
        el('p', {
          text: 'The editor writes changes straight into these bytes, so Export produces files in the same format the hardware reads.',
        })
      );
      box.append(c);
    }
    box.append(
      el(
        'div',
        { class: 'filecard' },
        el('h4', { text: 'Emulation notes', style: 'margin-top:0' }),
        el('p', {
          text: "Playback uses the Web Audio API. Samples, the 16 analog oscillator types, filters, envelopes, modulation, voice assign, alternate choke groups, swing, ties, per-part last step and motion sequences are modeled. The 38 insert effects and 32 master effects are approximations built from browser audio nodes rather than copies of Korg's DSP. Audio In oscillators are silent and groove templates are stored but not applied.",
        }),
        el('p', {
          text: 'Filter type is shown as LPF / HPF / BPF; the specific filter model number in the file is preserved unless you change the type.',
        })
      )
    );
  }

  function showTab(t: string) {
    root.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tab === t));
    ['step', 'samples', 'patterns', 'files'].forEach((k) => ($(`#tab-${k}`).hidden = k !== t));
    if (t === 'samples') renderSamples();
    if (t === 'patterns') renderPatterns();
    if (t === 'files') renderFiles();
    if (t === 'step') renderStep();
  }

  function setPlaying(on: boolean) {
    $('#playBtn').classList.toggle('on', on);
    $('#grid').classList.toggle('playing', on);
    if (!on) $('#lcdBar').textContent = '1.01';
  }

  engine.on((ev) => {
    if (ev.type === 'transport') setPlaying(ev.playing);
    else if (ev.type === 'tick') {
      const s = ev.patStep;
      playheadEl.style.left = window.innerWidth <= 720 ? `calc(128px + ${s} * var(--cell))` : `calc(178px + ${s} * var(--cell))`;
      $('#lcdBar').textContent = `${Math.floor(s / 16) + 1}.${pad2((s % 16) + 1)}`;
      if (S.padMode === 'seq') {
        padEls.forEach((p, k) => p.classList.toggle('lit', engine.partStep(S.part, ev.n) === S.bar * 16 + k));
      }
    } else if (ev.type === 'trigger') {
      const d = Math.max(0, (ev.time - engine.ctx!.currentTime) * 1000);
      setTimeout(() => {
        const led = rowHeads[ev.part]?.querySelector('.rled');
        if (led) {
          led.classList.add('hit');
          setTimeout(() => led.classList.remove('hit'), 70);
        }
        if (S.padMode === 'trigger' && padEls[ev.part]) {
          padEls[ev.part].classList.add('lit');
          setTimeout(() => padEls[ev.part].classList.remove('lit'), 70);
        }
      }, d);
    }
  });

  async function play() {
    await audio();
    if (engine.playing) {
      engine.stop();
      return;
    }
    engine.start();
  }
  function stop() {
    engine.stop();
  }

  let rafId = 0;
  let disposed = false;
  function scopeLoop() {
    const cv = $('#scope') as HTMLCanvasElement;
    const c = cv.getContext('2d')!;
    let data: Float32Array<ArrayBuffer> | undefined;
    const draw = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(draw);
      if (!engine.analyser) return;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (w && cv.width !== w) {
        cv.width = w;
        cv.height = h;
      }
      if (!w || !h) return;
      data = data || new Float32Array(new ArrayBuffer(engine.analyser.fftSize * 4));
      engine.analyser.getFloatTimeDomainData(data);
      c.clearRect(0, 0, w, h);
      c.strokeStyle = '#ffb547';
      c.lineWidth = 1.2;
      c.beginPath();
      for (let x = 0; x < w; x++) {
        const v = data[Math.floor((x / w) * data.length)];
        const y = h / 2 - v * h * 0.45;
        x ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.stroke();
    };
    draw();
  }

  async function loadBuffer(buf: ArrayBuffer, name: string) {
    const u8 = new Uint8Array(buf, 0, Math.min(16, buf.byteLength));
    const head = String.fromCharCode(...u8);
    if (head.startsWith('e2s sample all')) {
      S.lib = F.parseSampleAll(buf);
      S.libName = name;
      engine.setLibrary(S.lib);
      toast(`Loaded ${S.lib.samples.length} samples from ${name}`);
      if (S.file) {
        buildPartEdit();
        refreshAll();
        renderGrid();
        renderPads();
      }
      renderSamples(false);
      if (!$('#tab-files').hidden) renderFiles();
      bank?.refresh();
      sampleEditor?.refresh();
      return 'lib';
    }
    if (/\.all$/i.test(name)) {
      throw new Error('Invalid .all file. Expected an e2sSample.all header');
    }
    if (head.startsWith('KORG')) {
      const b8 = new Uint8Array(buf);
      if (b8.length > 0x20000) {
        S.file = F.parseAllPattern(buf);
        S.fileName = name;
        const firstNotes = S.file.patterns.findIndex((p) => !p.isEmpty);
        if (S.lib) {
          buildPatSelect();
          loadPattern(firstNotes >= 0 ? firstNotes : 0);
        }
        toast(`Loaded 250 patterns from ${name}`);
        return 'pat';
      }
      const p = F.parseSinglePattern(buf);
      if (!S.file) throw new Error('Load a pattern set first');
      S.file.patterns[S.patIdx] = p;
      buildPatSelect();
      loadPattern(S.patIdx);
      toast(`Loaded ${p.name} into slot ${S.patIdx + 1}`);
      return 'single';
    }
    if (head.startsWith('PTST')) {
      const p = F.parseSinglePattern(buf);
      if (!S.file) throw new Error('Load a pattern set first');
      S.file.patterns[S.patIdx] = p;
      buildPatSelect();
      loadPattern(S.patIdx);
      toast(`Loaded ${p.name} into slot ${S.patIdx + 1}`);
      return 'single';
    }
    throw new Error('Unrecognized file. Expected e2sSample.all, .e2sallpat or .e2spat');
  }

  async function loadFiles(files: File[]) {
    for (const f of files) {
      try {
        await loadBuffer(await f.arrayBuffer(), f.name);
      } catch (e: any) {
        console.error(e);
        toast(`${f.name}: ${e.message}`, 4000);
      }
    }
    if (!$('#tab-files').hidden) renderFiles();
  }

  let bank: ReturnType<typeof createBank> | null = null;
  let sampleEditor: ReturnType<typeof createSampleEditor> | null = null;
  let midi: MidiController | null = null;

  function openSampleEditor(index?: number) {
    setMode('edit');
    sampleEditor?.openSample(index);
  }

  function setMode(m: 'player' | 'edit' | 'bank') {
    if (S.mode === 'edit' && m !== 'edit') sampleEditor?.stop();
    S.mode = m;
    $('#layout').hidden = m !== 'player';
    $('#sampleEdit').hidden = m !== 'edit';
    $('#bank').hidden = m !== 'bank';
    root.querySelectorAll('#modeSwitch button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.mode === m));
    root.querySelector('.file-actions')?.classList.toggle('dim', m !== 'player');
    if (m === 'bank') {
      engine.stop();
      bank?.refresh();
    } else if (m === 'edit') {
      sampleEditor?.refresh();
    }
    window.scrollTo(0, 0);
  }

  async function tryFetchBinary(url: string, expectedMagic: string): Promise<ArrayBuffer | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < expectedMagic.length) return null;
      const head = String.fromCharCode(...new Uint8Array(buf, 0, expectedMagic.length));
      return head === expectedMagic ? buf : null;
    } catch {
      return null;
    }
  }

  const KEYMAP = 'zsxdcvgbhnjm,l.;';
  const downKeys = new Set<number>();
  let dragDepth = 0;

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    dragDepth++;
    $('#drop').hidden = false;
  };
  const onDragLeave = () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      $('#drop').hidden = true;
    }
  };
  const onDragOver = (e: DragEvent) => e.preventDefault();
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop').hidden = true;
    if (!e.dataTransfer) return;
    if (S.mode === 'bank' && bank) {
      bank.filesFromDataTransfer(e.dataTransfer).then(bank.addFiles);
      return;
    }
    loadFiles([...e.dataTransfer.files]);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as Element)?.matches('input, select, textarea') || S.mode !== 'player') return;
    if (e.code === 'Space') {
      e.preventDefault();
      play();
      return;
    }
    if (e.key === 'r' && !e.metaKey && !e.ctrlKey) {
      $('#recBtn').click();
      return;
    }
    if (e.key === 'ArrowUp' && e.altKey) {
      selectPart(clamp(S.part - 1, 0, 15));
      return;
    }
    if (e.key === 'ArrowDown' && e.altKey) {
      selectPart(clamp(S.part + 1, 0, 15));
      return;
    }
    const k = KEYMAP.indexOf(e.key.toLowerCase());
    if (k >= 0 && !e.metaKey && !e.ctrlKey && !downKeys.has(k)) {
      downKeys.add(k);
      padDown(k);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const k = KEYMAP.indexOf(e.key.toLowerCase());
    if (k >= 0) {
      downKeys.delete(k);
      padUp(k);
    }
  };
  const onBlur = () => {
    for (const k of [...downKeys]) padUp(k);
    downKeys.clear();
  };

  async function boot() {
    const lt = $('#loadingText');
    lt.textContent = 'Preparing sample library & sequencer…';

    const [a, b] = await Promise.all([
      tryFetchBinary('data/factory-e2sSample.all', 'e2s sample all'),
      tryFetchBinary('data/electribe_blank_allpattern.e2sallpat', 'KORG'),
    ]);
    if (disposed) return;

    let usedFallback = false;
    if (a) {
      S.lib = F.parseSampleAll(a);
      S.libName = 'factory-e2sSample.all';
    } else {
      S.lib = await createDefaultSampleLibrary();
      S.libName = 'starter-e2sSample.all (synthesized)';
      usedFallback = true;
    }
    engine.setLibrary(S.lib);

    if (b) {
      S.file = F.parseAllPattern(b);
      S.fileName = 'electribe_blank_allpattern.e2sallpat';
    } else {
      S.file = createDefaultAllPattern();
      S.fileName = 'starter_allpattern.e2sallpat';
      usedFallback = true;
    }
    if (disposed) return;

    $('#loading').hidden = true;
    $('#layout').hidden = false;
    const firstNotes = S.file.patterns.findIndex((p) => !p.isEmpty);
    S.patIdx = firstNotes >= 0 ? firstNotes : 0;

    buildPatParams();
    buildPartEdit();
    buildGrid();
    buildXY();
    buildPatSelect();
    loadPattern(S.patIdx);
    selectPart(0);
    scopeLoop();

    ($('#patSelect') as HTMLSelectElement).addEventListener('change', (e) => loadPattern(+(e.target as HTMLSelectElement).value));
    $('#patPrev').addEventListener('click', () => loadPattern(S.patIdx - 1));
    $('#patNext').addEventListener('click', () => loadPattern(S.patIdx + 1));
    $('#playBtn').addEventListener('click', play);
    $('#stopBtn').addEventListener('click', stop);
    $('#recBtn').addEventListener('click', () => {
      S.rec = !S.rec;
      $('#recBtn').classList.toggle('on', S.rec);
      lcd(S.rec ? 'REC ARMED: PLAY PADS' : 'REC OFF');
    });
    $('#browseBtn').addEventListener('click', () => {
      S.sampleSel = null;
      showTab('samples');
      if (window.innerWidth <= 1100) $('.side').scrollIntoView({ behavior: 'smooth' });
    });
    $('#autoPopBtn').addEventListener('click', autoPopulatePlayerPatterns);
    root.querySelectorAll('.tabs button').forEach((btn) =>
      btn.addEventListener('click', () => showTab((btn as HTMLElement).dataset.tab!))
    );
    $('#padMode').addEventListener('click', (e) => {
      const btn = (e.target as Element).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      S.padMode = btn.dataset.mode as 'trigger' | 'seq' | 'keyboard';
      $('#padMode')
        .querySelectorAll('button')
        .forEach((x) => x.classList.toggle('on', x === btn));
      renderBarSel();
      renderPads();
    });
    $('#octSel').addEventListener('click', (e) => {
      const btn = (e.target as Element).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      S.octave = clamp(S.octave + +btn.dataset.oct!, 0, 8);
      renderBarSel();
      renderPads();
    });
    ($('#fileInput') as HTMLInputElement).addEventListener('change', (e) => {
      const inp = e.target as HTMLInputElement;
      loadFiles([...(inp.files || [])]);
      inp.value = '';
    });
    ($('#loadAllInput') as HTMLInputElement).addEventListener('change', (e) => {
      const inp = e.target as HTMLInputElement;
      loadFiles([...(inp.files || [])]);
      inp.value = '';
    });
    $('#exportAll').addEventListener('click', () => {
      const outName =
        !S.fileName || S.fileName === 'starter_allpattern.e2sallpat'
          ? 'electribe_sampler_allpattern.e2sallpat'
          : `${fileSafe(S.fileName.replace(/\.e2sallpat$/i, ''))}.e2sallpat`;
      download(F.buildAllPattern(S.file!), outName);
      toast('Exported all 250 patterns');
    });
    $('#exportPat').addEventListener('click', () => {
      download(F.buildSinglePattern(S.file!, pat()), `${pad3(S.patIdx + 1)}_${fileSafe(pat().name)}.e2spat`);
      toast('Exported current pattern');
    });
    $('#renderWav').addEventListener('click', async () => {
      const btn = $('#renderWav') as HTMLButtonElement;
      btn.disabled = true;
      btn.textContent = 'Rendering…';
      try {
        await audio();
        const wav = await engine.renderToWav();
        download(wav, `${pad3(S.patIdx + 1)}_${fileSafe(pat().name)}.wav`);
        toast('Rendered one pass of the pattern');
      } catch (e: any) {
        console.error(e);
        toast(`Render failed: ${e.message}`);
      }
      btn.disabled = false;
      btn.textContent = 'Render WAV';
    });

    bank = createBank({
      el,
      $,
      engine,
      toast,
      download,
      getLib: () => S.lib,
      getFile: () => S.file,
      onLoadLibraryFile: (buf, name) => {
        const head = String.fromCharCode(...new Uint8Array(buf, 0, Math.min(16, buf.byteLength)));
        if (!head.startsWith('e2s sample all')) {
          throw new Error('Invalid .all file. Expected an e2sSample.all header');
        }
        const lib = F.parseSampleAll(buf);
        S.lib = lib;
        S.libName = name;
        engine.setLibrary(lib);
        if (S.file) {
          buildPartEdit();
          refreshAll();
          renderGrid();
          renderPads();
        }
        renderSamples(false);
        if (!$('#tab-files').hidden) renderFiles();
        sampleEditor?.refresh();
        return lib;
      },
      onPatternsWritten: (first) => {
        buildPatSelect();
        if (S.patIdx >= first) loadPattern(S.patIdx);
      },
      onLibraryBuilt: (lib, first, n) => {
        S.lib = lib;
        S.libName = 'e2sSample.all (Bank Builder)';
        engine.setLibrary(lib);
        buildPartEdit();
        buildPatSelect();
        setMode('player');
        loadPattern(first);
        refreshAll();
        renderGrid();
        renderPads();
        sampleEditor?.refresh();
        toast(`Loaded ${lib.samples.length} samples and ${n} patterns into the player`);
      },
    });

    sampleEditor = createSampleEditor({
      root: $('#sampleEdit'),
      engine,
      toast,
      download,
      getLib: () => S.lib,
      getSelectedPart: () => S.part,
      onLibraryChanged: (lib, editedIndex) => {
        S.lib = lib;
        engine.setLibrary(lib);
        if (S.file) {
          buildPartEdit();
          refreshAll();
          renderRowNames();
          renderPads();
        }
        renderSamples(false);
        if (!$('#tab-files').hidden) renderFiles();
        bank?.refresh();
        if (editedIndex != null) lcd(`SAVED #${pad3(editedIndex + 1)}`);
      },
      onAssignToPart: (sampleIndex) => {
        part().osc = sampleIndex;
        setMode('player');
        refreshAll();
        renderRowNames();
        renderPads();
        renderSamples(false);
        const nm = F.oscName(sampleIndex, S.lib);
        lcd(`P${pad2(S.part + 1)} ${nm.toUpperCase()}`);
        toast(`Assigned #${pad3(sampleIndex + 1)} ${nm} to Part ${pad2(S.part + 1)}`);
      },
    });

    const midiNotePads = new Map<number, number>();
    const updateMidiUI = (snap: MidiStateSnapshot) => {
      const btn = $('#midiConnectBtn') as HTMLButtonElement;
      const devSel = $('#midiDeviceSel') as HTMLSelectElement;
      const routeSeg = $('#midiRouteSeg');
      const velBtn = $('#midiVelBtn') as HTMLButtonElement;
      const evEl = $('#midiEvent');
      const panicBtn = $('#midiPanicBtn') as HTMLButtonElement;

      if (!snap.supported) {
        btn.textContent = 'MIDI Unsupported';
        btn.disabled = true;
        btn.classList.remove('on');
        btn.title = 'Web MIDI requires Chrome, Edge, Opera, or a desktop Chromium runtime';
        devSel.innerHTML = '<option value="all">Browser lacks Web MIDI</option>';
        devSel.disabled = true;
        evEl.textContent = 'UNSUPPORTED';
        return;
      }

      btn.disabled = snap.connecting;
      btn.classList.toggle('on', snap.connected && snap.devices.length > 0);
      btn.textContent = snap.connecting
        ? 'Connecting…'
        : snap.connected
          ? snap.devices.length
            ? `MIDI (${snap.devices.length})`
            : 'MIDI Ready'
          : 'Connect MIDI';

      devSel.innerHTML = '';
      if (!snap.connected) {
        devSel.append(el('option', { value: 'all', text: 'Click Connect MIDI…' }));
        devSel.disabled = true;
      } else if (!snap.devices.length) {
        devSel.append(el('option', { value: 'all', text: 'Waiting for USB MIDI keyboard…' }));
        devSel.disabled = false;
      } else {
        devSel.append(el('option', { value: 'all', text: `All MIDI inputs (${snap.devices.length})` }));
        snap.devices.forEach((d) =>
          devSel.append(el('option', { value: d.id, text: d.manufacturer ? `${d.name} (${d.manufacturer})` : d.name }))
        );
        devSel.value = snap.selectedInputId;
        devSel.disabled = false;
      }

      routeSeg
        .querySelectorAll('button')
        .forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.route === snap.routeMode));
      velBtn.classList.toggle('on', snap.useVelocity);
      evEl.textContent = snap.error ? snap.error : snap.lastEvent;
      evEl.classList.toggle('err', !!snap.error);
      panicBtn.disabled = !snap.connected;
    };

    midi = new MidiController({
      getSelectedPart: () => S.part,
      ensureAudio: () => audio(),
      onNoteOn: (partIdx, note, velocity) => {
        if (!engine.ctx) {
          void audio();
          return null;
        }
        const voices = engine.noteOn(partIdx, note, velocity);
        if (S.padMode === 'keyboard' && partIdx === S.part) {
          const padIdx = scaleNotes().indexOf(note);
          if (padIdx >= 0 && padEls[padIdx]) {
            padEls[padIdx].classList.add('down');
            midiNotePads.set(note, padIdx);
          }
        }
        if (S.rec && engine.playing) {
          recordNote(partIdx, note, velocity);
        } else if (S.rec && !engine.playing && S.selStep) {
          recordStepNote(partIdx, note, velocity);
        } else {
          lcd(`MIDI P${pad2(partIdx + 1)} ${F.noteName(note)} V${velocity}`, 900);
        }
        return voices;
      },
      onNoteOff: (voices, _partIdx, note) => {
        engine.noteOff(voices);
        const padIdx = midiNotePads.get(note);
        if (padIdx != null) {
          padEls[padIdx]?.classList.remove('down');
          midiNotePads.delete(note);
        }
      },
      onPitchBend: (partIdx, semis) => {
        engine.setPitchBend(partIdx, semis);
      },
      onStateChange: updateMidiUI,
    });

    updateMidiUI(midi.getSnapshot());
    void midi.tryAutoConnect();

    $('#midiConnectBtn').addEventListener('click', async () => {
      await audio();
      const ok = await midi?.connect(true);
      const snap = midi?.getSnapshot();
      if (ok && snap && !snap.devices.length) {
        toast('MIDI active — plug in or turn on your USB MIDI keyboard');
      } else if (snap?.error) {
        toast(snap.error, 4500);
      }
    });
    ($('#midiDeviceSel') as HTMLSelectElement).addEventListener('change', (e) => {
      midi?.setSelectedInput((e.target as HTMLSelectElement).value);
    });
    $('#midiRouteSeg').addEventListener('click', (e) => {
      const btn = (e.target as Element).closest('button') as HTMLButtonElement | null;
      if (!btn?.dataset.route) return;
      midi?.setRouteMode(btn.dataset.route as MidiRouteMode);
    });
    $('#midiVelBtn').addEventListener('click', () => {
      const snap = midi?.getSnapshot();
      if (snap) midi?.setUseVelocity(!snap.useVelocity);
    });
    $('#midiPanicBtn').addEventListener('click', () => {
      midi?.panic();
      for (const padIdx of midiNotePads.values()) padEls[padIdx]?.classList.remove('down');
      midiNotePads.clear();
      toast('MIDI panic: released all active notes');
    });

    $('#modeSwitch').addEventListener('click', (e) => {
      const btn = (e.target as Element).closest('button') as HTMLButtonElement | null;
      if (btn) setMode(btn.dataset.mode as 'player' | 'edit' | 'bank');
    });

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    if (usedFallback) {
      toast('Starter sample kit & pattern loaded — drop or load any .all / .e2sallpat anytime', 4000);
    }
  }

  boot();

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    engine.stop();
    midi?.dispose();
    sampleEditor?.dispose();
    window.removeEventListener('dragenter', onDragEnter);
    window.removeEventListener('dragleave', onDragLeave);
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('drop', onDrop);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
  };
}
