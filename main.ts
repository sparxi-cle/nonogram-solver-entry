// Nonogram solver: exact constraint propagation + backtracking.
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
// Plain JavaScript (no TypeScript-only syntax) so Node 22 runs it as-is.
// Cell values: 0 unknown, 1 filled, 2 empty. Deterministic: fixed iteration
// order, no clock, no randomness; search is capped by a work counter.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// --- puzzle parsing ---
// puzzle.txt: "W H", then H row-clue lines, then W column-clue lines.
// A clue line is space-separated block lengths; empty (or "0") means no blocks.
export function parsePuzzle(text) {
  const lines = text.split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const parseClue = (s) => {
    const t = (s ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < h; y++) rows.push(parseClue(lines[1 + y]));
  for (let x = 0; x < w; x++) cols.push(parseClue(lines[1 + h + x]));
  return { w, h, rows, cols };
}

// --- one line, solved exactly by dynamic programming ---
// Returns { ok, forced }: forced[i] is 1/2 when every placement consistent
// with the known cells agrees on cell i, else 0. ok is false when no
// placement is consistent with the known cells.
export function solveLine(cells, clues) {
  const n = cells.length;
  const k = clues.length;
  const W = k + 1; // stride of the flat DP tables
  const fwd = new Uint8Array((n + 1) * W); // fwd[i][j]: first j blocks fit in first i cells
  const bwd = new Uint8Array((n + 1) * W); // bwd[i][j]: last j blocks fit in cells[i..n-1]
  const bad = new Uint16Array(n + 1); // bad[i]: empty-known cells among cells[0..i-1]
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (cells[i] === 2 ? 1 : 0);
  const blockFree = (s, L) => bad[s + L] - bad[s] === 0;
  fwd[0] = 1;
  for (let i = 1; i <= n; i++) {
    const row = i * W;
    const prev = (i - 1) * W;
    fwd[row] = fwd[prev] && cells[i - 1] !== 1 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (fwd[prev + j] && cells[i - 1] !== 1) v = 1; // cell i-1 empty
      else {
        const L = clues[j - 1];
        const s = i - L;
        if (s >= 0 && blockFree(s, L) && fwd[Math.max(0, s - 1) * W + (j - 1)] && (s === 0 || cells[s - 1] !== 1)) v = 1;
      }
      fwd[row + j] = v;
    }
  }
  if (!fwd[n * W + k]) return { ok: false, forced: null };
  bwd[n * W] = 1; // bwd[n][0]
  for (let i = n - 1; i >= 0; i--) {
    const row = i * W;
    const next = (i + 1) * W;
    bwd[row] = bwd[next] && cells[i] !== 1 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (cells[i] !== 1 && bwd[next + j]) v = 1; // cell i empty
      else {
        const L = clues[k - j]; // block k-j starts at i
        const e = i + L;
        if (e <= n && blockFree(i, L) && (e === n || cells[e] !== 1) && bwd[Math.min(e + 1, n) * W + (j - 1)]) v = 1;
      }
      bwd[row + j] = v;
    }
  }
  const forced = new Array(n).fill(0);
  const canEmpty = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (cells[p] !== 1) {
      for (let j = 0; j <= k; j++) {
        if (fwd[p * W + j] && bwd[(p + 1) * W + (k - j)]) { canEmpty[p] = 1; break; }
      }
    }
  }
  const canFill = new Uint8Array(n);
  for (let j = 0; j < k; j++) {
    const L = clues[j];
    for (let s = 0; s + L <= n; s++) {
      if (!blockFree(s, L)) continue;
      if (s > 0 && cells[s - 1] === 1) continue; // separator before
      if (s + L < n && cells[s + L] === 1) continue; // separator after
      if (!fwd[Math.max(0, s - 1) * W + j]) continue;
      if (!bwd[Math.min(s + L + 1, n) * W + (k - j - 1)]) continue;
      for (let p = s; p < s + L; p++) canFill[p] = 1;
    }
  }
  for (let p = 0; p < n; p++) {
    if (canFill[p] && !canEmpty[p]) forced[p] = 1;
    else if (canEmpty[p] && !canFill[p]) forced[p] = 2;
  }
  return { ok: true, forced };
}

