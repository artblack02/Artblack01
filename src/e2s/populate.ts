import * as F from './formats';
import {
  AudioFeatures,
  DRUM_CATS,
  DrumModel,
  drumSimilarity,
  features,
  toMono44,
  trainModel,
} from './analyze';

export const CAT_ORDER = [2, 3, 4, 5, 6, 12, 13, 7, 8, 9, 10, 11, 14, 15, 16, 17];

export const CAT_SHORT: Record<number, string> = {
  2: 'Kick',
  3: 'Snare',
  4: 'Clap',
  5: 'HiHat',
  6: 'Cymbal',
  7: 'Hits',
  8: 'Shots',
  9: 'Voice',
  10: 'SE',
  11: 'FX',
  12: 'Tom',
  13: 'Perc.',
  14: 'Phrase',
  15: 'Loop',
  16: 'PCM',
  17: 'User',
};

const RULES: [number, string[]][] = [
  [15, ['loop', 'loops', 'break', 'breaks', 'breakbeat', 'drumloop', 'beat', 'beats', 'groove', 'bpm']],
  [14, ['phrase', 'riff', 'melody', 'melodic', 'arp', 'hook', 'line']],
  [2, ['kick', 'kicks', 'kik', 'bd', 'bassdrum', 'kck']],
  [3, ['snare', 'snares', 'snr', 'sd', 'sn']],
  [4, ['clap', 'claps', 'clp', 'cp', 'snap', 'snaps']],
  [5, ['hihat', 'hihats', 'hat', 'hats', 'hh', 'ch', 'oh', 'chh', 'ohh', 'closedhat', 'openhat']],
  [6, ['cymbal', 'cymbals', 'crash', 'ride', 'splash', 'china', 'cym', 'crashes', 'rides']],
  [12, ['tom', 'toms', 'floortom']],
  [13, ['perc', 'percs', 'percussion', 'conga', 'bongo', 'shaker', 'shakers', 'tamb', 'tambourine', 'cowbell', 'rim', 'rimshot', 'clave', 'claves', 'wood', 'woodblock', 'block', 'timbale', 'cabasa', 'agogo', 'triangle', 'guiro', 'djembe', 'tabla']],
  [9, ['vox', 'vocal', 'vocals', 'voice', 'voices', 'choir', 'chant', 'speech', 'spoken', 'acapella', 'adlib']],
  [11, ['fx', 'riser', 'risers', 'sweep', 'sweeps', 'impact', 'impacts', 'whoosh', 'noise', 'reverse', 'rev', 'uplifter', 'downlifter', 'transition', 'glitch']],
  [10, ['se', 'sfx', 'foley', 'ambience', 'ambient', 'atmos', 'texture', 'field']],
  [7, ['hit', 'hits', 'stab', 'stabs', 'orch', 'orchestral', 'chord', 'chords']],
  [8, ['shot', 'shots', 'oneshot', 'bass', 'sub', '808', 'synth', 'pluck', 'plucks', 'lead', 'leads', 'zap']],
  [16, ['pad', 'pads', 'keys', 'piano', 'organ', 'string', 'strings', 'brass', 'pcm', 'bell', 'bells', 'guitar', 'epiano', 'rhodes', 'flute', 'horn']],
];

export function guessCategory(path: string): number | null {
  const parts = path.split(/[\\/]/);
  const file = parts.pop() || '';
  const tok = (s: string) =>
    s
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, '')
      .split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/)
      .filter(Boolean);
  const test = (tokens: string[]) => {
    for (const [cat, words] of RULES) for (const t of tokens) if (words.includes(t)) return cat;
    return null;
  };
  const joined = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  const fuzzy = (s: string) => {
    const j = joined(s);
    for (const [cat, words] of RULES) for (const w of words) if (w.length >= 4 && j.includes(w)) return cat;
    return null;
  };
  return (
    test(tok(file)) ??
    fuzzy(file) ??
    [...parts]
      .reverse()
      .map((p) => test(tok(p)) ?? fuzzy(p))
      .find((c) => c != null) ??
    null
  );
}

export interface PopulateSample<T = unknown> {
  slot: number;
  name: string;
  category: number;
  kickSim?: number;
  snareSim?: number;
  isLong?: boolean;
  ref: T;
}

