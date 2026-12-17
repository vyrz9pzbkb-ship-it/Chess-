// Classifies every move of a game with Stockfish (depth 16, MultiPV 3) and checks the
// expected labels. Run: node tools/test-classify.mjs
import { createRequire } from 'module';
import fs from 'fs';
import { classifyMove, summarize, buildBook, isBook, CLASSES } from '../js/classify.js';

const require = createRequire(import.meta.url);
const { Chess } = require('../vendor/chess.js/chess.js');
const { Engine } = require('./engine.js');

const PGN = '1.e4 c5 2.d4 cxd4 3.Qxd4 Nc6 4.Qd3 Nf6 5.Nf3 e5 6.Nxe5 Nxe5 7.Qg3 Qa5+ 8.Bd2 Bb4 9.c3 Bd6 10.c4 Qb6 11.a4 Qxb2 12.Bc3 Qc1+ 13.Ke2 Bb4 14.Bxb4 Qxc4+ 15.Ke1 Nxe4 16.Qxe5+ Qe6 17.Qd4 Nc3+ 18.Be2 Nxe2 19.Qxg7 b6 20.Qxh8#';
const EXPECT = { '18...Nxe2': 'miss', '19...b6': 'blunder' };

const sans = PGN.replace(/\d+\./g, ' ').trim().split(/\s+/);
const book = buildBook(JSON.parse(fs.readFileSync(new URL('../data/openings.json', import.meta.url))));
const engine = new Engine();
const g = new Chess();
const fens = [g.fen()];
const verbose = [];
for (const s of sans) { verbose.push(g.move(s)); fens.push(g.fen()); }

const evals = [];
for (const fen of fens) {
  const pos = new Chess(fen);
  evals.push(pos.game_over() ? null : await engine.analyse(fen, 16, 3));
}
let prev = null;
const results = [];
let fail = 0;
for (let i = 0; i < verbose.length; i++) {
  const m = verbose[i];
  const r = classifyMove(Chess, {
    fenBefore: fens[i], move: m, linesBefore: evals[i], scoreAfter: evals[i + 1] && evals[i + 1][0].score, prev,
    book: isBook(book, verbose.slice(0, i + 1).map(x => x.from + x.to + (x.promotion || ''))),
  });
  results.push(r); prev = r;
  const num = `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${m.san}`;
  const want = EXPECT[num];
  if (want && want !== r.key) fail++;
  console.log(`${num.padEnd(12)} ${CLASSES[r.key].sym.padEnd(3)} ${r.label.padEnd(11)} loss ${r.loss.toFixed(1).padStart(5)}  win ${r.winBest.toFixed(0)}→${r.winAfter.toFixed(0)}  best ${r.bestSan}${want ? (want === r.key ? '   ✔ expected ' : '   ✘ EXPECTED ') + want : ''}`);
}
const s = summarize(results);
for (const c of ['w', 'b']) console.log(c === 'w' ? 'White' : 'Black', 'accuracy', s[c].accuracy, Object.entries(s[c].counts).filter(([, n]) => n).map(([k, n]) => `${n} ${CLASSES[k].pt}`).join(', '));
console.log(fail ? `${fail} FAILED` : 'all expected labels OK');
engine.p.kill();
process.exit(fail ? 1 : 0);