// Exact placement count as a double (exact while < 2^53, relative error
// ~1e-16 above that; enough to compare lines and to rank fractions).
export function countPlacements(cells, clues) {
  const n = cells.length;
  const k = clues.length;
  const W = k + 1;
  const bad = new Uint16Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (cells[i] === 2 ? 1 : 0);
  const cnt = new Float64Array((n + 1) * W);
  cnt[0] = 1;
  for (let i = 1; i <= n; i++) {
    const row = i * W;
    const prev = (i - 1) * W;
    cnt[row] = cells[i - 1] !== 1 ? cnt[prev] : 0;
    for (let j = 1; j <= k; j++) {
      let v = cells[i - 1] !== 1 ? cnt[prev + j] : 0;
      const L = clues[j - 1];
      const s = i - L;
      if (s >= 0 && bad[s + L] - bad[s] === 0 && (s === 0 || cells[s - 1] !== 1)) {
        v += cnt[Math.max(0, s - 1) * W + (j - 1)];
      }
      cnt[row + j] = v;
    }
  }
  return cnt[n * W + k];
}

// Per-cell fill fractions for one line, from counting DPs.
// Returns { total, frac } or null when no placement is consistent.
export function lineFillFractions(cells, clues) {
  const n = cells.length;
  const k = clues.length;
  const W = k + 1;
  const bad = new Uint16Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (cells[i] === 2 ? 1 : 0);
  const fwd = new Float64Array((n + 1) * W);
  fwd[0] = 1;
  for (let i = 1; i <= n; i++) {
    const row = i * W;
    const prev = (i - 1) * W;
    fwd[row] = cells[i - 1] !== 1 ? fwd[prev] : 0;
    for (let j = 1; j <= k; j++) {
      let v = cells[i - 1] !== 1 ? fwd[prev + j] : 0;
      const L = clues[j - 1];
      const s = i - L;
      if (s >= 0 && bad[s + L] - bad[s] === 0 && (s === 0 || cells[s - 1] !== 1)) {
        v += fwd[Math.max(0, s - 1) * W + (j - 1)];
      }
      fwd[row + j] = v;
    }
  }
  const total = fwd[n * W + k];
  if (total === 0) return null;
  const bwd = new Float64Array((n + 1) * W);
  bwd[n * W] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const row = i * W;
    const next = (i + 1) * W;
    bwd[row] = cells[i] !== 1 ? bwd[next] : 0;
    for (let j = 1; j <= k; j++) {
      let v = cells[i] !== 1 ? bwd[next + j] : 0;
      const L = clues[k - j];
      const e = i + L;
      if (e <= n && bad[e] - bad[i] === 0 && (e === n || cells[e] !== 1)) {
        v += bwd[Math.min(e + 1, n) * W + (j - 1)];
      }
      bwd[row + j] = v;
    }
  }
  const frac = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    let empty = 0;
    for (let j = 0; j <= k; j++) empty += fwd[p * W + j] * bwd[(p + 1) * W + (k - j)];
    frac[p] = 1 - empty / total;
  }
  return { total, frac };
}

// Enumerate placements of `clues` on `cells` (full lines of 1/2), at most cap.
export function enumeratePlacements(cells, clues, cap) {
  const n = cells.length;
  const out = [];
  const assign = new Array(n).fill(2);
  function rec(j, minPos) {
    if (out.length >= cap) return;
    if (j === clues.length) {
      for (let i = minPos; i < n; i++) if (cells[i] === 1) return;
      for (let i = 0; i < n; i++) {
        if (cells[i] === 1 && assign[i] !== 1) return;
        if (cells[i] === 2 && assign[i] !== 2) return;
      }
      out.push(assign.slice());
      return;
    }
    const L = clues[j];
    let rest = 0;
    for (let t = j + 1; t < clues.length; t++) rest += clues[t] + 1;
    const maxStart = n - L - rest;
    for (let s = minPos; s <= maxStart; s++) {
      let ok = true;
      for (let i = minPos; i < s; i++) if (cells[i] === 1) { ok = false; break; }
      if (!ok) continue;
      for (let i = s; i < s + L; i++) if (cells[i] === 2) { ok = false; break; }
      if (!ok) continue;
      for (let i = s; i < s + L; i++) assign[i] = 1;
      rec(j + 1, s + L + 1);
      for (let i = s; i < s + L; i++) assign[i] = 2;
      if (out.length >= cap) return;
    }
  }
  rec(0, 0);
  return out;
}