export interface PopulateSlot<T = unknown> {
  slot: number;
  name: string;
  category: number;
  isLong?: boolean;
  fallback: boolean;
  ref: T;
}

export interface AutoPopulatePlan<T = unknown> {
  patterns: (PopulateSlot<T> | null)[][];
  totalSamples: number;
  uniquePlaced: number;
  reusedDrums: number;
  missingDrums: string[];
  unplacedCount: number;
}

export function trainLibraryModel(samples: F.SampleEntry[]): DrumModel | null {
  const ex: { f: AudioFeatures; cat: number; name: string }[] = [];
  for (const s of samples) {
    if (s.index >= 500 || !DRUM_CATS.includes(s.category)) continue;
    try {
      const p = F.samplePCM(s);
      const f = features(toMono44(p.channels, p.rate));
      if (f) ex.push({ f, cat: s.category, name: s.name });
    } catch {}
  }
  return ex.length >= 20 ? trainModel(ex) : null;
}

export function extractSampleFeatures(s: F.SampleEntry): AudioFeatures | null {
  try {
    const p = F.samplePCM(s);
    return features(toMono44(p.channels, p.rate));
  } catch {
    return null;
  }
}

export function scoreKickSnareSimilarity(
  feat: AudioFeatures | null,
  category: number,
  name: string,
  model?: DrumModel | null
): { kickSim: number; snareSim: number; cat: number } {
  const sim = drumSimilarity(feat, model);
  const nameCat = guessCategory(name);
  let kickSim = sim.kick;
  let snareSim = sim.snare;
  if (category === 2) kickSim += 0.35;
  else if (category === 3) snareSim += 0.35;
  if (nameCat === 2) kickSim += 0.2;
  else if (nameCat === 3) snareSim += 0.2;
  const resolvedCat = feat ? sim.cat : category !== 17 ? category : nameCat ?? 17;
  return { kickSim, snareSim, cat: resolvedCat };
}

export const USER_FIRST_SLOT = 500;

/**
 * Fills all `maxPatterns` patterns (all 16 pads per pattern, no empty pads).
 * Stage 1 places every unique sample once before any sample repeats.
 * Stage 2 fills any remaining pads up to `maxPatterns` (e.g. all 250 patterns)
 * by rotating samples evenly (never duplicating within the same pattern when >= 16 samples exist).
 * In every pattern, parts 1 & 2 (indices 0, 1) receive Kick-similar samples and
 * parts 5 & 6 (indices 4, 5) receive Snare-similar samples.
 */
