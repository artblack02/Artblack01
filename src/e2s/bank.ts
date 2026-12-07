// Bank Builder: scan sample folders from the computer, convert to 44.1 kHz / 16-bit,
// pack them into user slots 501-999 grouped by category within a memory cap (default 23.8 MB),
// map them onto a 2x8 pad program, generate a pattern bank and export e2sSample.all + .e2sallpat.

import * as F from './formats';
import {
  AudioFeatures,
  DRUM_CATS,
  DrumModel,
  classifyDrum,
  features,
  predict,
  toMono44,
  trainModel,
} from './analyze';
import { Engine } from './engine';
import {
  CAT_ORDER,
  CAT_SHORT,
  PopulateSample,
  applyStarterBeatToPattern,
  extractSampleFeatures,
  guessCategory,
  planAutoPopulatePatterns,
  scoreKickSnareSimilarity,
} from './populate';
import { makePlainWav, parseWavLoose } from './wav';

export { guessCategory };

const RATE = 44100;
const MiB = 1024 * 1024;
const FIRST_SLOT = 500;
const LAST_SLOT = 998;
const AUDIO_EXT = /\.(wav|wave|aif|aiff|aifc|flac|mp3|ogg|oga|m4a|aac|opus)$/i;

const PROGRAMS: Record<string, number[]> = {
  'Drum kit': [2, 3, 4, 5, 5, 6, 12, 13, 13, 12, 7, 8, 9, 11, 10, 15],
  'All 16 pads (no repeats)': [2, 2, 4, 5, 3, 3, 5, 6, 12, 13, 7, 8, 9, 10, 11, 15],
  'Hybrid (drums + melodic)': [2, 3, 4, 5, 5, 6, 13, 13, 8, 8, 7, 16, 9, 11, 14, 15],
  Melodic: [8, 8, 8, 8, 16, 16, 16, 16, 7, 7, 14, 14, 9, 9, 11, 15],
};
const STARTER: Record<number, number[]> = {
  2: [0, 4, 8, 12],
  3: [4, 12],
  4: [12],
  5: [2, 6, 10, 14],
  6: [0],
  12: [14],
  13: [3, 11],
};