// --- propagation: repeat line solving until fixpoint or contradiction ---
// Returns 'ok', 'dead' (contradiction), or 'budget' (work cap hit).
// seed: line ids to start from (only lines through changed cells can gain
// new forced cells); null seeds with every line (first call on a grid).
function propagate(grid, w, h, rows, cols, state, seed) {
  const total = h + w;
  const queue = [];
  const inQ = new Uint8Array(total);
  const start = seed ?? Array.from({ length: total }, (_, i) => i);
  for (const id of start) {
    if (!inQ[id]) { queue.push(id); inQ[id] = 1; }
  }
  while (queue.length > 0) {
    const id = queue.pop();
    inQ[id] = 0;
    state.work++;
    if (state.work > state.budget) return 'budget';
    const isRow = id < h;
    const len = isRow ? w : h;
    const clues = isRow ? rows[id] : cols[id - h];
    const cells = new Array(len);
    if (isRow) {
      const base = id * w;
      for (let i = 0; i < w; i++) cells[i] = grid[base + i];
    } else {
      const c = id - h;
      for (let i = 0; i < h; i++) cells[i] = grid[i * w + c];
    }
    const { ok, forced } = solveLine(cells, clues);
    if (!ok) return 'dead';
    for (let i = 0; i < len; i++) {
      if (forced[i] !== 0 && forced[i] !== cells[i]) {
        const idx = isRow ? id * w + i : i * w + (id - h);
        grid[idx] = forced[i];
        const cross = isRow ? h + i : i;
        if (!inQ[cross]) { queue.push(cross); inQ[cross] = 1; }
      }
    }
  }
  return 'ok';
}

// Full probing: repeatedly try both values of every unknown cell (seeded
// propagation each way); a contradiction forces the opposite value. Runs
// rounds until one yields no deduction, the puzzle is solved, the probe
// work cap is hit, or the global budget is hit. Returns 'solved', 'ok'
// (stalled with unknowns left), 'dead' (contradiction), or 'budget'.
const PROBE_WORK_CAP = 150000;

function probeFull(grid, w, h, rows, cols, state) {
  const probeCap = state.work + PROBE_WORK_CAP;
  for (;;) {
    let u0 = 0;
    for (let i = 0; i < w * h; i++) if (grid[i] === 0) u0++;
    if (u0 === 0) return 'solved';
    let deductions = 0;
    for (let idx = 0; idx < w * h; idx++) {
      if (grid[idx] !== 0) continue;
      if (state.work > probeCap) return 'ok';
      if (state.work > state.budget) return 'budget';
      const row = Math.floor(idx / w);
      const col = idx % w;
      let forced = 0;
      let solvedByTrial = false;
      for (const v of [1, 2]) {
        const trial = grid.slice();
        trial[idx] = v;
        const tp = propagate(trial, w, h, rows, cols, state, [row, h + col]);
        if (tp === 'budget') return 'budget';
        if (tp === 'dead') { forced = 3 - v; break; }
        let trialUnknown = -1;
        for (let i = 0; i < w * h; i++) {
          if (trial[i] === 0) { trialUnknown = i; break; }
        }
        if (trialUnknown === -1) { solvedByTrial = true; grid.set(trial); break; }
      }
      if (solvedByTrial) return 'solved';
      if (forced) {
        grid[idx] = forced;
        const rp = propagate(grid, w, h, rows, cols, state, [row, h + col]);
        if (rp === 'budget') return 'budget';
        if (rp !== 'ok') return 'dead';
        if (state.onDeduct) state.onDeduct();
        deductions++;
      }
    }
    if (deductions === 0) return 'ok';
    let u1 = 0;
    for (let i = 0; i < w * h; i++) if (grid[i] === 0) u1++;
    // Stop early when probing barely dents the puzzle: the cascade is not
    // igniting, and further rounds are wasted work.
    if (u0 - u1 < Math.max(2, Math.floor(u0 / 100))) return 'ok';
  }
}

