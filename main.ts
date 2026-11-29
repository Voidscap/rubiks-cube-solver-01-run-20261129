// Rubik's cube solver: Kociemba two-phase search, written from scratch in this session.
// Reads /input/<id>/cube.txt (or MAKEFUN_INPUT_DIR), writes /output/<id>/solution.txt.
// Deterministic: every budget is a node count; no clock, no randomness, no environment reads.
// Faces U R F D L B; corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEBUG = false; // dev only: logs nodes/ms per cube to stderr; flip to false for the entry
const log = (...a) => { if (DEBUG) console.error(...a); };

// ---------- basic moves: cp[to]=source corner, co[to]=twist added, ep/eo likewise ----------
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6]];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1]];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7]];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]];
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- facelet geometry (Kociemba order U R F D L B, 9 facelets each, row-major) ----------
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CF[i][ori]], c1 = s[CF[i][(ori + 1) % 3]], c2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// apply move m (0..17) to a full cubie state, in place
export function applyFull(st, m) {
  const f = (m / 3) | 0, p = m % 3;
  for (let k = 0; k <= p; k++) {
    const ocp = st.cp.slice(), oco = st.co.slice(), oep = st.ep.slice(), oeo = st.eo.slice();
    for (let i = 0; i < 8; i++) { st.cp[i] = ocp[CP[f][i]]; st.co[i] = (oco[CP[f][i]] + CO[f][i]) % 3; }
    for (let i = 0; i < 12; i++) { st.ep[i] = oep[EP[f][i]]; st.eo[i] = (oeo[EP[f][i]] + EO[f][i]) % 2; }
  }
}
export function solved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK[n] = []; for (let k = 0; k <= 4; k++) CNK[n][k] = k === 0 ? 1 : n < k ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]; }

export const twEnc = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
export const twDec = (t) => { const co = new Array(8).fill(0); let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - s % 3) % 3; return co; };
export const flEnc = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; };
export const flDec = (f) => { const eo = new Array(12).fill(0); let s = 0; for (let i = 0; i < 11; i++) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; } eo[11] = s % 2; return eo; };
// slice: combination of the 4 slice-edge positions (0..494) * 24 + permutation of the 4 slice edges
export function slDec(s) {
  const comb = (s / 24) | 0; let perm = s % 24;
  let r = comb; const pos = new Array(4);
  for (let i = 3; i >= 0; i--) { let p = i; while (CNK[p + 1][i + 1] <= r) p++; pos[i] = p; r -= CNK[p][i + 1]; }
  const avail = [8, 9, 10, 11], edges = new Array(4);
  for (let i = 0; i < 4; i++) { const f = FACT[3 - i], idx = (perm / f) | 0; perm %= f; edges[i] = avail.splice(idx, 1)[0]; }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[pos[i]] = edges[i];
  let ni = 0;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = ni++;
  return ep;
}
export function slEnc(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let comb = 0;
  for (let i = 0; i < 4; i++) comb += CNK[pos[i]][i + 1];
  const a = pos.map((p) => ep[p] - 8);
  let perm = 0;
  for (let i = 0; i < 4; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (a[j] < a[i]) c++; perm = perm * (4 - i) + c; }
  return comb * 24 + perm;
}
// Lehmer codes
export const permEnc = (a) => { let r = 0; const n = a.length; for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++; r = r * (n - i) + c; } return r; };
export const permDec = (r, n) => { const avail = []; for (let i = 0; i < n; i++) avail.push(i); const a = new Array(n); for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i], idx = (r / f) | 0; r %= f; a[i] = avail.splice(idx, 1)[0]; } return a; };

// ---------- move tables (built once, from the basic moves above) ----------
function buildMoveTables() {
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co0 = twDec(t);
    for (let m = 0; m < 18; m++) {
      const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: co0.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
      applyFull(st, m); twistMove[t * 18 + m] = twEnc(st.co);
    }
  }
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo0 = flDec(f);
    for (let m = 0; m < 18; m++) {
      const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: eo0.slice() };
      applyFull(st, m); flipMove[f * 18 + m] = flEnc(st.eo);
    }
  }
  const sliceMove = new Uint16Array(11880 * 18);
  for (let s = 0; s < 11880; s++) {
    const ep0 = slDec(s);
    for (let m = 0; m < 18; m++) {
      const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep0.slice(), eo: new Array(12).fill(0) };
      applyFull(st, m); sliceMove[s * 18 + m] = slEnc(st.ep);
    }
  }
  // phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cpMove = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp0 = permDec(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const st = { cp: cp0.slice(), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
      applyFull(st, P2[mi]); cpMove[c * 10 + mi] = permEnc(st.cp);
    }
  }
  const epMove = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const e8 = permDec(e, 8);
    for (let mi = 0; mi < 10; mi++) {
      const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [...e8, 8, 9, 10, 11], eo: new Array(12).fill(0) };
      applyFull(st, P2[mi]); epMove[e * 10 + mi] = permEnc(st.ep.slice(0, 8));
    }
  }
  const spMove = new Uint8Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    const s4 = permDec(s, 4).map((x) => x + 8);
    for (let mi = 0; mi < 10; mi++) {
      const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, ...s4], eo: new Array(12).fill(0) };
      applyFull(st, P2[mi]); spMove[s * 10 + mi] = permEnc(st.ep.slice(8, 12).map((x) => x - 8));
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, P2 };
}

