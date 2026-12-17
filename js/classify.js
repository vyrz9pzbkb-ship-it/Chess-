// Move classification like chess.com: Book, Brilliant, Great, Best, Excellent, Good,
// Inaccuracy, Mistake, Miss, Blunder. Pure logic (no DOM): used by the Análise page,
// the Play review and tools/test-classify.mjs.
//
// Scores are Stockfish scores from the side to move's point of view ({cp} or {mate}).

export const CLASSES = {
  book:       { label: 'Book',       pt: 'Teórico',        plural: 'Teóricos',         sym: '📖', color: '#a88865', say: 'Lance teórico.' },
  brilliant:  { label: 'Brilliant',  pt: 'Brilhante',      plural: 'Brilhantes',       sym: '!!', color: '#1baca6', say: 'Lance brilhante!' },
  great:      { label: 'Great',      pt: 'Ótimo',          plural: 'Ótimos',           sym: '!',  color: '#5c8bb0', say: 'Ótimo lance!' },
  best:       { label: 'Best',       pt: 'Melhor',         plural: 'Melhores',         sym: '★',  color: '#96bc4b', say: 'Melhor lance!' },
  excellent:  { label: 'Excellent',  pt: 'Excelente',      plural: 'Excelentes',       sym: '👍', color: '#96af8b', say: 'Excelente!' },
  good:       { label: 'Good',       pt: 'Bom',            plural: 'Bons',             sym: '✓',  color: '#95b776', say: 'Bom lance.' },
  inaccuracy: { label: 'Inaccuracy', pt: 'Imprecisão',     plural: 'Imprecisões',      sym: '?!', color: '#f7c045', say: 'Imprecisão.' },
  mistake:    { label: 'Mistake',    pt: 'Erro',           plural: 'Erros',            sym: '?',  color: '#e58f2a', say: 'Erro.' },
  miss:       { label: 'Miss',       pt: 'Chance perdida', plural: 'Chances perdidas', sym: '✕',  color: '#ee6b55', say: 'Chance perdida!' },
  blunder:    { label: 'Blunder',    pt: 'Erro grave',     plural: 'Erros graves',     sym: '??', color: '#ca3431', say: 'Erro grave!' },
};
export const ORDER = Object.keys(CLASSES);
export const KEY_BY_LABEL = Object.fromEntries(ORDER.map(k => [CLASSES[k].label, k]));

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

/** Win chance (0-100) of the side to move for a Stockfish score. Mate for = 100, against = 0. */
export function winPct(score) {
  if (!score) return 50;
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1);
}

/** Accuracy of one move (0-100) from its win% loss (Lichess formula). */
export const moveAccuracy = loss => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, loss)) - 3.1669));

/** Static exchange: what the side to move wins by capturing on `sq` (0 if it shouldn't). */
function see(g, sq, depth = 0) {
  const target = g.get(sq);
  if (!target || depth > 12) return 0;
  const caps = g.moves({ verbose: true }).filter(m => m.to === sq && m.captured);
  if (!caps.length) return 0;
  caps.sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  g.move(caps[0]);
  const v = VALUE[target.type] - see(g, sq, depth + 1);
  g.undo();
  return Math.max(0, v);
}

/** The opponent of the side to move in `fen` gets the move (for "what was hanging before?"). */
function flipFen(fen) {
  const p = fen.split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w';
  p[3] = '-';
  return p.join(' ');
}

/**
 * Does `move` give up material? The moved piece (or another piece it leaves behind) can be
 * won by the opponent in a static exchange for at least 2 points more than before.
 */
export function isSacrifice(Chess, fenBefore, move) {
  const g = new Chess(fenBefore);
  const me = g.turn();
  // threats that already existed (opponent to move in the position before)
  const threatBefore = {};
  if (!g.in_check()) {
    const nb = new Chess(flipFen(fenBefore));
    nb.SQUARES.forEach(sq => {
      const p = nb.get(sq);
      if (p && p.color === me && p.type !== 'k') threatBefore[sq] = see(nb, sq);
    });
  }
  const m = g.move({ from: move.from, to: move.to, promotion: move.promotion });
  if (!m) return false;
  const gained = m.captured ? VALUE[m.captured] : 0;
  for (const sq of g.SQUARES) {
    const p = g.get(sq);
    if (!p || p.color !== me || p.type === 'k' || p.type === 'p') continue;
    const won = see(g, sq);
    if (!won) continue;
    const net = sq === m.to ? won - gained - (threatBefore[m.from] || 0) : won - (threatBefore[sq] || 0);
    if (net >= 2) return true;
  }
  return false;
}