// --- search: propagate, probe, then branch on the most constrained line ---

function getLine(grid, w, h, id) {
  const isRow = id < h;
  const len = isRow ? w : h;
  const cells = new Array(len);
  if (isRow) {
    const base = id * w;
    for (let i = 0; i < w; i++) cells[i] = grid[base + i];
  } else {
    const c = id - h;
    for (let i = 0; i < h; i++) cells[i] = grid[i * w + c];
  }
  return cells;
}

function setLine(grid, w, h, id, values) {
  if (id < h) {
    const base = id * w;
    for (let i = 0; i < w; i++) grid[base + i] = values[i];
  } else {
    const c = id - h;
    for (let i = 0; i < h; i++) grid[i * w + c] = values[i];
  }
}

// Probing: at a stuck node, try the minority value of a few cells of the
// most constrained line; a contradiction there forces the majority value.
// A line with u unknowns has at most 2^u placements, so few unknowns means
// a strong line branch; more unknowns means probe, then cell-branch.
const LINE_BRANCH_MAX_UNKNOWN = 4;
const PROBE_CELLS = 6;

function search(grid, w, h, rows, cols, state, seed, depth) {
  state.nodes++;
  if (depth > state.maxDepth) state.maxDepth = depth;
  if (propagate(grid, w, h, rows, cols, state, seed) !== 'ok') return false;
  if (depth === 0) {
    const pr = probeFull(grid, w, h, rows, cols, state);
    if (pr === 'solved') return true;
    if (pr === 'dead' || pr === 'budget') return false;
  }
  for (;;) {
    let firstUnknown = -1;
    for (let i = 0; i < w * h; i++) {
      if (grid[i] === 0) { firstUnknown = i; break; }
    }
    if (firstUnknown === -1) return true;
    // Line with the fewest unknowns.
    let bestId = -1;
    let bestU = Infinity;
    for (let y = 0; y < h; y++) {
      let u = 0;
      const base = y * w;
      for (let x = 0; x < w; x++) if (grid[base + x] === 0) u++;
      if (u > 0 && u < bestU) { bestU = u; bestId = y; }
    }
    for (let x = 0; x < w; x++) {
      let u = 0;
      for (let y = 0; y < h; y++) if (grid[y * w + x] === 0) u++;
      if (u > 0 && u < bestU) { bestU = u; bestId = h + x; }
    }
    if (bestId === -1) return false;
    const clues = bestId < h ? rows[bestId] : cols[bestId - h];
    const cells = getLine(grid, w, h, bestId);
    if (bestU <= LINE_BRANCH_MAX_UNKNOWN) {
      if (state.onBranch) state.onBranch({ type: 'line', unknowns: bestU, id: bestId });
      const placements = enumeratePlacements(cells, clues, (1 << bestU) + 1);
      for (const placement of placements) {
        const next = grid.slice();
        setLine(next, w, h, bestId, placement);
        const childSeed = [bestId];
        for (let i = 0; i < cells.length; i++) {
          if (placement[i] !== cells[i]) childSeed.push(bestId < h ? h + i : i);
        }
        if (search(next, w, h, rows, cols, state, childSeed, depth + 1)) {
          grid.set(next);
          return true;
        }
        if (state.work > state.budget) return false;
      }
      return false;
    }
    // Probe the line's unknown cells, most balanced fill fraction first.
    const fr = lineFillFractions(cells, clues);
    const cands = [];
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== 0) continue;
      cands.push({ cell: i, frac: fr ? fr.frac[i] : 0.5 });
    }
    cands.sort((a, b) => Math.abs(a.frac - 0.5) - Math.abs(b.frac - 0.5));
    let deducted = false;
    for (const { cell, frac } of cands.slice(0, PROBE_CELLS)) {
      const row = bestId < h ? bestId : cell;
      const col = bestId < h ? cell : bestId - h;
      const idx = row * w + col;
      const minority = frac < 0.5 ? 1 : 2;
      const majority = 3 - minority;
      const trial = grid.slice();
      trial[idx] = minority;
      const tp = propagate(trial, w, h, rows, cols, state, [row, h + col]);
      if (tp === 'budget') return false;
      if (tp === 'dead') {
        grid[idx] = majority;
        if (propagate(grid, w, h, rows, cols, state, [row, h + col]) !== 'ok') return false;
        if (state.onDeduct) state.onDeduct();
        deducted = true;
        break;
      }
      if (tp === 'ok') {
        let trialUnknown = -1;
        for (let i = 0; i < w * h; i++) {
          if (trial[i] === 0) { trialUnknown = i; break; }
        }
        if (trialUnknown === -1) {
          grid.set(trial);
          return true;
        }
      }
    }
    if (deducted) continue;
    // No probe forced anything: branch on the most balanced candidate cell,
    // majority value first.
    if (state.onBranch) state.onBranch({ type: 'cell', unknowns: bestU, id: bestId });
    const { cell, frac } = cands[0];
    const row = bestId < h ? bestId : cell;
    const col = bestId < h ? cell : bestId - h;
    const idx = row * w + col;
    const order = frac >= 0.5 ? [1, 2] : [2, 1];
    for (const value of order) {
      const next = grid.slice();
      next[idx] = value;
      if (search(next, w, h, rows, cols, state, [row, h + col], depth + 1)) {
        grid.set(next);
        return true;
      }
      if (state.work > state.budget) return false;
    }
    return false;
  }
}