const pad3 = (n: number) => String(n).padStart(3, '0');
const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtMB = (b: number) => `${(b / 1048576).toFixed(2)} MB`;
const fmtSec = (s: number) => (s < 10 ? s.toFixed(2) : s.toFixed(1)) + ' s';
const asciiName = (s: string) =>
  s
    .replace(/\.[a-z0-9]+$/i, '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16) || 'Sample';

function hashPCM(pcm: Int16Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < pcm.length; i++) {
    h ^= pcm[i] & 0xffff;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ':' + pcm.length;
}

type ScannedFile = File & { _path?: string };

interface BankItem {
  id: number;
  file: ScannedFile;
  path: string;
  group: string | null;
  name: string;
  cat: number;
  oneShot: boolean;
  srcRate: number;
  repaired: boolean;
  pcm: Int16Array | null;
  channels: number;
  frames: number;
  srcChannels: number;
  bytes: number;
  feat: AudioFeatures | null;
  hash: string;
  catSrc?: string;
  soundCat?: number;
  soundConf?: number;
  soundLike?: string;
  slot: number | null;
  over: 'long' | 'slots' | 'memory' | null;
  lockedIn?: boolean;
}

interface PadConfig {
  cat: number;
  note: number;
  folder: string | null;
  maxLen: number | null;
}

interface PlanSlot {
  slot: number;
  name: string;
  item?: BankItem;
  factory?: F.SampleEntry;
  fallback: boolean;
  tooLong?: boolean;
}

interface LockedSlot {
  item?: BankItem;
  factory?: F.SampleEntry;
  tooLong?: boolean;
}

interface ExportedBank {
  bank: number;
  fname: string;
  zip: Blob;
  reason: string;
  samples: number;
  bytes: number;
  patterns: number;
  first: string;
  last: string;
  cats: string;
}

export interface BankContext {
  el: (tag: string, attrs?: Record<string, any>, ...kids: any[]) => HTMLElement;
  $: <T extends Element = HTMLElement>(s: string, r?: ParentNode) => T;
  engine: Engine;
  toast: (msg: string, ms?: number) => void;
  download: (blob: Blob, name: string) => void;
  getLib: () => F.SampleLibrary | null;
  getFile: () => F.PatternFile | null;
  onLoadLibraryFile: (buf: ArrayBuffer, name: string) => F.SampleLibrary;
  onLibraryBuilt: (lib: F.SampleLibrary, first: number, n: number) => void;
  onPatternsWritten: (first: number) => void;
}

export function createBank(ctx: BankContext) {
  const { el, $, engine, toast, download, getLib, getFile, onLoadLibraryFile, onLibraryBuilt, onPatternsWritten } = ctx;
  const B = {
    items: [] as BankItem[],
    nextId: 1,
    busy: false,
    opts: {
      keepFactory: false,
      firmware: 'hacktribe' as 'hacktribe' | 'stock' | 'both',
      mono: true,
      trim: true,
      normalize: false,
      align: 1,
      maxLen: 1.5,
      limitLen: true,
      layout: 'blocks',
      balance: true,
      detect: 'name',
      folderPads: true,
      split: true,
      capMB: 23.8,
      cleanWav: true,
    },
    program: 'Drum kit',
    pads: PROGRAMS['Drum kit'].map((cat): PadConfig => ({ cat, note: 60, folder: null, maxLen: null })),
    lenPreset: 'none',
    gen: {
      prefix: 'Wurm',
      count: 0,
      auto: true,
      start: 1,
      tempo: 120,
      groove: 'none',
      unique: true,
      packAll: false,
      nameBase: 0,
    },
    preview: 0,
    sort: 'slot',
    bankNo: 1,
    banks: [] as ExportedBank[],
    seen: new Set<string>(),
    written: new Set<number>(),
    folders: new Set<string>(),
    locked: [] as (LockedSlot | null)[][],
    lockSig: '',
    blocks: [] as { cat: number; start: number; size: number; n: number; of: number }[],
    used: 0,
  };
  const budget = () => Math.round(B.opts.capMB * MiB);

  let decodeCtx: OfflineAudioContext | null = null;
  async function decode(file: ScannedFile): Promise<AudioBuffer & { _repaired?: boolean; _srcRate?: number }> {
    decodeCtx = decodeCtx || new OfflineAudioContext(2, 1, RATE);
    const ab = await file.arrayBuffer();
    try {
      return await decodeCtx.decodeAudioData(ab.slice(0));
    } catch {
      const w = parseWavLoose(ab);
      const chs = Math.min(2, w.channels.length);
      const src = new AudioBuffer({ numberOfChannels: chs, length: w.frames, sampleRate: w.rate });
      for (let c = 0; c < chs; c++) src.copyToChannel(new Float32Array(w.channels[c]), c);
      let buf = src;
      if (w.rate !== RATE) {
        const oc = new OfflineAudioContext(chs, Math.max(1, Math.ceil((w.frames * RATE) / w.rate)), RATE);
        const n = oc.createBufferSource();
        n.buffer = src;
        n.connect(oc.destination);
        n.start();
        buf = await oc.startRendering();
      }
      const out = buf as AudioBuffer & { _repaired?: boolean; _srcRate?: number };
      out._repaired = true;
      out._srcRate = w.rate;
      return out;
    }
  }

  async function sampleEntryToBuffer(s: F.SampleEntry): Promise<AudioBuffer> {
    const pcm = F.samplePCM(s);
    const chs = Math.min(2, pcm.channels.length);
    const src = new AudioBuffer({ numberOfChannels: chs, length: Math.max(1, pcm.frames), sampleRate: pcm.rate });
    for (let c = 0; c < chs; c++) src.copyToChannel(new Float32Array(pcm.channels[c]), c);
    if (pcm.rate === RATE) return src;
    const oc = new OfflineAudioContext(chs, Math.max(1, Math.ceil((pcm.frames * RATE) / pcm.rate)), RATE);
    const n = oc.createBufferSource();
    n.buffer = src;
    n.connect(oc.destination);
    n.start();
    return oc.startRendering();
  }

  function toPCM(buf: AudioBuffer, item: BankItem) {
    const chs = Math.min(2, buf.numberOfChannels);
    const mono = B.opts.mono || chs === 1;
    const L = buf.getChannelData(0);
    const R = chs > 1 ? buf.getChannelData(1) : L;
    let a = 0;
    let b = buf.length;
    if (B.opts.trim) {
      const th = 0.0015;
      while (a < b && Math.abs(L[a]) < th && Math.abs(R[a]) < th) a++;
      while (b > a && Math.abs(L[b - 1]) < th && Math.abs(R[b - 1]) < th) b--;
      a = Math.max(0, a - 32);
      b = Math.min(buf.length, b + 256);
    }
    const frames = Math.max(2, b - a);
    let peak = 0;
    for (let i = a; i < b; i++) {
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (v > peak) peak = v;
    }
    const g = B.opts.normalize && peak > 0 ? 0.98 / peak : 1;
    const ch = mono ? 1 : 2;
    const pcm = new Int16Array(frames * ch);
    const q = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * g * 32767)));
    if (mono) {
      for (let i = 0; i < frames; i++) pcm[i] = q(chs > 1 ? (L[a + i] + R[a + i]) * 0.5 : L[a + i]);
    } else {
      for (let i = 0; i < frames; i++) {
        pcm[2 * i] = q(L[a + i]);
        pcm[2 * i + 1] = q(R[a + i]);
      }
    }
    item.pcm = pcm;
    item.channels = ch;
    item.frames = frames;
    item.srcChannels = buf.numberOfChannels;
    item.bytes = pcm.length * 2;
    const mx = new Float32Array(Math.min(frames, Math.round(RATE * 1.5)));
    for (let i = 0; i < mx.length; i++) {
      mx[i] = ch === 2 ? (pcm[2 * i] + pcm[2 * i + 1]) / 65536 : pcm[i] / 32768;
    }
    item.feat = features(mx);
  }

  let model: DrumModel | null = null;
  let modelLib: F.SampleLibrary | null = null;

  function getModel(): DrumModel | null {
    const lib = getLib();
    if (model && modelLib === lib) return model;
    const ex: { f: AudioFeatures; cat: number; name: string }[] = [];
    if (lib) {
      for (const s of lib.samples) {
        if (s.index >= FIRST_SLOT || !DRUM_CATS.includes(s.category)) continue;
        try {
          const p = F.samplePCM(s);
          const f = features(toMono44(p.channels, p.rate));
          if (f) ex.push({ f, cat: s.category, name: s.name });
        } catch {}
      }
    }
    model = ex.length >= 20 ? trainModel(ex) : null;
    modelLib = lib;
    return model;
  }

  function soundCategory(it: BankItem): { cat: number; conf: number; like?: string } {
    if (!it.feat) return { cat: 13, conf: 0 };
    const m = getModel();
    if (m) {
      const r = predict(m, it.feat);
      const f = it.feat;
      if (r.cat === 5 && f.t20 > 0.9 && f.high + f.mid > 0.6) r.cat = 6;
      else if (r.cat === 6 && f.t20 < 0.2) r.cat = 5;
      return r;
    }
    const heur = classifyDrum(it.feat);
    return { cat: heur.cat, conf: heur.conf, like: 'spectral profile' };
  }

  function classify(it: BankItem) {
    if (it.catSrc === 'manual') return;
    const byName = guessCategory(it.path);
    const snd = soundCategory(it);
    it.soundCat = snd.cat;
    it.soundConf = snd.conf;
    it.soundLike = snd.like;
    if (B.opts.detect === 'sound' || (B.opts.detect === 'name' && byName == null)) {
      it.cat = snd.cat;
      it.catSrc = 'sound';
    } else {
      it.cat = byName ?? 17;
      it.catSrc = byName != null ? 'name' : 'none';
    }
  }

  function reclassifyAll() {
    B.items.forEach(classify);
    assign();
    renderAll();
  }

  async function addFiles(list: ScannedFile[]) {
    const allFiles = list.filter((f) => /\.all$/i.test(f.name) && !f.name.startsWith('._') && !f.name.startsWith('.'));
    const files = list.filter((f) => AUDIO_EXT.test(f.name) && !f.name.startsWith('._') && !f.name.startsWith('.'));
    if (!allFiles.length && !files.length) {
      toast('No audio or .all files found (WAV, AIFF, FLAC, MP3, OGG, M4A, .all)');
      return;
    }
    if (B.busy) {
      toast('Still scanning the previous folder');
      return;
    }
    B.busy = true;
    const prog = $('#bkProgress');
    const known = new Set([...B.seen, ...B.items.map((i) => i.hash)]);

    for (const af of allFiles) {
      try {
        const ab = await af.arrayBuffer();
        const lib = onLoadLibraryFile(ab, af.name);
        model = null;
        modelLib = null;
        const userSamples = lib.samples.filter((s) => s.index >= FIRST_SLOT && s.index <= LAST_SLOT);
        let imported = 0;
        let allDups = 0;
        for (let k = 0; k < userSamples.length; k++) {
          const s = userSamples[k];
          prog.hidden = false;
          prog.querySelector('span')!.textContent = `Importing ${k + 1} / ${userSamples.length} from ${af.name}: ${s.name}`;
          (prog.querySelector('b') as HTMLElement).style.width = `${((k + 1) / userSamples.length) * 100}%`;
          try {
            const buf = await sampleEntryToBuffer(s);
            const wavBlob = F.sampleWavBlob(s);
            const safeName = asciiName(s.name || `Sample_${s.index + 1}`);
            const item: BankItem = {
              id: B.nextId++,
              file: new File([wavBlob], `${safeName}.wav`, { type: 'audio/wav' }),
              path: `${af.name}/${safeName}.wav`,
              group: null,
              name: safeName,
              cat: s.category,
              catSrc: 'manual',
              oneShot: s.oneShot,
              srcRate: s.fmt.rate,
              repaired: false,
              pcm: null,
              channels: 1,
              frames: 0,
              srcChannels: s.fmt.channels,
              bytes: 0,
              feat: null,
              hash: '',
              slot: null,
              over: null,
            };
            toPCM(buf, item);
            item.hash = hashPCM(item.pcm!);
            if (known.has(item.hash)) {
              allDups++;
              continue;
            }
            known.add(item.hash);
            B.items.push(item);
            imported++;
          } catch (e) {
            console.warn('sample import failed', s.name, e);
          }
          if (k % 6 === 5) await new Promise((r) => setTimeout(r, 0));
        }
        prog.hidden = true;
        if (userSamples.length) {
          toast(
            `Loaded ${lib.samples.length} samples from ${af.name} (${imported} user sample${imported === 1 ? '' : 's'} imported${allDups ? `, ${allDups} duplicate${allDups === 1 ? '' : 's'} skipped` : ''})`,
            4500
          );
        } else {
          toast(`Loaded ${lib.samples.length} factory samples from ${af.name}`, 4000);
        }
      } catch (e: any) {
        console.error(e);
        toast(`${af.name}: ${e.message || 'Could not load .all file'}`, 4000);
      }
    }

    if (!files.length) {
      prog.hidden = true;
      B.busy = false;
      assign();
      renderAll();
      renderFull();
      return;
    }

    let ok = 0;
    let fail = 0;
    const dirs = files.map((f) => (f._path || f.webkitRelativePath || f.name).split('/').slice(0, -1));
    let depth = 0;
    while (dirs.every((d) => d.length > depth && d[depth] === dirs[0][depth])) depth++;
    const groupOf = (k: number) => (dirs[k].length > depth ? dirs[k][depth] : null);
    const batchGroups = new Set(files.map((_, k) => groupOf(k)).filter(Boolean));
    const byDir = new Map<string, number[]>();
    files.forEach((f, k) => {
      const d = dirs[k].join('/');
      if (!byDir.has(d)) byDir.set(d, []);
      byDir.get(d)!.push(k);
    });
    const dirKeys = [...byDir.keys()].sort(natural);
    dirKeys.forEach((d) => byDir.get(d)!.sort((a, b) => natural(files[a].name, files[b].name)));
    const order: number[] = [];
    for (let r = 0; order.length < files.length; r++) {
      for (const d of dirKeys) {
        const k = byDir.get(d)![r];
        if (k != null) order.push(k);
      }
    }
    const auto = B.opts.split;
    let stopped: 'memory' | 'slots' | null = null;
    let misfits = 0;
    let dups = 0;
    let exported = 0;
    let repaired = 0;
    const grouped = batchGroups.size >= 2 && B.opts.folderPads;

    for (let q = 0; q < order.length; q++) {
      const k = order[q];
      const f = files[k];
      const path = f._path || f.webkitRelativePath || f.name;
      prog.hidden = false;
      prog.querySelector('span')!.textContent = `Converting ${q + 1} / ${files.length}: ${path}`;
      (prog.querySelector('b') as HTMLElement).style.width = `${((q + 1) / files.length) * 100}%`;
      try {
        const buf = await decode(f);
        const item: BankItem = {
          id: B.nextId++,
          file: f,
          path,
          group: groupOf(k),
          name: asciiName(f.name),
          cat: 17,
          oneShot: true,
          srcRate: buf._srcRate || buf.sampleRate,
          repaired: !!buf._repaired,
          pcm: null,
          channels: 1,
          frames: 0,
          srcChannels: 1,
          bytes: 0,
          feat: null,
          hash: '',
          slot: null,
          over: null,
        };
        toPCM(buf, item);
        item.hash = hashPCM(item.pcm!);
        if (known.has(item.hash)) {
          dups++;
          continue;
        }
        known.add(item.hash);
        classify(item);
        B.items.push(item);
        ok++;
        if (item.repaired) repaired++;
        if (auto) {
          assign();
          if (item.over === 'memory') misfits++;
          const free = budget() - B.used;
          const minFit = B.opts.limitLen ? Math.round(RATE * Math.min(B.opts.maxLen, 0.25)) * 2 : 22050;
          if (free < minFit || misfits >= 8) stopped = 'memory';
          else if (placed().length >= LAST_SLOT - FIRST_SLOT + 1) stopped = 'slots';
        }
        if (!stopped && B.gen.unique) {
          if (!auto) assign();
          if (grouped) applyFolderProgram();
          lockPatterns();
        }
      } catch (e) {
        console.warn('decode failed', path, e);
        fail++;
      }
      if (stopped) {
        if (await finalizeBank(stopped, grouped)) exported++;
        stopped = null;
        misfits = 0;
      }
      if (q % 4 === 3) {
        if (!auto) assign();
        renderList();
        renderMeter();
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    (prog.querySelector('b') as HTMLElement).style.width = '100%';
    prog.hidden = true;
    B.busy = false;
    assign();
    if (grouped) applyFolderProgram();
    if (exported && placed().length) {
      await finalizeBank('end', grouped);
      exported++;
    }
    renderAll();
    renderFull();
    const extra = `${repaired ? `, ${repaired} WAV header${repaired === 1 ? '' : 's'} repaired` : ''}${dups ? `, ${dups} duplicate${dups === 1 ? '' : 's'} skipped` : ''}${fail ? `, ${fail} could not be decoded` : ''}`;
    if (exported) toast(`Done: ${exported} bank${exported === 1 ? '' : 's'} exported${extra}`, 5000);
    else toast(`Scanned ${ok} sample${ok === 1 ? '' : 's'}${extra}${grouped ? ` · ${Math.min(16, folderList().length)} folders mapped to pads` : ''}`);
  }

  async function finalizeBank(reason: string, grouped: boolean) {
    assign();
    if (grouped) applyFolderProgram();
    const used = placed();
    if (!used.length) return false;
    renderAll();
    lockPatterns(true);
    const n = writePatterns();
    if (!n) return false;
    const bank = B.bankNo;
    const fname = `${B.gen.prefix}_Bank${pad2(bank)}_SD.zip`;
    const zip = await bankZip(n);
    download(zip, fname);
    B.banks.push({
      bank,
      fname,
      zip,
      reason,
      samples: used.length,
      bytes: B.used,
      patterns: n,
      first: patName(0),
      last: patName(n - 1),
      cats: (B.blocks || []).map((b) => `${CAT_SHORT[b.cat]} ${b.n}`).join(' · '),
    });
    for (const it of used) {
      B.seen.add(it.hash);
      it.pcm = null;
    }
    B.locked = [];
    const gone = new Set(used);
    B.items = B.items.filter((i) => !gone.has(i));
    B.gen.nameBase += n;
    B.bankNo++;
    B.preview = 0;
    assign();
    renderAll();
    renderFull();
    toast(`Bank ${bank} saved: ${used.length} samples, ${fmtMB(B.banks[B.banks.length - 1].bytes)}, patterns ${B.banks[B.banks.length - 1].first}–${B.banks[B.banks.length - 1].last}`, 4000);
    await new Promise((r) => setTimeout(r, 400));
    return true;
  }

  function renderFull() {
    const box = $('#bkFull');
    if (!box) return;
    box.hidden = !B.banks.length;
    if (!B.banks.length) return;
    box.innerHTML = '';
    box.append(
      el(
        'div',
        { class: 'bk-fullhead' },
        el('b', { text: `${B.banks.length} bank${B.banks.length === 1 ? '' : 's'} saved` }),
        el('span', { class: 'hint', text: `Each sample is used in one bank only. Now filling bank ${B.bankNo}.` })
      )
    );
    for (const b of B.banks) {
      box.append(
        el(
          'div',
          { class: 'bk-bankrow' },
          el('span', { class: 'mono', text: `Bank ${pad2(b.bank)}` }),
          el('span', {
            text: `${b.samples} samples · ${fmtMB(b.bytes)} · ${b.first}–${b.last} (${b.patterns} patterns)${b.reason === 'slots' ? ' · 499 slots full' : b.reason === 'memory' ? ` · ${B.opts.capMB} MB reached` : ''}`,
            title: b.cats,
          }),
          el('button', { class: 'btn sm', text: 'Download', onclick: () => download(b.zip, b.fname) })
        )
      );
    }
  }

  async function reprocessAll() {
    if (!B.items.length) return;
    B.busy = true;
    const prog = $('#bkProgress');
    for (let k = 0; k < B.items.length; k++) {
      const it = B.items[k];
      prog.hidden = false;
      prog.querySelector('span')!.textContent = `Re-converting ${k + 1} / ${B.items.length}`;
      (prog.querySelector('b') as HTMLElement).style.width = `${((k + 1) / B.items.length) * 100}%`;
      try {
        toPCM(await decode(it.file), it);
        classify(it);
      } catch {}
      if (k % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
    prog.hidden = true;
    B.busy = false;
    assign();
    renderAll();
  }

  async function filesFromDataTransfer(dt: DataTransfer): Promise<ScannedFile[]> {
    const entries = [...dt.items]
      .map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry())
      .filter((e): e is FileSystemEntry => !!e);
    if (!entries.length) return [...dt.files];
    const out: ScannedFile[] = [];
    const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
      if (entry.isFile) {
        const f = await new Promise<ScannedFile>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
        f._path = path + entry.name;
        out.push(f);
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        let batch: FileSystemEntry[];
        do {
          batch = await new Promise<FileSystemEntry[]>((res) => reader.readEntries(res, () => res([])));
          for (const e of batch) await walk(e, path + entry.name + '/');
        } while (batch.length);
      }
    };
    for (const e of entries) await walk(e, '');
    return out;
  }

  function factoryBytes() {
    const lib = getLib();
    if (!B.opts.keepFactory || !lib || lib.isStarter) return 0;
    return lib.samples.filter((s) => s.index < FIRST_SLOT).reduce((a, s) => a + s.data.size, 0);
  }

  function assign() {
    const order = (c: number) => CAT_ORDER.indexOf(c);
    const byName = (a: BankItem, b: BankItem) => a.name.localeCompare(b.name, undefined, { numeric: true });
    for (const it of B.items) {
      it.slot = null;
      it.over = null;
    }
    const cand = B.items.filter((it) => {
      if (B.opts.limitLen && it.frames / RATE > B.opts.maxLen + 1e-9) {
        it.over = 'long';
        return false;
      }
      return true;
    });
    const groups = new Map<number, BankItem[]>();
    for (const it of [...cand].sort(
      (a, b) => order(a.cat) - order(b.cat) || (b.lockedIn ? 1 : 0) - (a.lockedIn ? 1 : 0) || byName(a, b)
    )) {
      if (!groups.has(it.cat)) groups.set(it.cat, []);
      groups.get(it.cat)!.push(it);
    }
    const cats = [...groups.keys()];
    const total = LAST_SLOT - FIRST_SLOT + 1;
    const blocks = B.opts.layout === 'blocks' && cats.length > 0;
    const bsize = blocks ? Math.floor(total / cats.length) : total;
    const cap = new Map(
      cats.map((c, i) => [c, blocks ? (i === cats.length - 1 ? total - bsize * (cats.length - 1) : bsize) : total])
    );
    let used = factoryBytes();
    let count = 0;
    const chosen = new Map<number, BankItem[]>(cats.map((c) => [c, []]));
    const take = (c: number, it: BankItem) => {
      if (count >= total || chosen.get(c)!.length >= cap.get(c)!) {
        it.over = 'slots';
        return;
      }
      if (used + it.bytes > budget()) {
        it.over = 'memory';
        return;
      }
      chosen.get(c)!.push(it);
      used += it.bytes;
      count++;
    };
    if (B.opts.balance) {
      const maxLen = Math.max(0, ...cats.map((c) => groups.get(c)!.length));
      for (let r = 0; r < maxLen; r++) {
        for (const c of cats) {
          const it = groups.get(c)![r];
          if (it) take(c, it);
        }
      }
    } else {
      for (const c of cats) for (const it of groups.get(c)!) take(c, it);
    }

    B.blocks = [];
    let slot = FIRST_SLOT;
    cats.forEach((c, i) => {
      const list = chosen.get(c)!;
      if (!list.length && !blocks) return;
      if (blocks) slot = FIRST_SLOT + i * bsize;
      else if (i && B.opts.layout !== 'packed') {
        const a = +B.opts.layout;
        slot = FIRST_SLOT + Math.ceil((slot - FIRST_SLOT) / a) * a;
      }
      const s0 = slot;
      list.forEach((it) => (it.slot = slot++));
      B.blocks.push({ cat: c, start: s0, size: blocks ? cap.get(c)! : list.length, n: list.length, of: groups.get(c)!.length });
    });
    if (!blocks) {
      for (const b of B.blocks) {
        if (b.start + b.n - 1 > LAST_SLOT) {
          for (const it of chosen.get(b.cat)!) {
            if (it.slot != null && it.slot > LAST_SLOT) {
              it.slot = null;
              it.over = 'slots';
              used -= it.bytes;
            }
          }
        }
      }
    }
    B.used = used;
  }

  const placed = () => B.items.filter((i) => i.slot != null).sort((a, b) => a.slot! - b.slot!);
  const byCat = () => {
    const m = new Map<number, BankItem[]>();
    for (const it of placed()) {
      if (!m.has(it.cat)) m.set(it.cat, []);
      m.get(it.cat)!.push(it);
    }
    return m;
  };

  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  function folderList() {
    for (const i of B.items) if (i.group) B.folders.add(i.group);
    return [...B.folders].sort(natural);
  }
  const padNumOf = (name: string) => {
    const m = /^\s*(?:pad\s*)?(\d{1,2})(?!\d)/i.exec(name);
    const n = m ? +m[1] : 0;
    return n >= 1 && n <= 16 ? n : 0;
  };
  const progSelRef: { el?: HTMLSelectElement } = {};

  function applyFolderProgram() {
    const folders = folderList();
    if (!folders.length) return;
    const pads = B.pads.map((pd) => ({ ...pd, folder: null as string | null }));
    const rest: string[] = [];
    for (const f of folders) {
      const n = padNumOf(f);
      if (n && !pads[n - 1].folder) pads[n - 1].folder = f;
      else rest.push(f);
    }
    let k = 0;
    for (const f of rest) {
      while (k < 16 && pads[k].folder) k++;
      if (k >= 16) break;
      pads[k].folder = f;
    }
    pads.forEach((pd) => {
      if (pd.folder) pd.cat = folderCat(pd.folder);
    });
    B.pads = pads;
    B.program = 'From folders';
    if (progSelRef.el) progSelRef.el.value = 'From folders';
  }

  function folderCat(f: string) {
    const c: Record<number, number> = {};
    B.items.filter((i) => i.group === f).forEach((i) => (c[i.cat] = (c[i.cat] || 0) + 1));
    const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    return top ? +top[0] : guessCategory(f) ?? 17;
  }

  const padKey = (pd: PadConfig) => (pd.folder ? 'f:' + pd.folder : 'c:' + pd.cat) + (pd.maxLen ? '|<' + pd.maxLen : '');
  const lenOf = (it: BankItem) => it.frames / RATE;
  const factoryLen = (s: F.SampleEntry) => s.data.size / ((s.fmt && s.fmt.blockAlign) || (s.stereo ? 4 : 2)) / (s.rate || RATE);

  function sourceList(pd: PadConfig, flag?: { long?: boolean }) {
    const base = pd.folder
      ? placed().filter((i) => i.group === pd.folder).sort((a, b) => natural(a.path, b.path))
      : byCat().get(pd.cat) || [];
    if (!pd.maxLen || !base.length) return base;
    const byLen = [...base].sort((a, b) => lenOf(a) - lenOf(b) || natural(a.name, b.name));
    const short = byLen.filter((i) => lenOf(i) <= pd.maxLen! + 1e-9);
    if (flag) flag.long = !short.length;
    return short.length ? short : byLen.slice(0, Math.max(1, Math.ceil(byLen.length / 4)));
  }

  type PackSourceRef = { kind: 'item'; item: BankItem } | { kind: 'factory'; factory: F.SampleEntry };
  const libFeatCache = new WeakMap<F.SampleEntry, AudioFeatures | null>();
  const getLibFeat = (s: F.SampleEntry) => {
    if (!libFeatCache.has(s)) libFeatCache.set(s, extractSampleFeatures(s));
    return libFeatCache.get(s) || null;
  };

  function buildPackPlan(): (PlanSlot | null)[][] {
    const all = placed();
    const lib = getLib();
    const m = getModel();
    const maxPatterns = Math.max(1, 250 - (B.gen.start - 1));
    const libUserSamples = lib ? lib.samples.filter((s) => s.index >= FIRST_SLOT && s.index <= LAST_SLOT) : [];
    const primary: PopulateSample<PackSourceRef>[] = all.length
      ? all.map((it) => {
          const sim = scoreKickSnareSimilarity(it.feat, it.cat, it.name, m);
          return {
            slot: it.slot!,
            name: it.name,
            category: sim.cat,
            kickSim: sim.kickSim,
            snareSim: sim.snareSim,
            ref: { kind: 'item', item: it },
          };
        })
      : libUserSamples.map((s) => {
          const sim = scoreKickSnareSimilarity(getLibFeat(s), s.category, s.name, m);
          return {
            slot: s.index,
            name: s.name,
            category: sim.cat,
            kickSim: sim.kickSim,
            snareSim: sim.snareSim,
            ref: { kind: 'factory', factory: s },
          };
        });
    const res = planAutoPopulatePatterns({
      samples: primary,
      maxPatterns,
    });
    if (!res.patterns.length) return [B.pads.map(() => null)];
    return res.patterns.map((row) =>
      row.map((cell): PlanSlot | null => {
        if (!cell) return null;
        if (cell.ref.kind === 'item') {
          return {
            slot: cell.slot,
            name: cell.name,
            item: cell.ref.item,
            fallback: cell.fallback,
          };
        }
        return {
          slot: cell.slot,
          name: cell.name,
          factory: cell.ref.factory,
          fallback: cell.fallback,
        };
      })
    );
  }

  function buildPlan(): (PlanSlot | null)[][] {
    if (B.gen.packAll) return buildPackPlan();
    const all = placed();
    const used = new Set<BankItem>();
    const usedF = new Set<F.SampleEntry>();
    const plan: (PlanSlot | null)[][] = [];
    const lib = getLib();
    const fact = B.opts.keepFactory && lib && !lib.isStarter ? lib.samples.filter((s) => s.index < FIRST_SLOT) : [];
    const baseKey = (pd: PadConfig) => (pd.folder ? 'f:' + pd.folder : 'c:' + pd.cat);
    const pools = B.pads.map((pd) => {
      const base = pd.folder
        ? all.filter((i) => i.group === pd.folder).sort((a, b) => natural(a.path, b.path))
        : byCat().get(pd.cat) || [];
      if (!pd.maxLen) return { main: base, late: [] as BankItem[] };
      const byLen = [...base].sort((a, b) => lenOf(a) - lenOf(b) || natural(a.name, b.name));
      const shared = B.pads.some((q) => q !== pd && !q.maxLen && baseKey(q) === baseKey(pd));
      return {
        main: byLen.filter((i) => lenOf(i) <= pd.maxLen! + 1e-9),
        late: shared ? [] : byLen.filter((i) => lenOf(i) > pd.maxLen! + 1e-9),
      };
    });
    const hasOwn = pools.map((p) => p.main.length + p.late.length > 0);
    const maxP = 250 - (B.gen.start - 1);
    if (B.lockSig !== padSig()) B.locked = [];
    for (const lr of B.locked) {
      plan.push(
        lr.map((c): PlanSlot | null => {
          if (!c) return null;
          if (c.item) {
            used.add(c.item);
            return c.item.slot != null
              ? { slot: c.item.slot, name: c.item.name, item: c.item, fallback: false, tooLong: c.tooLong }
              : null;
          }
          if (c.factory) {
            usedF.add(c.factory);
            return { slot: c.factory.index, name: c.factory.name, factory: c.factory, fallback: true };
          }
          return null;
        })
      );
    }
    while (plan.length < maxP) {
      let fresh = 0;
      const row = B.pads.map((pd, i): PlanSlot | null => {
        const it = pools[i].main.find((x) => !used.has(x)) || pools[i].late.find((x) => !used.has(x));
        if (it) {
          used.add(it);
          fresh++;
          return {
            slot: it.slot!,
            name: it.name,
            item: it,
            fallback: false,
            tooLong: !!pd.maxLen && lenOf(it) > pd.maxLen + 1e-9,
          };
        }
        if (!hasOwn[i]) {
          let fl = fact.filter((s) => s.category === pd.cat && !usedF.has(s));
          if (pd.maxLen) {
            const sh = fl.filter((s) => factoryLen(s) <= pd.maxLen!);
            if (sh.length) fl = sh;
          }
          if (fl.length) {
            usedF.add(fl[0]);
            return { slot: fl[0].index, name: fl[0].name, factory: fl[0], fallback: true };
          }
        }
        return null;
      });
      if (!fresh && (plan.length || !row.some(Boolean))) break;
      plan.push(row);
      if (!fresh) break;
    }
    if (!plan.length) plan.push(B.pads.map(() => null));
    return plan;
  }

  const padSig = () => {
    const lib = getLib();
    const pCount = placed().length;
    const libUserLen = lib ? lib.samples.filter((s) => s.index >= FIRST_SLOT).length : 0;
    return (
      (B.gen.packAll
        ? `PACKALL:${pCount}:${libUserLen}:${lib?.size ?? 0}:${B.bankNo}`
        : B.pads.map(padKey).join('/') + `:${pCount}:${B.opts.keepFactory}:${B.locked.length}`) +
      '#' +
      B.gen.start
    );
  };
  let planCache: (PlanSlot | null)[][] | null = null;
  let planCacheSig = '';
  const getPlan = () => {
    const sig = padSig();
    if (!planCache || planCacheSig !== sig) {
      planCache = buildPlan();
      planCacheSig = sig;
    }
    return planCache;
  };

  function lockPatterns(all = false) {
    if (B.gen.packAll) return 0;
    planCache = null;
    const plan = getPlan();
    const sig = padSig();
    if (B.lockSig !== sig) {
      B.locked = [];
      B.lockSig = sig;
    }
    const own = B.pads.map((_pd, i) => plan.some((r) => r[i] && r[i]!.item));
    let k = B.locked.length;
    let added = 0;
    for (; k < plan.length; k++) {
      const row = plan[k];
      if (!row.some((c) => c && c.item)) break;
      if (!all && row.some((c, i) => own[i] && !(c && c.item))) break;
      B.locked.push(
        row.map((c) => (c ? (c.item ? { item: c.item, tooLong: c.tooLong } : { factory: c.factory }) : null))
      );
      row.forEach((c) => c && c.item && (c.item.lockedIn = true));
      added++;
    }
    planCache = null;
    if (added && !all) {
      writePatterns();
      renderGen();
    }
    return added;
  }

  function padSamples(p: number): (PlanSlot | null)[] {
    if (B.gen.unique || B.gen.packAll) return getPlan()[p] || B.pads.map(() => null);
    const occ: Record<string, number> = {};
    const counts: Record<string, number> = {};
    B.pads.forEach((pd) => (counts[padKey(pd)] = (counts[padKey(pd)] || 0) + 1));
    const userAll = placed();
    return B.pads.map((pd, idx) => {
      const key = padKey(pd);
      const o = (occ[key] = (occ[key] ?? -1) + 1);
      const m = counts[key];
      const flag: { long?: boolean } = {};
      const list = sourceList(pd, flag);
      if (list.length) {
        const it = list[(p * m + o) % list.length];
        return { slot: it.slot!, name: it.name, item: it, fallback: false, tooLong: !!flag.long };
      }
      const lib = getLib();
      if (B.opts.keepFactory && lib && !lib.isStarter) {
        let fl = lib.samples.filter((s) => s.index < FIRST_SLOT && s.category === pd.cat);
        if (pd.maxLen) {
          const sh = fl.filter((s) => factoryLen(s) <= pd.maxLen!);
          if (sh.length) fl = sh;
        }
        if (fl.length) {
          const s = fl[(p * m + o) % fl.length];
          return { slot: s.index, name: s.name, factory: s, fallback: true };
        }
      }
      if (userAll.length) {
        const it = userAll[(p * 16 + idx) % userAll.length];
        return { slot: it.slot!, name: it.name, item: it, fallback: true };
      }
      return null;
    });
  }

  function autoCount() {
    if (B.gen.unique || B.gen.packAll) return Math.min(250, getPlan().length);
    const counts: Record<string, number> = {};
    const lists: Record<string, number> = {};
    B.pads.forEach((pd) => {
      const k = padKey(pd);
      counts[k] = (counts[k] || 0) + 1;
      lists[k] = sourceList(pd).length;
    });
    let n = 1;
    for (const k of Object.keys(counts)) if (lists[k]) n = Math.max(n, Math.ceil(lists[k] / counts[k]));
    return Math.min(250, n);
  }

  const genCount = () => {
    if (!B.gen.packAll) planCache = null;
    return Math.max(
      1,
      Math.min(
        250 - (B.gen.start - 1),
        B.gen.packAll || B.gen.auto || B.gen.unique
          ? B.gen.packAll || B.gen.auto
            ? autoCount()
            : Math.min(B.gen.count || 1, autoCount())
          : B.gen.count || 1
      )
    );
  };

  const patName = (k: number) => `${B.gen.prefix}${pad3(B.gen.nameBase + k + 1)}`.slice(0, 16);

  function templatePattern() {
    const file = getFile()!;
    const t =
      file.patterns.find((p) => p.name.trim() === 'Init Pattern' && p.isEmpty) ||
      file.patterns.find((p) => p.isEmpty) ||
      file.patterns[0];
    return t.data;
  }

  function writePatterns() {
    const file = getFile();
    if (!file) {
      toast('Load a pattern set first');
      return 0;
    }
    const hasUserLib = getLib()?.samples.some((s) => s.index >= FIRST_SLOT) ?? false;
    if (B.gen.packAll && !placed().length && !hasUserLib) {
      toast('No user samples (slots 501–999) found — scan sample folders or load a .all with user samples first', 4500);
      return 0;
    }
    if (!placed().length && !B.opts.keepFactory && !(B.gen.packAll && hasUserLib)) {
      toast('Scan a sample folder first');
      return 0;
    }
    const tpl = templatePattern().slice(0);
    const n = genCount();
    for (const idx of B.written) file.patterns[idx] = new F.Pattern(tpl.slice(0));
    B.written = new Set();
    for (let k = 0; k < n; k++) {
      const idx = B.gen.start - 1 + k;
      const data = tpl.slice(0);
      const pat = new F.Pattern(data);
      pat.name = patName(k);
      pat.tempo = B.gen.tempo;
      pat.length = 1;
      const map = padSamples(k);
      const rowCats: (number | null)[] = [];
      for (let i = 0; i < 16; i++) {
        const part = pat.part(i);
        const m = map[i];
        for (let s = 0; s < 64; s++) part.step(s).clear();
        if (!m) {
          rowCats.push(null);
          if (B.gen.unique || B.gen.packAll) part.mute = true;
          continue;
        }
        const mCat = m.item ? m.item.cat : m.factory ? m.factory.category : B.pads[i].cat;
        rowCats.push(B.gen.packAll ? (i === 0 || i === 1 ? 2 : i === 4 || i === 5 ? 3 : mCat) : mCat);
        part.osc = m.slot;
        part.pitch = 0;
        part.mute = false;
        const isLong = [14, 15, 16].includes(mCat);
        part.voiceAssign = isLong ? 1 : part.voiceAssign;
        part.egOn = false;
        part.decay = 127;
        if (B.gen.groove === 'starter' && !B.gen.packAll) {
          let steps = STARTER[B.pads[i].cat] || [];
          if (B.pads[i].cat === 5 && B.pads.slice(0, i).some((p) => p.cat === 5)) steps = [6, 14];
          if (B.pads[i].cat === 13 && B.pads.slice(0, i).some((p) => p.cat === 13)) steps = [7, 15];
          if (B.pads[i].cat === 15 && !B.pads.slice(0, i).some((p) => p.cat === 15)) steps = [];
          for (const s of steps) {
            const st = part.step(s);
            st.on = true;
            st.trig = true;
            st.gate = 72;
            st.velocity = s % 4 === 0 ? 110 : 90;
            st.setNote(0, B.pads[i].note);
          }
        }
      }
      if (B.gen.groove === 'starter' && B.gen.packAll) {
        applyStarterBeatToPattern(pat, rowCats, B.pads.map((pd) => pd.note));
      }
      file.patterns[idx] = pat;
      B.written.add(idx);
    }
    onPatternsWritten(B.gen.start - 1);
    return n;
  }

  function autoPopulatePatterns() {
    const userCount = placed().length || (getLib()?.samples.filter((s) => s.index >= FIRST_SLOT).length ?? 0);
    if (!userCount) {
      toast('No user samples (slots 501–999) found — scan sample folders or load a .all file with user samples first', 4500);
      return;
    }
    B.gen.packAll = true;
    B.gen.unique = true;
    B.gen.auto = true;
    B.program = 'All 16 pads (no repeats)';
    if (progSelRef.el) progSelRef.el.value = B.program;
    B.pads = PROGRAMS[B.program].map((cat, i) => ({
      cat,
      note: B.pads[i]?.note ?? 60,
      folder: null,
      maxLen: B.pads[i]?.maxLen ?? null,
    }));
    planCache = null;
    const n = writePatterns();
    renderPads();
    renderGen();
    if (n) {
      toast(
        `Analyzed ${userCount} user sample${userCount === 1 ? '' : 's'} → auto-populated ${n} pattern${n === 1 ? '' : 's'} (every pad 1–16, kick-like on 1–2, snare-like on 5–6)`,
        4500
      );
    }
  }

  function fallbackLibUserSamples(): F.SampleEntry[] {
    if (placed().length) return [];
    const lib = getLib();
    return lib ? lib.samples.filter((s) => s.index >= FIRST_SLOT && s.index <= LAST_SLOT) : [];
  }

  function libSampleToInt16(s: F.SampleEntry): { pcm: Int16Array; channels: number; rate: number } {
    const p = F.samplePCM(s);
    const ch = Math.min(2, p.channels.length);
    const pcm = new Int16Array(p.frames * ch);
    for (let i = 0; i < p.frames; i++) {
      for (let c = 0; c < ch; c++) {
        const v = Math.max(-1, Math.min(1, p.channels[c][i] || 0));
        pcm[i * ch + c] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      }
    }
    return { pcm, channels: ch, rate: p.rate || RATE };
  }

  function buildLibraryBlob() {
    const entries: { index: number; bytes: Uint8Array }[] = [];
    const lib = getLib();
    if (B.opts.keepFactory && lib && !lib.isStarter) {
      lib.samples
        .filter((s) => s.index < FIRST_SLOT)
        .forEach((s) => entries.push({ index: s.index, bytes: F.cleanSampleRiffBytes(s) }));
    }
    const used = placed();
    if (used.length) {
      for (const it of used) {
        entries.push({
          index: it.slot!,
          bytes: F.makeSampleRiff({
            index: it.slot!,
            name: it.name,
            category: it.cat,
            pcm: it.pcm!,
            channels: it.channels,
            rate: RATE,
            oneShot: it.oneShot,
          }),
        });
      }
    } else {
      for (const s of fallbackLibUserSamples()) {
        entries.push({ index: s.index, bytes: F.cleanSampleRiffBytes(s) });
      }
    }
    return F.buildSampleAll(entries);
  }

  async function exportSamples() {
    const blob = buildLibraryBlob();
    const userCount = placed().length || fallbackLibUserSamples().length;
    download(blob, 'e2sSample.all');
    toast(`e2sSample.all: ${userCount} user samples (slots 501–999), ${fmtMB(blob.size)}`);
  }

  async function exportPatterns() {
    const n = writePatterns();
    if (!n) return;
    download(F.buildAllPattern(getFile()!), 'electribe_sampler_allpattern.e2sallpat');
    toast(`Wrote ${n} patterns (${patName(0)}–${patName(n - 1)})`);
  }

  async function exportZip(auto = false) {
    const n = writePatterns();
    if (!n) return;
    const zip = await bankZip(n);
    const userCount = placed().length || fallbackLibUserSamples().length;
    download(zip, `${B.gen.prefix}_Bank${pad2(B.bankNo)}_SD.zip`);
    toast(
      auto
        ? `Bank full: exported ${userCount} samples and ${n} patterns (${patName(0)}–${patName(n - 1)})`
        : 'SD card package ready',
      auto ? 5000 : 2600
    );
  }

  function sdFolders(): string[] {
    if (B.opts.firmware === 'stock') return ['KORG/electribe sampler'];
    if (B.opts.firmware === 'both') return ['KORG/hacktribe', 'KORG/electribe sampler'];
    return ['KORG/hacktribe'];
  }

  async function bankZip(n: number) {
    const lib = new Uint8Array(await buildLibraryBlob().arrayBuffer());
    const pat = new Uint8Array(await F.buildAllPattern(getFile()!).arrayBuffer());
    const readmeBytes = new TextEncoder().encode(readme(n));
    const files: { name: string; data: Uint8Array }[] = [];
    for (const dir of sdFolders()) {
      files.push(
        { name: `${dir}/Sample/e2sSample.all`, data: lib },
        { name: `${dir}/electribe_sampler_allpattern.e2sallpat`, data: pat },
        { name: `${dir}/README.txt`, data: readmeBytes }
      );
    }
    if (B.opts.cleanWav) {
      const seenName = new Set<string>();
      const used = placed();
      if (used.length) {
        for (const it of used) {
          let nm = `${it.slot! + 1} ${it.name}`.replace(/[\\/:*?"<>|]+/g, '_').trim();
          while (seenName.has(nm)) nm += '_';
          seenName.add(nm);
          files.push({
            name: `Re-saved WAV/Bank${pad2(B.bankNo)}/${nm}.wav`,
            data: makePlainWav(it.pcm!, it.channels, RATE),
          });
        }
      } else {
        for (const s of fallbackLibUserSamples()) {
          let nm = `${s.index + 1} ${s.name}`.replace(/[\\/:*?"<>|]+/g, '_').trim();
          while (seenName.has(nm)) nm += '_';
          seenName.add(nm);
          const conv = libSampleToInt16(s);
          files.push({
            name: `Re-saved WAV/Bank${pad2(B.bankNo)}/${nm}.wav`,
            data: makePlainWav(conv.pcm, conv.channels, conv.rate),
          });
        }
      }
    }
    return makeZip(files);
  }

  function readme(n: number) {
    const used = placed();
    const libUser = used.length ? [] : fallbackLibUserSamples();
    const userCount = used.length || libUser.length;
    const lastSlot = used.length
      ? used[used.length - 1].slot! + 1
      : libUser.length
        ? libUser[libUser.length - 1].index + 1
        : 501;
    const userBytes = used.length
      ? B.used || 0
      : factoryBytes() + libUser.reduce((a, s) => a + s.data.size, 0);
    const dirs = sdFolders();
    return (
      `Electribe Sampler / Hacktribe bank ${String(B.bankNo).padStart(2, '0')} created with e2s Web Sampler\r\n` +
      `Format your SD card inside the Electribe (DATA UTILITY > CARD FORMAT) before copying files.\r\n\r\n` +
      `1. Copy the KORG folder to the root of the SD card (merge with any existing KORG folder).\r\n` +
      dirs.map((d) => `   ${d}/Sample/e2sSample.all loads automatically on boot.\r\n`).join('') +
      `   Back up your own e2sSample.all first (DATA UTILITY > EXPORT ALL SAMPLE overwrites it).\r\n` +
      `2. Restart the electribe sampler with the card inserted.\r\n` +
      `3. Press MENU > DATA UTILITY > IMPORT ALL PATTERN and pick electribe_sampler_allpattern.\r\n` +
      `   This overwrites all 250 patterns in the device.\r\n\r\n` +
      `Patterns: ${patName(0)} to ${patName(n - 1)} start at pattern ${B.gen.start}.\r\n` +
      `User samples: ${userCount} in slots 501-${lastSlot}, 16-bit PCM (slots 1-500 left empty for Hacktribe synth oscillators).\r\n` +
      (B.opts.cleanWav
        ? `Re-saved WAV/ holds plain 16-bit copies of every user sample (no extra chunks), for loading one by one.\r\n`
        : '') +
      `Sample memory used: ${fmtMB(userBytes)} of ${fmtMB(budget())}${B.opts.keepFactory && !getLib()?.isStarter ? ' (factory presets kept)' : ' (user samples only)'}.\r\n`
    );
  }

  async function openInPlayer() {
    const n = writePatterns();
    if (!n) return;
    const buf = await buildLibraryBlob().arrayBuffer();
    onLibraryBuilt(F.parseSampleAll(buf), B.gen.start - 1, n);
  }

  let auditionSrc: AudioBufferSourceNode | null = null;
  async function audition(item: { factory?: F.SampleEntry; item?: BankItem; note?: number } | BankItem) {
    await engine.init();
    const c = engine.ctx!;
    if (auditionSrc) {
      try {
        auditionSrc.stop();
      } catch {}
    }
    let ab: AudioBuffer;
    const asPlan = item as { factory?: F.SampleEntry; item?: BankItem; note?: number };
    if (asPlan.factory) {
      const info = engine.sampleBuffer(asPlan.factory);
      ab = info.buf;
    } else {
      const it = asPlan.item || (item as BankItem);
      if (!it.pcm) return;
      ab = c.createBuffer(it.channels, it.frames, RATE);
      for (let ch = 0; ch < it.channels; ch++) {
        const d = ab.getChannelData(ch);
        for (let i = 0; i < it.frames; i++) d[i] = it.pcm[i * it.channels + ch] / 32768;
      }
    }
    const src = c.createBufferSource();
    const g = c.createGain();
    src.buffer = ab;
    g.gain.value = 0.8;
    src.connect(g);
    g.connect(engine.master);
    const note = asPlan.note ?? 60;
    src.playbackRate.value = Math.pow(2, (note - 60) / 12);
    src.start(c.currentTime + 0.01, 0, Math.min(ab.duration, 6));
    auditionSrc = src;
  }

  // ------------------------------------------------------------ UI
  const root = $('#bank');
  root.innerHTML = '';
  const dirInput = el('input', {
    type: 'file',
    webkitdirectory: true,
    directory: true,
    multiple: true,
    hidden: true,
  }) as HTMLInputElement;
  const fileInput = el('input', {
    type: 'file',
    multiple: true,
    accept: 'audio/*,.wav,.aif,.aiff,.flac,.mp3,.ogg,.m4a,.all',
    hidden: true,
  }) as HTMLInputElement;
  const allInput = el('input', {
    type: 'file',
    multiple: true,
    accept: '.all',
    hidden: true,
  }) as HTMLInputElement;
  dirInput.addEventListener('change', () => {
    addFiles([...(dirInput.files || [])]);
    dirInput.value = '';
  });
  fileInput.addEventListener('change', () => {
    addFiles([...(fileInput.files || [])]);
    fileInput.value = '';
  });
  allInput.addEventListener('change', () => {
    addFiles([...(allInput.files || [])]);
    allInput.value = '';
  });

  const left = el('section', { class: 'panel bk-left' });
  const right = el('div', { class: 'bk-right' });
  root.append(el('div', { class: 'bk-layout' }, left, right), dirInput, fileInput, allInput);

  const optBox = el('div', { class: 'bk-opts' });
  const opt = (key: keyof typeof B.opts, label: string, re = false, title = '') => {
    const b = el('button', {
      class: 'led-btn' + (B.opts[key] ? ' on' : ''),
      text: label,
      type: 'button',
      title,
      onclick: async () => {
        (B.opts[key] as boolean) = !B.opts[key];
        b.classList.toggle('on', !!B.opts[key]);
        if (re) await reprocessAll();
        else {
          assign();
          renderAll();
        }
      },
    });
    return b;
  };
  const lenInp = el('input', {
    type: 'number',
    min: 0.05,
    max: 60,
    step: 0.05,
    value: B.opts.maxLen,
    class: 'num',
    'aria-label': 'Maximum sample length in seconds',
  }) as HTMLInputElement;
  lenInp.addEventListener('change', () => {
    B.opts.maxLen = Math.max(0.05, Math.min(60, +lenInp.value || 1.5));
    lenInp.value = String(B.opts.maxLen);
    assign();
    renderAll();
  });
  const lenField = el(
    'div',
    { class: 'field' },
    el('span', { class: 'label', text: 'Max length (s)' }),
    el('div', { class: 'row nowrap' }, opt('limitLen', 'Exclude longer', false, 'Samples longer than this are left out of the bank and export'), lenInp)
  );
  const capInp = el('input', {
    type: 'number',
    min: 1,
    max: 24,
    step: 0.1,
    value: B.opts.capMB,
    class: 'num',
    'aria-label': 'Sample memory cap in MB',
  }) as HTMLInputElement;
  capInp.addEventListener('change', () => {
    B.opts.capMB = Math.max(1, Math.min(24, +capInp.value || 23.8));
    capInp.value = String(B.opts.capMB);
    assign();
    renderAll();
  });
  const capField = el(
    'label',
    { class: 'field' },
    el('span', { class: 'label', text: 'Memory cap (MB)' }),
    capInp
  );
  const alignSel = el('select', { 'aria-label': 'Slot layout' }) as HTMLSelectElement;
  [
    ['blocks', 'Equal blocks across 501–999'],
    ['packed', 'Packed from 501'],
    ['10', 'Packed, each category on x01'],
    ['50', 'Packed, blocks of 50'],
  ].forEach(([v, t]) => alignSel.append(el('option', { value: v, text: t })));
  alignSel.value = B.opts.layout;
  alignSel.addEventListener('change', () => {
    B.opts.layout = alignSel.value;
    assign();
    renderAll();
  });
  const detSel = el('select', { 'aria-label': 'Category detection' }) as HTMLSelectElement;
  [
    ['name', 'Name, then sound analysis'],
    ['sound', 'Sound analysis only'],
    ['nameonly', 'File and folder names only'],
  ].forEach(([v, t]) => detSel.append(el('option', { value: v, text: t })));
  detSel.value = B.opts.detect;
  detSel.addEventListener('change', () => {
    B.opts.detect = detSel.value;
    reclassifyAll();
  });

  const fwSel = el('select', { 'aria-label': 'SD card firmware folder' }) as HTMLSelectElement;
  [
    ['hacktribe', 'Hacktribe (KORG/hacktribe)'],
    ['stock', 'Stock E2S (KORG/electribe sampler)'],
    ['both', 'Both folders (Hacktribe + Stock E2S)'],
  ].forEach(([v, t]) => fwSel.append(el('option', { value: v, text: t })));
  fwSel.value = B.opts.firmware;
  fwSel.addEventListener('change', () => {
    B.opts.firmware = fwSel.value as 'hacktribe' | 'stock' | 'both';
    renderGen();
  });

  optBox.append(
    el('label', { class: 'field' }, el('span', { class: 'label', text: 'Target firmware' }), fwSel),
    opt('keepFactory', 'Keep factory presets (<501)', false, 'Off by default for Hacktribe (which forbids slots <501 in e2sSample.all). Only includes loaded stock factory samples.'),
    opt('mono', 'Convert to mono', true, 'Stereo samples use twice the memory'),
    opt('trim', 'Trim silence', true),
    opt('normalize', 'Normalize', true),
    lenField,
    capField,
    opt('split', 'Auto-save banks when full', false, 'When slots 501–999 or the memory cap are full, download that bank and keep scanning into a new bank with new samples'),
    opt('cleanWav', 'Include re-saved WAVs', false, 'Adds plain 16-bit 44.1 kHz copies of every user sample to the SD zip, for samples whose original headers the electribe rejects'),
    opt('balance', 'Equal share per category', false, 'Round-robin: each category gets the same number of samples until slots or memory run out'),
    el('label', { class: 'field' }, el('span', { class: 'label', text: 'Detect category by' }), detSel),
    el('label', { class: 'field' }, el('span', { class: 'label', text: 'Slot layout' }), alignSel)
  );

  const progSel = el('select', { 'aria-label': 'Pad program' }) as HTMLSelectElement;
  Object.keys(PROGRAMS).forEach((k) => progSel.append(el('option', { value: k, text: k })));
  progSel.append(
    el('option', { value: 'From folders', text: 'From folders (one per pad)' }),
    el('option', { value: 'Custom', text: 'Custom' })
  );
  progSelRef.el = progSel;

  left.append(
    el(
      'div',
      { class: 'bk-head' },
      el(
        'div',
        {},
        el('h2', { class: 'bk-title', id: 'bkBankTitle', text: 'Sample bank 501–999' }),
        el('p', {
          class: 'hint',
          text: 'Scan folders of samples from your computer. Each sound is analysed and sorted into a drum category, converted to 44.1 kHz 16-bit, and spread evenly across slots 501–999 until the slots or the memory cap (23.8 MB) are full. Then that bank is saved and a new bank starts with new samples; no sample is used twice. Samples longer than the max length are excluded.',
        })
      ),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'btn primary', type: 'button', text: 'Scan folder', onclick: () => dirInput.click() }),
        el('button', { class: 'btn', type: 'button', text: 'Add files', onclick: () => fileInput.click() }),
        el('button', {
          class: 'btn',
          type: 'button',
          text: 'Load .all',
          title: 'Load an e2sSample.all library (updates base slots & imports user samples 501–999)',
          onclick: () => allInput.click(),
        }),
        el('button', {
          class: 'btn',
          type: 'button',
          text: 'Clear',
          onclick: () => {
            if (!B.items.length && !B.banks.length) return;
            B.items = [];
            B.nextId = 1;
            B.banks = [];
            B.bankNo = 1;
            B.seen = new Set();
            B.written = new Set();
            B.folders = new Set();
            B.locked = [];
            B.lockSig = '';
            B.gen.nameBase = 0;
            renderFull();
            if (B.program === 'From folders') {
              B.program = 'Drum kit';
              progSel.value = 'Drum kit';
              B.pads = PROGRAMS['Drum kit'].map((cat, i) => ({
                cat,
                note: B.pads[i].note,
                folder: null,
                maxLen: B.pads[i].maxLen ?? null,
              }));
            }
            assign();
            renderAll();
          },
        })
      )
    ),
    el('div', { class: 'bk-drop', id: 'bkDrop', text: 'Drop sample folders, audio files, or .all files here' }),
    el('div', { class: 'bk-progress', id: 'bkProgress', hidden: true }, el('span'), el('i', {}, el('b'))),
    el('div', { class: 'bk-full', id: 'bkFull', hidden: true, role: 'status' }),
    optBox,
    el('div', { class: 'bk-meter', id: 'bkMeter' }),
    el('div', { class: 'bk-cats', id: 'bkCats' }),
    el('div', { class: 'bk-list-wrap' }, el('div', { class: 'bk-list', id: 'bkList' }))
  );

  const LEN_PRESETS: Record<string, [string, (i: number) => number | null]> = {
    none: ['No per-pad length limit', () => null],
    short916: ['Pads 9–16: short hits ≤ 1.5 s', (i: number) => (i >= 8 ? 1.5 : null)],
  };
  const lenSel = el('select', { 'aria-label': 'Pad length preset' }) as HTMLSelectElement;
  Object.entries(LEN_PRESETS).forEach(([v, [t]]) => lenSel.append(el('option', { value: v, text: t })));
  lenSel.append(el('option', { value: 'custom', text: 'Custom (per pad)' }));

  function applyLenPreset(v: string) {
    B.lenPreset = v;
    lenSel.value = v;
    if (!LEN_PRESETS[v]) return;
    B.pads.forEach((pd, i) => (pd.maxLen = LEN_PRESETS[v][1](i)));
    if (v === 'short916' && B.opts.limitLen) {
      B.opts.limitLen = false;
      const b = [...document.querySelectorAll('#bank .bk-opts .led-btn')].find(
        (x) => x.textContent === 'Exclude longer'
      );
      if (b) b.classList.remove('on');
      assign();
      renderMeter();
      renderCats();
      renderList();
      toast('Pads 9–16 now use hits up to 1.5 s. Longer samples are kept for pads 1–8 (global length limit turned off).', 4200);
    }
  }
  lenSel.addEventListener('change', () => {
    applyLenPreset(lenSel.value);
    renderPads();
    renderGen();
  });

  progSel.addEventListener('change', () => {
    if (progSel.value === 'From folders') {
      if (!folderList().length) {
        toast('Scan a folder that has one subfolder per pad first');
        progSel.value = B.program;
        return;
      }
      B.gen.packAll = false;
      applyFolderProgram();
    } else if (PROGRAMS[progSel.value]) {
      B.program = progSel.value;
      B.gen.packAll = progSel.value === 'All 16 pads (no repeats)';
      if (B.gen.packAll) {
        B.gen.unique = true;
        B.gen.auto = true;
      }
      B.pads = PROGRAMS[progSel.value].map((cat, i) => ({
        cat,
        note: B.pads[i]?.note ?? 60,
        folder: null,
        maxLen: B.pads[i]?.maxLen ?? null,
      }));
    }
    renderPads();
    renderGen();
  });

  const padsPanel = el(
    'section',
    { class: 'panel' },
    el(
      'div',
      { class: 'bk-head' },
      el(
        'div',
        {},
        el('h2', { class: 'bk-title', text: '2×8 pad program' }),
        el('p', {
          class: 'hint',
          text: "Each pad is one part. Scan a folder with one subfolder per pad (for example 01 Kick, 02 Snare … 16 FX) and every pattern takes the next sample from each pad's folder. You can also pick a category per pad, and the note it plays.",
        })
      ),
      el(
        'div',
        { class: 'row bk-progctl' },
        el('label', { class: 'field' }, el('span', { class: 'label', text: 'Program' }), progSel),
        el('label', { class: 'field' }, el('span', { class: 'label', text: 'Length preset' }), lenSel)
      )
    ),
    el(
      'div',
      { class: 'bk-prevnav' },
      el('button', {
        class: 'btn sm',
        type: 'button',
        text: '◀',
        'aria-label': 'Previous pattern',
        onclick: () => {
          B.preview = Math.max(0, B.preview - 1);
          renderPads();
        },
      }),
      el('span', { id: 'bkPrevName', class: 'bk-prevname' }),
      el('button', {
        class: 'btn sm',
        type: 'button',
        text: '▶',
        'aria-label': 'Next pattern',
        onclick: () => {
          B.preview = Math.min(genCount() - 1, B.preview + 1);
          renderPads();
        },
      })
    ),
    el('div', { class: 'bk-pads', id: 'bkPads' })
  );
  const genPanel = el('section', { class: 'panel', id: 'bkGen' });
  right.append(padsPanel, genPanel);

  function renderMeter() {
    const fb = factoryBytes();
    const ub = placed().reduce((a, i) => a + i.bytes, 0);
    const free = Math.max(0, budget() - fb - ub);
    const over = B.items.filter((i) => i.over === 'memory').length;
    const overSlots = B.items.filter((i) => i.over === 'slots').length;
    const long = B.items.filter((i) => i.over === 'long').length;
    const meter = $('#bkMeter');
    meter.innerHTML = '';
    meter.append(
      el(
        'div',
        { class: 'bk-bar' },
        el('b', { class: 'f', style: `width:${(fb / budget()) * 100}%`, title: 'Factory presets' }),
        el('b', { class: 'u', style: `width:${(ub / budget()) * 100}%`, title: 'User samples' })
      ),
      el(
        'div',
        { class: 'bk-legend' },
        el('span', {}, el('i', { class: 'f' }), `Factory ${fmtMB(fb)}`),
        el('span', {}, el('i', { class: 'u' }), `User ${fmtMB(ub)} · ${placed().length} / 499 slots`),
        el('span', {}, `Free ${fmtMB(free)} ≈ ${fmtSec(free / (RATE * 2))} mono`),
        long ? el('span', { class: 'warn' }, `${long} sample${long === 1 ? '' : 's'} over ${B.opts.maxLen} s excluded`) : null,
        over ? el('span', { class: 'warn' }, `${over} waiting for the next bank: ${B.opts.capMB} MB full`) : null,
        overSlots ? el('span', { class: 'warn' }, `${overSlots} left out: category block full`) : null
      )
    );
  }

  function renderCats() {
    const box = $('#bkCats');
    box.innerHTML = '';
    for (const b of B.blocks || []) {
      box.append(
        el(
          'span',
          { class: 'bk-cat', title: `${b.n} of ${b.of} ${CAT_SHORT[b.cat]} samples placed` },
          el('b', { text: CAT_SHORT[b.cat] }),
          ` ${b.n}${b.of > b.n ? `/${b.of}` : ''} · ${b.start + 1}–${b.start + Math.max(b.size, 1)}`
        )
      );
    }
    if (!box.children.length) {
      box.append(el('span', { class: 'hint', text: 'No samples yet. Scan a folder to fill slots 501–999.' }));
    }
  }

  function renderList() {
    const box = $('#bkList');
    box.innerHTML = '';
    if (!B.items.length) {
      box.append(
        el('div', {
          class: 'empty',
          text: 'Folders are scanned recursively. File and folder names like "Kicks/808 kick.wav" or "HH_closed_01.wav" decide the category; you can change any of them.',
        })
      );
      return;
    }
    const head = el(
      'div',
      { class: 'bk-row bk-rowh' },
      ...['Slot', 'Name', 'Category', 'Length', 'Size', 'Mode', ''].map((t) => el('span', { text: t }))
    );
    box.append(head);
    const rows = [...placed(), ...B.items.filter((i) => i.slot == null)];
    const frag = document.createDocumentFragment();
    for (const it of rows) {
      const catSel = el('select', { 'aria-label': 'Category' }) as HTMLSelectElement;
      CAT_ORDER.forEach((c) => catSel.append(el('option', { value: c, text: CAT_SHORT[c] })));
      catSel.value = String(it.cat);
      catSel.addEventListener('change', () => {
        it.cat = +catSel.value;
        it.catSrc = 'manual';
        assign();
        renderAll();
      });
      const name = el('input', {
        type: 'text',
        value: it.name,
        maxlength: 16,
        'aria-label': 'Sample name',
        title: it.path,
      }) as HTMLInputElement;
      name.addEventListener('change', () => {
        it.name = asciiName(name.value);
        name.value = it.name;
        assign();
        renderList();
        renderPads();
      });
      const mode = el('button', {
        type: 'button',
        class: 'chip' + (it.oneShot ? '' : ' on'),
        text: it.oneShot ? '1-shot' : 'Loop',
        title: 'Toggle one-shot / loop playback',
        onclick: () => {
          it.oneShot = !it.oneShot;
          mode.textContent = it.oneShot ? '1-shot' : 'Loop';
          mode.classList.toggle('on', !it.oneShot);
        },
      });
      const srcTag = ({ name: 'N', sound: 'A', manual: 'M', none: '?' } as Record<string, string>)[it.catSrc || ''] || '';
      frag.append(
        el(
          'div',
          { class: 'bk-row' + (it.slot == null ? ' out' : '') },
          el('span', {
            class: 'snum',
            text:
              it.slot != null
                ? pad3(it.slot + 1)
                : it.over === 'memory'
                  ? 'FULL'
                  : it.over === 'long'
                    ? 'LONG'
                    : it.over === 'slots'
                      ? 'NO SLOT'
                      : '—',
            title: it.over === 'long' ? `Longer than ${B.opts.maxLen} s, excluded` : '',
          }),
          name,
          el(
            'span',
            { class: 'bk-catcell' },
            catSel,
            el('i', {
              class: 'src ' + (it.catSrc || ''),
              text: srcTag,
              title:
                it.catSrc === 'sound'
                  ? `Sound analysis: ${CAT_SHORT[it.soundCat || 13]} (${Math.round((it.soundConf || 0) * 100)}% match, closest factory sound: ${it.soundLike || '?'})`
                  : it.catSrc === 'name'
                    ? `From file / folder name. Sound analysis says ${CAT_SHORT[it.soundCat || 13] || '?'}`
                    : it.catSrc === 'manual'
                      ? 'Set by you'
                      : 'No match',
            })
          ),
          el('span', { class: 'mono', text: fmtSec(it.frames / RATE) }),
          el('span', { class: 'mono', text: `${(it.bytes / 1024).toFixed(0)} KB${it.channels === 2 ? ' st' : ''}` }),
          mode,
          el(
            'span',
            { class: 'row nowrap' },
            el('button', {
              class: 'btn sm',
              type: 'button',
              text: '▶',
              'aria-label': `Play ${it.name}`,
              onclick: () => audition(it),
            }),
            el('button', {
              class: 'btn sm',
              type: 'button',
              text: '✕',
              'aria-label': `Remove ${it.name}`,
              onclick: () => {
                B.items = B.items.filter((x) => x !== it);
                assign();
                renderAll();
              },
            })
          )
        )
      );
    }
    box.append(frag);
  }

  function renderPads() {
    const box = $('#bkPads');
    box.innerHTML = '';
    const n = genCount();
    B.preview = Math.min(B.preview, n - 1);
    $('#bkPrevName').textContent = `${patName(B.preview)} · pattern ${pad3(B.gen.start + B.preview)}`;
    const map = padSamples(B.preview);
    B.pads.forEach((pd, i) => {
      const catSel = el('select', { 'aria-label': `Pad ${i + 1} sample source` }) as HTMLSelectElement;
      const folders = folderList();
      if (folders.length) {
        const g = el('optgroup', { label: 'Folders' });
        folders.forEach((f) => g.append(el('option', { value: 'f:' + f, text: f })));
        catSel.append(g);
      }
      const gc = el('optgroup', { label: 'Categories' });
      CAT_ORDER.forEach((c) => gc.append(el('option', { value: 'c:' + c, text: CAT_SHORT[c] })));
      catSel.append(gc);
      catSel.value = pd.folder ? 'f:' + pd.folder : 'c:' + pd.cat;
      catSel.addEventListener('change', () => {
        const v = catSel.value;
        if (v.startsWith('f:')) {
          pd.folder = v.slice(2);
          pd.cat = folderCat(pd.folder);
        } else {
          pd.folder = null;
          pd.cat = +v.slice(2);
        }
        B.gen.packAll = false;
        B.program = 'Custom';
        progSel.value = 'Custom';
        renderPads();
        renderGen();
      });
      const noteSel = el('select', { 'aria-label': `Pad ${i + 1} note` }) as HTMLSelectElement;
      for (let k = 24; k <= 96; k++) noteSel.append(el('option', { value: k, text: F.noteName(k) }));
      noteSel.value = String(pd.note);
      noteSel.addEventListener('change', () => {
        pd.note = +noteSel.value;
      });
      const m = map[i];
      const face = el(
        'button',
        {
          class: 'bk-padface' + (m ? '' : ' empty') + (m && m.fallback ? ' fb' : ''),
          type: 'button',
          'aria-label': `Audition pad ${i + 1}`,
          onclick: () => m && audition({ ...m, note: pd.note }),
        },
        el('span', { class: 'pn', text: pad2(i + 1) }),
        pd.folder ? el('span', { class: 'pf', text: pd.folder, title: `Folder: ${pd.folder}` }) : null,
        el('span', { class: 'ps', text: m ? m.name : 'empty' }),
        el('span', {
          class: 'pslot',
          text: m
            ? `#${pad3(m.slot + 1)} ${(m.item ? lenOf(m.item) : factoryLen(m.factory!)).toFixed(2)}s${m.tooLong ? ' long' : ''}`
            : '',
          title: m
            ? (m.fallback ? 'Fallback: no matching sample of your own, using another sample' : '') +
              (m.tooLong ? ' No hit under the limit in this source; using its shortest samples' : '')
            : '',
        })
      );
      const lenBtn = el('button', {
        type: 'button',
        class: 'chip bk-lenchip' + (pd.maxLen ? ' on' : ''),
        text: pd.maxLen ? `≤ ${pd.maxLen} s` : 'Any length',
        title: 'Toggle: only use short hits (up to 1.5 s) on this pad',
        'aria-pressed': pd.maxLen ? 'true' : 'false',
        onclick: () => {
          pd.maxLen = pd.maxLen ? null : 1.5;
          B.lenPreset = 'custom';
          lenSel.value = 'custom';
          renderPads();
          renderGen();
        },
      });
      box.append(
        el('div', { class: 'bk-pad' + (pd.maxLen ? ' short' : '') }, face, el('div', { class: 'bk-padctl' }, catSel, noteSel, lenBtn))
      );
    });
  }

  function renderGen() {
    const box = genPanel;
    box.innerHTML = '';
    const n = genCount();
    const inp = (
      label: string,
      attrs: Record<string, any>,
      get: () => string | number,
      set: (v: string) => void
    ) => {
      const i = el('input', { ...attrs, value: get(), 'aria-label': label }) as HTMLInputElement;
      i.addEventListener('change', () => {
        set(i.value);
        renderGen();
        renderPads();
      });
      return el('label', { class: 'field' }, el('span', { class: 'label', text: label }), i);
    };
    const groove = el('select', { 'aria-label': 'Pattern content' }) as HTMLSelectElement;
    [
      ['none', 'Sounds only (empty steps)'],
      ['starter', 'Starter beat using pad notes'],
    ].forEach(([v, t]) => groove.append(el('option', { value: v, text: t })));
    groove.value = B.gen.groove;
    groove.addEventListener('change', () => (B.gen.groove = groove.value));
    const packBtn = el('button', {
      class: 'led-btn' + (B.gen.packAll ? ' on' : ''),
      text: 'All 16 pads (no repeats)',
      type: 'button',
      title: 'Fill all 16 pads across all 250 patterns using user samples only, placing unique samples first and rotating evenly',
      onclick: () => {
        B.gen.packAll = !B.gen.packAll;
        if (B.gen.packAll) {
          B.gen.unique = true;
          B.gen.auto = true;
          B.program = 'All 16 pads (no repeats)';
          if (progSelRef.el) progSelRef.el.value = B.program;
        }
        renderGen();
        renderPads();
      },
    });
    const uniqBtn = el('button', {
      class: 'led-btn' + (B.gen.unique ? ' on' : ''),
      text: 'Use each sample once',
      type: 'button',
      title: 'No sample appears twice in the pattern bank; patterns continue until every sample has been used',
      onclick: () => {
        B.gen.unique = !B.gen.unique;
        renderGen();
        renderPads();
      },
    });
    const autoBtn = el('button', {
      class: 'led-btn' + (B.gen.auto ? ' on' : ''),
      text: 'Auto count',
      type: 'button',
      title: 'Make enough patterns to use every sample',
      onclick: () => {
        B.gen.auto = !B.gen.auto;
        if (!B.gen.auto) B.gen.count = n;
        renderGen();
        renderPads();
      },
    });
    box.append(
      el(
        'div',
        { class: 'bk-head' },
        el(
          'div',
          {},
          el('h2', { class: 'bk-title', text: 'Pattern bank' }),
          el('p', {
            class: 'hint',
            text: `Creates ${n} pattern${n === 1 ? '' : 's'}, ${patName(0)}${n > 1 ? ` to ${patName(n - 1)}` : ''}, each assigning a kit to the 16 pads.${B.gen.packAll ? ' Uses user samples only (slots 501–999), fills every pad on all 250 patterns (unique first, then rotating), and places kick-similar sounds on 1–2 & snare-similar sounds on 5–6.' : B.gen.unique ? ' No sample is used twice; each pattern is saved as soon as its pads are filled while samples load.' : ''}`,
          }),
          B.gen.unique && !B.gen.packAll && B.locked.length
            ? el('p', {
                class: 'bk-saved mono',
                text: `${B.locked.length} pattern${B.locked.length === 1 ? '' : 's'} saved: ${patName(0)}${B.locked.length > 1 ? `–${patName(B.locked.length - 1)}` : ''}`,
              })
            : null
        ),
        el('button', {
          class: 'btn primary',
          type: 'button',
          text: 'Auto-populate patterns',
          title: 'Analyze user samples (slots 501–999) and fill all 250 patterns across every pad (kick-like on 1–2, snare-like on 5–6)',
          onclick: autoPopulatePatterns,
        })
      ),
      el(
        'div',
        { class: 'bk-genrow' },
        inp(
          'Name prefix',
          { type: 'text', maxlength: 14 },
          () => B.gen.prefix,
          (v) => (B.gen.prefix = v.replace(/[^\x20-\x7e]/g, '').slice(0, 14) || 'Wurm')
        ),
        inp(
          'First pattern',
          { type: 'number', min: 1, max: 250 },
          () => B.gen.start,
          (v) => (B.gen.start = Math.max(1, Math.min(250, +v || 1)))
        ),
        el(
          'div',
          { class: 'field' },
          el('span', { class: 'label', text: 'Patterns' }),
          el(
            'div',
            { class: 'row' },
            packBtn,
            uniqBtn,
            autoBtn,
            B.gen.auto
              ? el('span', { class: 'mono', text: String(n) })
              : (() => {
                  const i = el('input', {
                    type: 'number',
                    min: 1,
                    max: 250,
                    value: B.gen.count || n,
                    'aria-label': 'Pattern count',
                    class: 'num',
                  }) as HTMLInputElement;
                  i.addEventListener('change', () => {
                    B.gen.count = Math.max(1, Math.min(250, +i.value || 1));
                    renderGen();
                    renderPads();
                  });
                  return i;
                })()
          )
        ),
        inp(
          'Tempo',
          { type: 'number', min: 20, max: 300, step: 0.1 },
          () => B.gen.tempo,
          (v) => (B.gen.tempo = Math.max(20, Math.min(300, +v || 120)))
        ),
        el('label', { class: 'field wide' }, el('span', { class: 'label', text: 'Steps' }), groove)
      ),
      el('h4', { class: 'bk-sub', text: 'Export for the electribe sampler / hacktribe' }),
      el(
        'div',
        { class: 'bk-export' },
        el('button', {
          class: 'btn primary',
          type: 'button',
          text: 'SD card package (.zip)',
          onclick: () => exportZip(false),
          title: `${sdFolders().join(' & ')} folder with e2sSample.all + .e2sallpat`,
        }),
        el('button', { class: 'btn', type: 'button', text: 'e2sSample.all', onclick: exportSamples }),
        el('button', { class: 'btn', type: 'button', text: '.e2sallpat', onclick: exportPatterns }),
        el('button', { class: 'btn', type: 'button', text: 'Open in player', onclick: openInPlayer })
      ),
      el(
        'ol',
        { class: 'bk-steps' },
        el('li', {
          text: `Format the SD card on the Electribe first (DATA UTILITY › CARD FORMAT), then copy the KORG folder from the zip to the root of the card. ${sdFolders().map((d) => `${d}/Sample/e2sSample.all`).join(' / ')} loads at boot.`,
        }),
        el('li', { text: 'Restart the electribe sampler with the card inserted.' }),
        el('li', {
          text: 'MENU › DATA UTILITY › IMPORT ALL PATTERN and pick electribe_sampler_allpattern. This replaces all 250 patterns.',
        })
      )
    );
  }

  function renderTitle() {
    const t = $('#bkBankTitle');
    if (t) t.textContent = `Bank ${pad2(B.bankNo)} · slots 501–999`;
  }

  function renderAll() {
    renderTitle();
    renderMeter();
    renderCats();
    renderList();
    renderPads();
    renderGen();
  }

  const drop = $('#bkDrop');
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    drop.classList.remove('over');
    if (e.dataTransfer) addFiles(await filesFromDataTransfer(e.dataTransfer));
  });
  drop.addEventListener('click', () => dirInput.click());

  assign();
  renderAll();

  return {
    B,
    addFiles,
    filesFromDataTransfer,
    refresh: () => {
      if (B.program === 'From folders' && folderList().length) applyFolderProgram();
      if (getModel() && B.items.length) B.items.forEach(classify);
      assign();
      renderAll();
    },
    writePatterns,
    buildLibraryBlob,
    guessCategory,
  };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function makeZip(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let off = 0;
  const now = new Date();
  const dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true);
    lh.setUint16(10, dt, true);
    lh.setUint16(12, dd, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true);
    lh.setUint32(22, size, true);
    lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, new Uint8Array(f.data));

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(12, dt, true);
    ch.setUint16(14, dd, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, size, true);
    ch.setUint32(24, size, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + size;
  }

  const cdSize = central.reduce((a, p) => a + (p as Uint8Array).length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
