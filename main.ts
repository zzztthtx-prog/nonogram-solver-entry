// Nonogram solver: exact DP line solving to a fixed point, probing at every
// search node (each unknown cell tried both ways; a contradicting value is
// ruled out, cells both trials agree on are fixed), then depth-first search
// over single-cell guesses. Deterministic: fixed orders and a fixed work
// budget (counted in line solves), never the wall clock. Node 22 runs this
// file as-is (erasable TypeScript syntax only).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

// ---------------------------------------------------------------- line DP
const MAXL = 128;
const fwd = new Uint8Array((MAXL + 1) * (MAXL + 1));
const bwd = new Uint8Array((MAXL + 1) * (MAXL + 2));
const prefF = new Int32Array(MAXL + 1);
const prefE = new Int32Array(MAXL + 1);

// Solve one line exactly. `line` holds UNKNOWN/FILLED/EMPTY, `clue` the block
// lengths, `out` receives the forced cells. Returns false on contradiction.
function solveLine(line: Int8Array, clue: number[], out: Int8Array): boolean {
  const L = line.length;
  const k = clue.length;
  prefF[0] = 0;
  prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noF = (a: number, b: number): boolean => prefF[b] - prefF[a] === 0;
  const noE = (a: number, b: number): boolean => prefE[b] - prefE[a] === 0;
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W1;
    const prev = (j - 1) * W1;
    fwd[base] = 0; // No block fits in zero cells; the slot is never written below.
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noE(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W2;
    const next = (j + 1) * W2;
    bwd[base + L] = 0; // Blocks cannot fit past the line's end; never written below.
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noE(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  const fillMark = new Int32Array(L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canF = run > 0;
    let canE = line[c] !== FILLED;
    if (canE) {
      canE = false;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canE = true;
          break;
        }
      }
    }
    if (!canF && !canE) return false;
    out[c] = canF && canE ? UNKNOWN : canF ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------- propagation
// Propagate line solving to a fixed point from the dirty lines given.
// Returns 'solved' | 'stuck' | 'contradiction'. `budget.n` counts line
// solves left; hitting it returns 'stuck'.
function propagate(
  p: Puzzle,
  g: Int8Array,
  budget: { n: number },
  rd: Uint8Array,
  cd: Uint8Array,
  changed?: number[],
): string {
  const { w: W, h: H } = p;
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rd[y]) continue;
      rd[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = g[y * W + x]!;
        if (rowBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (--budget.n < 0) return 'stuck';
      if (!solveLine(rowBuf, p.rows[y]!, rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          g[y * W + x] = rowOut[x]!;
          if (changed) changed.push(y * W + x);
          cd[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!cd[x]) continue;
      cd[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = g[y * W + x]!;
        if (colBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (--budget.n < 0) return 'stuck';
      if (!solveLine(colBuf, p.cols[x]!, colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          g[y * W + x] = colOut[y]!;
          if (changed) changed.push(y * W + x);
          rd[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// ---------------------------------------------------------------- probing
// One trial: copy the grid, set a cell, propagate from its row and column.
// Returns the trial grid, its status, and the cells it changed.
function trial(
  p: Puzzle,
  g: Int8Array,
  cell: number,
  value: number,
  budget: { n: number },
): { t: Int8Array; status: string; changed: number[] } {
  const t = g.slice();
  t[cell] = value;
  const changed: number[] = [cell];
  const rd = new Uint8Array(p.h);
  const cd = new Uint8Array(p.w);
  rd[(cell / p.w) | 0] = 1;
  cd[cell % p.w] = 1;
  const status = propagate(p, t, budget, rd, cd, changed);
  return { t, status, changed };
}

// Probe every unknown cell both ways until a full pass moves nothing.
// A contradicting value is ruled out (the other trial's grid is adopted);
// cells both trials agree on are fixed. Returns 'solved' | 'stuck' |
// 'contradiction'. A trial grid is already at a fixed point, so adopting
// one needs no further propagation.
function probe(p: Puzzle, g: Int8Array, budget: { n: number }): string {
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < g.length; cell++) {
      if (g[cell] !== UNKNOWN) continue;
      if (budget.n < 0) return 'stuck';
      const a = trial(p, g, cell, FILLED, budget);
      if (budget.n < 0) return 'stuck';
      if (a.status === 'solved') {
        g.set(a.t);
        return 'solved';
      }
      const b = trial(p, g, cell, EMPTY, budget);
      if (budget.n < 0) return 'stuck';
      if (b.status === 'solved') {
        g.set(b.t);
        return 'solved';
      }
      const aContra = a.status === 'contradiction';
      const bContra = b.status === 'contradiction';
      if (aContra && bContra) return 'contradiction';
      if (aContra || bContra) {
        // Adopt the surviving trial whole: every cell it set is forced.
        g.set(aContra ? b.t : a.t);
        moved = true;
        continue;
      }
      // Both consistent: fix the cells they agree on (merge the two
      // sorted changed lists instead of scanning the whole grid).
      let changed = false;
      const rd = new Uint8Array(p.h);
      const cd = new Uint8Array(p.w);
      let ia = 0;
      let ib = 0;
      while (ia < a.changed.length || ib < b.changed.length) {
        let i: number;
        if (ib >= b.changed.length || (ia < a.changed.length && a.changed[ia]! < b.changed[ib]!)) i = a.changed[ia++]!;
        else if (ia >= a.changed.length || b.changed[ib]! < a.changed[ia]!) i = b.changed[ib++]!;
        else {
          i = a.changed[ia++]!;
          ib++;
        }
        if (g[i] === UNKNOWN && a.t[i] !== UNKNOWN && a.t[i] === b.t[i]) {
          g[i] = a.t[i]!;
          rd[(i / p.w) | 0] = 1;
          cd[i % p.w] = 1;
          changed = true;
        }
      }
      if (changed) {
        moved = true;
        const s = propagate(p, g, budget, rd, cd);
        if (s !== 'stuck') return s;
      }
    }
  }
  return 'stuck';
}

// ---------------------------------------------------------------- search
// The unknown cell to branch on: the first unknown cell of the line with
// the fewest unknown cells.
function branchCell(p: Puzzle, g: Int8Array): number {
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < p.h; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < p.w; x++) {
      if (g[y * p.w + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * p.w + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < p.w; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < p.h; y++) {
      if (g[y * p.w + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * p.w + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

function search(p: Puzzle, g: Int8Array, budget: { n: number }, rd: Uint8Array, cd: Uint8Array): boolean {
  const s0 = propagate(p, g, budget, rd, cd);
  if (s0 === 'solved') return true;
  if (s0 === 'contradiction' || budget.n < 0) return false;
  const s = probe(p, g, budget);
  if (s === 'solved') return true;
  if (s === 'contradiction' || budget.n < 0) return false;
  const cell = branchCell(p, g);
  if (cell < 0) return false;
  for (const v of [FILLED, EMPTY]) {
    const t = g.slice();
    t[cell] = v;
    const rd2 = new Uint8Array(p.h);
    const cd2 = new Uint8Array(p.w);
    rd2[(cell / p.w) | 0] = 1;
    cd2[cell % p.w] = 1;
    if (search(p, t, budget, rd2, cd2)) {
      g.set(t);
      return true;
    }
    if (budget.n < 0) return false;
  }
  return false;
}

function solvePuzzle(p: Puzzle): Int8Array {
  const g = new Int8Array(p.w * p.h);
  const cells = p.w * p.h;
  // Big puzzles (60-70 a side) need far more work than the wall allows, so
  // they get a small budget and fail fast; the middle tier gets room.
  const budget = { n: cells > 3000 ? 120000 : 80000 + cells * 40 };
  const rd = new Uint8Array(p.h).fill(1);
  const cd = new Uint8Array(p.w).fill(1);
  search(p, g, budget, rd, cd);
  return g;
}

// ---------------------------------------------------------------- driver
function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [w, h] = lines[0]!.trim().split(/\s+/).map(Number);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < h!; y++) {
    const t = (lines[1 + y] ?? '').trim();
    rows.push(t === '0' || t === '' ? [] : t.split(/\s+/).map(Number));
  }
  for (let x = 0; x < w!; x++) {
    const t = (lines[1 + h! + x] ?? '').trim();
    cols.push(t === '0' || t === '' ? [] : t.split(/\s+/).map(Number));
  }
  return { w: w!, h: h!, rows, cols };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const g = solvePuzzle(p);
  const out: string[] = [];
  for (let y = 0; y < p.h; y++) {
    let row = '';
    for (let x = 0; x < p.w; x++) row += g[y * p.w + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out.join('\n') + '\n');
}