// Solve one puzzle. budget is a deterministic work cap (line evaluations).
// Returns { grid, solved, work, nodes }. An unsolved grid keeps its
// propagated partial assignment (unknowns read as '.' by the writer).
// opts.onBranch, when given, is called at each branch (diagnostics only).
export function solvePuzzle(puzzle, budget, opts) {
  const { w, h, rows, cols } = puzzle;
  const grid = new Uint8Array(w * h);
  const state = { work: 0, nodes: 0, maxDepth: 0, budget, onBranch: opts?.onBranch, onDeduct: opts?.onDeduct };
  const solved = search(grid, w, h, rows, cols, state, null, 0);
  return { grid, solved, work: state.work, nodes: state.nodes, maxDepth: state.maxDepth };
}

// --- entrypoint ---
// One deterministic work budget for the whole set (line evaluations), split
// by puzzle size: small puzzles solve in <1k work, the 40-50 tier can need
// ~100k, and the 60-70 tier does not solve in any affordable budget, so its
// spend is capped tight. The caps keep the whole run well inside the 60 s
// wall even if the scored set is harder than practice.
const GLOBAL_WORK_BUDGET = 300000;

function puzzleCap(puzzle) {
  const side = Math.max(puzzle.w, puzzle.h);
  if (side <= 30) return 30000;
  if (side <= 50) return 150000;
  return 30000;
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  let spent = 0;
  for (const id of readdirSync(I).sort()) {
    let puzzle;
    try {
      puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    } catch {
      continue;
    }
    const budget = Math.max(0, Math.min(puzzleCap(puzzle), GLOBAL_WORK_BUDGET - spent));
    const { grid, work } = solvePuzzle(puzzle, budget);
    spent += work;
    const lines = [];
    for (let y = 0; y < puzzle.h; y++) {
      let row = '';
      for (let x = 0; x < puzzle.w; x++) row += grid[y * puzzle.w + x] === 1 ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