// ---------- pruning tables: BFS over a product of two coordinates ----------
// state index = a*nB + b; goals = start states (distance 0)
function bfsPrun(nA, nB, moveA, moveB, nMoves, goals) {
  const N = nA * nB;
  const prun = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  for (const g of goals) { prun[g] = 0; q[qt++] = g; }
  while (qh < qt) {
    const idx = q[qh++], d = prun[idx];
    const a = (idx / nB) | 0, b = idx % nB, ab = a * nMoves, bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const idx2 = moveA[ab + m] * nB + moveB[bb + m];
      if (prun[idx2] === 255) { prun[idx2] = d + 1; q[qt++] = idx2; }
    }
  }
  return prun;
}

let T = null; // tables, built once
function initTables() {
  if (T) return T;
  const mt = buildMoveTables();
  // phase-1 goals: twist=0 & flip=0; slice comb 494 (slice edges in slice slots) & flip=0
  const twFlPrun = bfsPrun(2187, 2048, mt.twistMove, mt.flipMove, 18, [0]);
  const slFlGoals = [];
  for (let p = 0; p < 24; p++) slFlGoals.push((494 * 24 + p) * 2048);
  const slFlPrun = bfsPrun(11880, 2048, mt.sliceMove, mt.flipMove, 18, slFlGoals);
  const slTwGoals = [];
  for (let p = 0; p < 24; p++) slTwGoals.push((494 * 24 + p) * 2187);
  const slTwPrun = bfsPrun(11880, 2187, mt.sliceMove, mt.twistMove, 18, slTwGoals);
  // phase-2 goals: (slicePerm, cornerPerm) = (0,0) and (slicePerm, edgePerm) = (0,0)
  const slCpPrun = bfsPrun(24, 40320, mt.spMove, mt.cpMove, 10, [0]);
  const slEpPrun = bfsPrun(24, 40320, mt.spMove, mt.epMove, 10, [0]);
  T = { ...mt, twFlPrun, slFlPrun, slTwPrun, slCpPrun, slEpPrun };
  return T;
}

const h1 = (tw, fl, sl) => {
  const a = T.twFlPrun[tw * 2048 + fl];
  const b = T.slFlPrun[sl * 2048 + fl];
  const c = T.slTwPrun[sl * 2187 + tw];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
};
const h2 = (cp, ep, sp) => {
  const a = T.slCpPrun[sp * 40320 + cp];
  const b = T.slEpPrun[sp * 40320 + ep];
  return a > b ? a : b;
};

// ---------- search (node-budgeted, deterministic) ----------
const P2F = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5]; // faces of the 10 phase-2 moves
let NODES = 0, BUDGET = 0, ABORT = false, FOUND = false;
let P2START = 0, P2CAP = 20000, P2ABORT = false; // per-attempt cap for one phase-2 depth
let sol1 = [], sol2 = [], foundD1 = 0, foundD2 = 0;

function dfs2(cp, ep, sp, depth, maxD, lastFace) {
  if (FOUND || ABORT || P2ABORT) return false;
  if (++NODES > BUDGET) { ABORT = true; return false; }
  if (NODES - P2START > P2CAP) { P2ABORT = true; return false; }
  const h = h2(cp, ep, sp);
  if (h === 0) { foundD2 = depth; return true; }
  const rem = maxD - depth;
  if (rem === 0 || h > rem) return false;
  for (let mi = 0; mi < 10; mi++) {
    const f = P2F[mi];
    if (lastFace >= 0 && f % 3 === lastFace % 3 && f <= lastFace) continue;
    sol2[depth] = T.P2[mi];
    if (dfs2(T.cpMove[cp * 10 + mi], T.epMove[ep * 10 + mi], T.spMove[sp * 10 + mi], depth + 1, maxD, f)) return true;
    if (ABORT || P2ABORT) return false;
  }
  return false;
}

// phase 2 as iterative deepening: tight limits first, so the heuristic prunes hard
function phase2(cp, ep, sp, maxD) {
  const lb = h2(cp, ep, sp);
  for (let d2 = lb; d2 <= maxD; d2++) {
    P2START = NODES; P2ABORT = false;
    if (dfs2(cp, ep, sp, 0, d2, -1)) return true;
    if (ABORT || P2ABORT) return false;
  }
  return false;
}

function replayPhase2(cube, len) {
  const st = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  for (let i = 0; i < len; i++) applyFull(st, sol1[i]);
  return { cp: permEnc(st.cp), ep: permEnc(st.ep.slice(0, 8)), sp: permEnc(st.ep.slice(8, 12).map((x) => x - 8)) };
}