/**
 * Classify one move.
 *   fenBefore     position before the move
 *   move          {from, to, promotion} (or a chess.js move)
 *   linesBefore   Stockfish lines of fenBefore (MultiPV 3), best first, mover's point of view
 *   scoreAfter    Stockfish score of the position after the move (opponent's point of view);
 *                 ignored when the move ends the game
 *   prev          classification of the previous move (by the opponent) or null
 *   book          true if the move is in the opening book
 * returns {key, label, loss, winBest, winAfter, best, bestSan, isBest, accuracy}
 */
export function classifyMove(Chess, { fenBefore, move, linesBefore, scoreAfter, prev = null, book = false }) {
  const g = new Chess(fenBefore);
  const played = g.move({ from: move.from, to: move.to, promotion: move.promotion });
  const uci = played.from + played.to + (played.promotion || '');
  const winAfter = g.in_checkmate() ? 100 : g.game_over() ? 50 : 100 - winPct(scoreAfter);
  const lines = linesBefore || [];
  const top = lines[0];
  const winBest = top ? Math.max(winPct(top.score), winAfter) : winAfter;
  const isBest = !top || top.move === uci || (g.in_checkmate() && top.score.mate === 1);
  const loss = isBest ? 0 : Math.max(0, winBest - winAfter);
  const bestSan = top ? new Chess(fenBefore).move({ from: top.move.slice(0, 2), to: top.move.slice(2, 4), promotion: top.move[4] }).san : played.san;
  const out = { key: '', loss, winBest, winAfter, best: top ? top.move : uci, bestSan, isBest, san: played.san, color: played.color, accuracy: moveAccuracy(loss) };
  const set = key => Object.assign(out, { key, label: CLASSES[key].label });

  if (book) return set('book');
  if ((isBest || loss <= 2) && winBest < 95 && winAfter >= 50 && isSacrifice(Chess, fenBefore, played)) return set('brilliant');
  if (isBest) {
    const second = lines[1];
    const onlyGood = second && winBest - winPct(second.score) >= 10;
    // turns the game: the mover was losing before the opponent's last move, now equal or better
    const turned = prev && prev.winBest != null && 100 - prev.winBest < 35 && winAfter >= 50;
    return set(onlyGood || turned ? 'great' : 'best');
  }
  // the opponent just erred badly and this move doesn't punish it
  if (prev && prev.loss >= 20 && loss > 10 && winBest >= 70) return set('miss');
  if (loss <= 2) return set('excellent');
  if (loss <= 5) return set('good');
  if (loss <= 10) return set('inaccuracy');
  if (loss <= 20) return set('mistake');
  return set('blunder');
}

/** Counts per class and accuracy for each side. results: classifications in game order. */
export function summarize(results) {
  const side = () => ({ counts: Object.fromEntries(ORDER.map(k => [k, 0])), acc: [], accuracy: null });
  const s = { w: side(), b: side() };
  for (const r of results) {
    if (!r || !r.key) continue;
    s[r.color].counts[r.key]++;
    s[r.color].acc.push(r.accuracy);
  }
  for (const c of ['w', 'b']) s[c].accuracy = s[c].acc.length ? Math.round(10 * s[c].acc.reduce((a, b) => a + b, 0) / s[c].acc.length) / 10 : null;
  return s;
}

/**
 * Opening book from data/openings.json: a Set of UCI move sequences ("e2e4 e7e5 ...").
 * A move is "Book" when the game so far (including it) is a prefix of a line, within 10 moves.
 */
export function buildBook(openings) {
  const set = new Set();
  for (const o of openings) for (const l of o.lines) {
    const seq = [];
    for (const m of l.moves) { seq.push(m.uci); set.add(seq.join(' ')); }
  }
  return set;
}
export const isBook = (book, ucis) => !!book && ucis.length <= 20 && book.has(ucis.join(' '));