export function planAutoPopulatePatterns<T>(opts: {
  samples: PopulateSample<T>[];
  fallbackDrums?: PopulateSample<T>[];
  maxPatterns: number;
}): AutoPopulatePlan<T> {
  const { samples, maxPatterns } = opts;
  const totalSamples = samples.length;
  if (!totalSamples || maxPatterns <= 0) {
    return {
      patterns: [],
      totalSamples,
      uniquePlaced: 0,
      reusedDrums: 0,
      missingDrums: [],
      unplacedCount: totalSamples,
    };
  }

  const P = maxPatterns;
  const rows: (PopulateSlot<T> | null)[][] = Array.from({ length: P }, () => Array(16).fill(null));
  const toSlot = (s: PopulateSample<T>): PopulateSlot<T> => ({
    slot: s.slot,
    name: s.name,
    category: s.category,
    isLong: s.isLong,
    fallback: false,
    ref: s.ref,
  });

  const kickPref = (s: PopulateSample<T>) => {
    const k = s.kickSim ?? (s.category === 2 ? 2 : 0);
    const sn = s.snareSim ?? (s.category === 3 ? 2 : 0);
    return k - 0.35 * Math.max(0, sn - k);
  };
  const snarePref = (s: PopulateSample<T>) => {
    const k = s.kickSim ?? (s.category === 2 ? 2 : 0);
    const sn = s.snareSim ?? (s.category === 3 ? 2 : 0);
    return sn - 0.35 * Math.max(0, k - sn);
  };

  const kickRanked = [...samples].sort((a, b) => kickPref(b) - kickPref(a) || a.slot - b.slot);
  const snareRanked = [...samples].sort((a, b) => snarePref(b) - snarePref(a) || a.slot - b.slot);

  // Stage 1: place all unique samples once across U = min(P, ceil(totalSamples / 16)) patterns
  const U = Math.min(P, Math.ceil(totalSamples / 16));
  const placeCount = Math.min(totalSamples, U * 16);

  const kickSlotOrder: { p: number; pad: number }[] = [];
  const snareSlotOrder: { p: number; pad: number }[] = [];
  const otherSlotsByPat: number[][] = Array.from({ length: U }, () => []);

  const patSizes: number[] = [];
  for (let p = 0; p < U; p++) {
    patSizes.push(Math.min(16, placeCount - p * 16));
  }

  for (let pass = 0; pass < 2; pass++) {
    const kPad = pass === 0 ? 0 : 1;
    const sPad = pass === 0 ? 4 : 5;
    for (let p = 0; p < U; p++) {
      const sz = patSizes[p];
      if (pass === 0) {
        if (sz >= 1) kickSlotOrder.push({ p, pad: kPad });
        if (sz >= 2) snareSlotOrder.push({ p, pad: sPad });
      } else {
        if (sz >= 3) kickSlotOrder.push({ p, pad: kPad });
        if (sz >= 4) snareSlotOrder.push({ p, pad: sPad });
      }
    }
  }

  for (let p = 0; p < U; p++) {
    const sz = patSizes[p];
    const usedOnPat = new Set<number>();
    for (const k of kickSlotOrder) if (k.p === p) usedOnPat.add(k.pad);
    for (const s of snareSlotOrder) if (s.p === p) usedOnPat.add(s.pad);
    const neededOthers = Math.max(0, sz - usedOnPat.size);
    const candidates = [2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 4, 5];
    for (const pad of candidates) {
      if (otherSlotsByPat[p].length >= neededOthers) break;
      if (!usedOnPat.has(pad)) {
        usedOnPat.add(pad);
        otherSlotsByPat[p].push(pad);
      }
    }
  }

  const picked = new Set<number>();
  const useCount = new Map<number, number>();
  const markUsed = (slot: number) => useCount.set(slot, (useCount.get(slot) || 0) + 1);

  const chosenKicks: PopulateSample<T>[] = [];
  for (const s of kickRanked) {
    if (chosenKicks.length >= kickSlotOrder.length) break;
    if (picked.has(s.slot)) continue;
    picked.add(s.slot);
    chosenKicks.push(s);
  }

  const chosenSnares: PopulateSample<T>[] = [];
  for (const s of snareRanked) {
    if (chosenSnares.length >= snareSlotOrder.length) break;
    if (picked.has(s.slot)) continue;
    picked.add(s.slot);
    chosenSnares.push(s);
  }

  for (let i = 0; i < chosenKicks.length; i++) {
    const { p, pad } = kickSlotOrder[i];
    const s = chosenKicks[i];
    rows[p][pad] = toSlot(s);
    markUsed(s.slot);
  }

  for (let i = 0; i < chosenSnares.length; i++) {
    const { p, pad } = snareSlotOrder[i];
    const s = chosenSnares[i];
    rows[p][pad] = toSlot(s);
    markUsed(s.slot);
  }

  const rest = samples.filter((s) => !picked.has(s.slot));
  let rIdx = 0;
  for (let p = 0; p < U; p++) {
    for (const pad of otherSlotsByPat[p]) {
      if (rIdx >= rest.length) break;
      const s = rest[rIdx++];
      picked.add(s.slot);
      rows[p][pad] = toSlot(s);
      markUsed(s.slot);
    }
  }

  // Stage 2: fill all remaining null pads across all P patterns so every single pad (0..15)
  // in every pattern (0..P-1) has a sample.
  const kickGood = kickRanked.filter((s) => (s.kickSim ?? 0) >= 0.45 && (s.kickSim ?? 0) >= (s.snareSim ?? 0) * 0.85);
  const snareGood = snareRanked.filter((s) => (s.snareSim ?? 0) >= 0.45 && (s.snareSim ?? 0) >= (s.kickSim ?? 0) * 0.85);
  const fallbackCount = Math.min(totalSamples, Math.max(4, Math.ceil(totalSamples * 0.12)));
  const kickPool = kickGood.length >= 4 ? kickGood : kickRanked.slice(0, fallbackCount);
  const snarePool = snareGood.length >= 4 ? snareGood : snareRanked.slice(0, fallbackCount);

  const pickFromPool = (pool: PopulateSample<T>[], onPat: Set<number>, cursorRef: { i: number }): PopulateSample<T> => {
    const len = pool.length;
    let best: PopulateSample<T> | null = null;
    let bestUses = Infinity;
    let bestIdx = cursorRef.i % len;

    // Pass A: prefer samples not already on this pattern, breaking ties by lowest useCount
    for (let step = 0; step < len; step++) {
      const idx = (cursorRef.i + step) % len;
      const s = pool[idx];
      if (onPat.has(s.slot)) continue;
      const uses = useCount.get(s.slot) || 0;
      if (uses < bestUses) {
        bestUses = uses;
        best = s;
        bestIdx = idx;
        if (uses === 0) break;
      }
    }

    // Pass B (if totalSamples <= onPat.size): allow any sample in pool with lowest useCount
    if (!best) {
      for (let step = 0; step < len; step++) {
        const idx = (cursorRef.i + step) % len;
        const s = pool[idx];
        const uses = useCount.get(s.slot) || 0;
        if (uses < bestUses) {
          bestUses = uses;
          best = s;
          bestIdx = idx;
        }
      }
    }

    const chosen = best || pool[cursorRef.i % len];
    cursorRef.i = (bestIdx + 1) % len;
    return chosen;
  };

  const kickCursor = { i: 0 };
  const snareCursor = { i: 0 };
  const otherCursor = { i: 0 };
  const otherPads = [2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

  for (let p = 0; p < P; p++) {
    const row = rows[p];
    const onPat = new Set<number>();
    for (let i = 0; i < 16; i++) {
      if (row[i]) onPat.add(row[i]!.slot);
    }

    for (const pad of [0, 1]) {
      if (!row[pad]) {
        const s = pickFromPool(kickPool, onPat, kickCursor);
        row[pad] = toSlot(s);
        onPat.add(s.slot);
        markUsed(s.slot);
      }
    }

    for (const pad of [4, 5]) {
      if (!row[pad]) {
        const s = pickFromPool(snarePool, onPat, snareCursor);
        row[pad] = toSlot(s);
        onPat.add(s.slot);
        markUsed(s.slot);
      }
    }

    for (const pad of otherPads) {
      if (!row[pad]) {
        const s = pickFromPool(samples, onPat, otherCursor);
        row[pad] = toSlot(s);
        onPat.add(s.slot);
        markUsed(s.slot);
      }
    }
  }

  return {
    patterns: rows,
    totalSamples,
    uniquePlaced: picked.size,
    reusedDrums: 0,
    missingDrums: [],
    unplacedCount: Math.max(0, totalSamples - picked.size),
  };
}

export function applyStarterBeatToPattern(pat: F.Pattern, cats: (number | null)[], notes?: number[]) {
  const seen: Record<number, number> = {};
  for (let i = 0; i < 16; i++) {
    const cat = cats[i];
    if (cat == null) continue;
    const occ = seen[cat] || 0;
    seen[cat] = occ + 1;

    let steps: number[] = [];
    if (cat === 2) steps = occ === 0 ? [0, 4, 8, 12] : occ === 1 ? [10] : [14];
    else if (cat === 3) steps = occ === 0 ? [4, 12] : [15];
    else if (cat === 5) steps = occ === 0 ? [0, 2, 4, 6, 8, 10, 12, 14] : occ === 1 ? [2, 6, 10, 14] : occ === 2 ? [1, 9] : [7, 15];
    else if (cat === 4 && occ === 0) steps = [12];
    else if (cat === 6 && occ === 0) steps = [0];
    else if (cat === 12 && occ === 0) steps = [14];
    else if (cat === 13) steps = occ === 0 ? [3, 11] : occ === 1 ? [7, 15] : [];

    const part = pat.part(i);
    const note = notes?.[i] ?? 60;
    for (const s of steps) {
      const st = part.step(s);
      st.on = true;
      st.trig = true;
      st.gate = 72;
      st.velocity = s % 4 === 0 ? 110 : 90;
      st.setNote(0, note);
    }
  }
}