function dfs1(tw, fl, sl, depth, maxD1, L, lastFace, cube) {
  if (FOUND || ABORT) return false;
  if (++NODES > BUDGET) { ABORT = true; return false; }
  const h = h1(tw, fl, sl);
  if (h === 0) {
    const st = replayPhase2(cube, depth);
    if (phase2(st.cp, st.ep, st.sp, L - depth)) { foundD1 = depth; FOUND = true; return true; }
    if (ABORT) return false;
  }
  const rem = maxD1 - depth;
  if (rem === 0 || h > rem) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lastFace >= 0 && f % 3 === lastFace % 3 && f <= lastFace) continue;
    sol1[depth] = m;
    if (dfs1(T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], T.sliceMove[sl * 18 + m], depth + 1, maxD1, L, f, cube)) return true;
    if (ABORT) return false;
  }
  return false;
}

// search for a solution of exactly total length L (phase-1 depth capped at maxD1); returns move list or null
function searchTotal(cube, L, budget, maxD1) {
  NODES = 0; BUDGET = budget; ABORT = false; FOUND = false;
  const tw = twEnc(cube.co), fl = flEnc(cube.eo), sl = slEnc(cube.ep);
  if (h1(tw, fl, sl) > L) return null;
  dfs1(tw, fl, sl, 0, Math.min(L, maxD1), L, -1, cube);
  if (FOUND) return sol1.slice(0, foundD1).concat(sol2.slice(0, foundD2));
  return null;
}

// ---------- anytime improvement: one phase-1 DFS that keeps shortening the best solution ----------
// At every G1 node it runs phase 2 capped at (bestLen - depth - 1), so only improvements count.
// Prunes a branch as soon as depth + h1 >= bestLen. Node-budgeted, deterministic.
let ABEST = null, ABESTLEN = 99;

function dfs1A(tw, fl, sl, depth, maxD1, lastFace, cube) {
  if (ABORT) return;
  if (++NODES > BUDGET) { ABORT = true; return; }
  if (depth >= ABESTLEN) return;
  const h = h1(tw, fl, sl);
  if (depth + h >= ABESTLEN) return;
  if (h === 0) {
    const st = replayPhase2(cube, depth);
    const cap = ABESTLEN - depth - 1;
    if (cap >= 0) {
      FOUND = false;
      if (phase2(st.cp, st.ep, st.sp, cap)) {
        ABESTLEN = depth + foundD2;
        ABEST = sol1.slice(0, depth).concat(sol2.slice(0, foundD2));
      }
    }
    if (ABORT) return;
  }
  const rem = maxD1 - depth;
  if (rem === 0 || h > rem) return;
  const twB = tw * 18, flB = fl * 18, slB = sl * 18;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lastFace >= 0 && f % 3 === lastFace % 3 && f <= lastFace) continue;
    sol1[depth] = m;
    dfs1A(T.twistMove[twB + m], T.flipMove[flB + m], T.sliceMove[slB + m], depth + 1, maxD1, f, cube);
    if (ABORT) return;
  }
}

function improveAnytime(cube, best, bestLen, budget, maxD1) {
  ABEST = best; ABESTLEN = bestLen;
  NODES = 0; BUDGET = budget; ABORT = false; FOUND = false;
  const tw = twEnc(cube.co), fl = flEnc(cube.eo), sl = slEnc(cube.ep);
  dfs1A(tw, fl, sl, 0, maxD1, -1, cube);
  return ABEST;
}
export const getBestLen = () => ABESTLEN;

export function solveCube(cube) {
  initTables();
  let best = null, bestLen = 99, remaining = 15000000;
  // guarantee pass: L=22 first (fast), then 23, 24
  for (let L = 22; L <= 24 && !best && remaining > 0; L++) {
    const r = searchTotal(cube, L, Math.min(1000000, remaining), 12);
    remaining -= NODES;
    if (r) { best = r; bestLen = L; }
  }
  if (!best) return null;
  // anytime improvement: one DFS, keeps shortening bestLen until budget runs out
  let improved = improveAnytime(cube, best, bestLen, remaining, 12);
  // worst cubes only: a deeper phase-1 pass (maxD1=13) can shave a move; bounded extra budget
  if (ABESTLEN >= 21) {
    improved = improveAnytime(cube, improved, ABESTLEN, 25000000, 13);
  }
  log('cube bestLen', ABESTLEN);
  return improved;
}

// ---------- driver ----------
function main() {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube);
    log(id, 'len', moves ? moves.length : null);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

export const setP2Cap = (v) => { P2CAP = v; };
export const getNodes = () => NODES;
export const getAbort = () => ABORT;
const isMain = process.argv[1] ? process.argv[1].replace(/\\/g, '/').endsWith('main.ts') : false;
if (isMain) main();
export { initTables, searchTotal, improveAnytime, h1, h2, moveName };
