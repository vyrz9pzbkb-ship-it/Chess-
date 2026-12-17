// Análise: free board (both sides) with live Stockfish: top 5 moves, eval bar,
// arrow for the best move, and where your move ranked in the previous position.
import { Board, ARROW, uciToMove, moveToUci } from './board.js';
import { Engine } from './engine.js';
import { $, $$, el, fetchJSON } from './ui.js';
import { initVoiceCoach } from './voice-coach.js';
import { sanToWords } from './voice-parse.js';
import { classifyMove, summarize, buildBook, isBook, CLASSES, ORDER } from './classify.js';

const DEPTH = 20;
const MULTIPV = 5;

// one Stockfish worker for the whole page (the same engine wrapper and build the bot uses)
const engine = new Engine();
const board = new Board($('#board'));

let game = new Chess();
let moves = [];          // chess.js verbose moves played so far (the whole line)
let cursor = 0;          // how many of them are on the board (Voltar / Avançar)
let orientation = 'w';
let lines = [];          // latest engine lines for the position on the board
let linesFen = null;     // the position those lines belong to
let depthNow = 0;
let arrowMove = null;
let renderTimer = null;

/* ---------------- notation and evaluation ---------------- */
const PT = { K: 'R', Q: 'D', R: 'T', B: 'B', N: 'C' };
/** SAN in Portuguese: C cavalo, B bispo, T torre, D dama, R rei. */
const pt = san => san.replace(/[KQRBN]/g, c => PT[c]);
const sanOf = (fen, uci) => { const m = new Chess(fen).move(uciToMove(uci)); return m ? m.san : uci; };
/** Score from the side to move -> White's point of view, as text: +1.2, -0.5, M3, -M3. */
function fmtEval(score, turn) {
  const sign = turn === 'w' ? 1 : -1;
  if (score.mate !== undefined) {
    const m = score.mate * sign;
    if (m === 0) return turn === 'w' ? '-M0' : 'M0';
    return (m > 0 ? 'M' : '-M') + Math.abs(m);
  }
  const cp = (score.cp * sign) / 100;
  if (Math.abs(cp) < 0.05) return '0.0';          // no "-0.0"
  return (cp > 0 ? '+' : '') + cp.toFixed(1);
}
/** White's winning chances 0-100 (same curve as Lichess), for the eval bar. */
function whitePct(score, turn) {
  const sign = turn === 'w' ? 1 : -1;
  if (score.mate !== undefined) return score.mate * sign > 0 || (score.mate === 0 && turn === 'b') ? 100 : 0;
  const cp = score.cp * sign;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
const ordinal = n => `${n}º`;
const uciOf = m => m.from + m.to + (m.promotion || '');

/* ---------------- move classification (chess.com style) ---------------- */
const CLS_DEPTH = 16;
const clsCache = new Map();       // "fen|uci" -> Promise<classification>
const clsDone = new Map();        // "fen|uci" -> classification (resolved)
let clsBusy = 0;                  // classification searches running (live analysis waits for them)
let book = null;
fetchJSON('data/openings.json').then(o => { book = buildBook(o); }).catch(() => {});
const clsKey = i => moves[i].fenBefore.split(' ').slice(0, 4).join(' ') + '|' + uciOf(moves[i]);

/** Stockfish on a position for the classifier: depth 16, MultiPV 3 (from the cache when possible). */
async function evalPos(fen) {
  const hit = engine.cached(fen, CLS_DEPTH, 3);
  if (hit) return hit.lines;
  clsBusy++;
  try { return (await engine.analyse(fen, { depth: CLS_DEPTH, multipv: 3, skill: 20 })).lines; } finally { clsBusy--; }
}

/** Classify move i of the line (cached by position + move, so Voltar/Avançar never recompute). */
function classify(i) {
  const key = clsKey(i);
  if (clsCache.has(key)) return clsCache.get(key);
  const m = moves[i];
  const ucis = moves.slice(0, i + 1).map(uciOf);
  const p = (async () => {
    const prev = i > 0 ? await classify(i - 1) : null;
    const g = new Chess(m.fenBefore);
    g.move({ from: m.from, to: m.to, promotion: m.promotion });
    const before = await evalPos(m.fenBefore);
    const after = g.game_over() ? null : await evalPos(g.fen());
    const r = classifyMove(Chess, { fenBefore: m.fenBefore, move: m, linesBefore: before, scoreAfter: after && after[0] && after[0].score, prev, book: isBook(book, ucis) });
    clsDone.set(key, r);
    return r;
  })();
  clsCache.set(key, p);
  p.catch(() => clsCache.delete(key));
  return p;
}
const doneAt = i => (i >= 0 && i < moves.length ? clsDone.get(clsKey(i)) : null);

/** Icon + text under the board + green arrow for the last move on the board. */
let clsArrow = null;
function showClassification(announce = false) {
  const box = $('#cls-text');
  const i = cursor - 1;
  clsArrow = null;
  showBadge(null);
  if (i < 0) { box.className = 'cls-text muted'; box.textContent = 'Faça um lance para ver a classificação.'; drawArrows(); return; }
  const r = doneAt(i);
  if (!r) {
    box.className = 'cls-text muted';
    box.replaceChildren(el('span', { class: 'loader' }), ' Classificando…');
    drawArrows();
    return;
  }
  const c = CLASSES[r.key];
  const san = pt(moves[i].san);
  showBadge(moves[i].to, r.key);
  let text;
  if (r.key === 'book') text = `${san} é um lance de Book (teoria de abertura).`;
  else if (['brilliant', 'great', 'best', 'excellent', 'good'].includes(r.key)) text = `${san} é um lance ${c.label}!`;
  else text = `${san} é um${r.key === 'inaccuracy' ? 'a' : ''} ${c.label}. O melhor era ${pt(r.bestSan)}.`;
  if (!r.isBest && r.key !== 'book') {
    const b = uciToMove(r.best);
    clsArrow = b;
    if (['excellent', 'good'].includes(r.key)) text += ` O melhor era ${pt(r.bestSan)}.`;
  }
  box.className = 'cls-text';
  box.style.setProperty('--cls', c.color);
  box.replaceChildren(el('span', { class: 'cls-ico', style: `background:${c.color}` }, c.sym), ' ', text);
  drawArrows();
  if (announce && coach) {
    const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(r.key);
    const speech = c.say + (bad ? ` O melhor era ${sanToWords(r.bestSan).toLowerCase()}.` : '');
    coach.say(text, r.key === 'blunder' || r.key === 'miss' || r.key === 'mistake' ? 'bad' : r.key === 'inaccuracy' ? 'ok' : 'good', { comment: true, speech });
  }
}

/** The coloured icon on the corner of the destination square (like chess.com). */
function showBadge(sq, key) {
  let b = $('#cls-badge');
  if (!sq) { if (b) b.hidden = true; return; }
  if (!b) { b = el('div', { id: 'cls-badge', class: 'cls-badge' }); $('#board').append(b); }
  const f = 'abcdefgh'.indexOf(sq[0]), r = +sq[1] - 1;
  const col = orientation === 'w' ? f : 7 - f;
  const row = orientation === 'w' ? 7 - r : r;
  b.style.left = `calc(${(col + 1) * 12.5}% - var(--badge) * .62)`;
  b.style.top = `calc(${row * 12.5}% - var(--badge) * .38)`;
  b.style.background = CLASSES[key].color;
  b.textContent = CLASSES[key].sym;
  b.title = CLASSES[key].label;
  b.hidden = false;
}

/** "Resumo da partida": classes per side and accuracy, for the whole line. */
function renderSummary() {
  const res = moves.map((_, i) => doneAt(i));
  const s = summarize(res);
  const pending = res.filter(x => !x).length;
  const acc = c => (s[c].accuracy == null ? '–' : s[c].accuracy.toFixed(1) + '%');
  const rows = ORDER.map(k => el('tr', { class: s.w.counts[k] || s.b.counts[k] ? '' : 'zero' },
    el('td', { class: 'n' }, String(s.w.counts[k])),
    el('td', { class: 'k' }, el('span', { class: 'cls-ico', style: `background:${CLASSES[k].color}` }, CLASSES[k].sym), ' ', CLASSES[k].pt),
    el('td', { class: 'n' }, String(s.b.counts[k]))));
  const words = c => ORDER.filter(k => s[c].counts[k]).map(k => `${s[c].counts[k]} ${s[c].counts[k] > 1 ? CLASSES[k].plural : CLASSES[k].pt}`).join(', ') || '—';
  $('#summary').replaceChildren(
    el('table', { class: 'cls-table' },
      el('thead', {}, el('tr', {}, el('th', { class: 'n' }, 'Brancas'), el('th', {}, ''), el('th', { class: 'n' }, 'Pretas'))),
      el('tbody', {},
        el('tr', { class: 'acc' }, el('td', { class: 'n' }, acc('w')), el('td', { class: 'k' }, 'Precisão'), el('td', { class: 'n' }, acc('b'))),
        ...rows)),
    el('p', { class: 'small muted', style: 'margin:8px 0 0' }, `Brancas: ${words('w')}. Pretas: ${words('b')}.`),
    pending ? el('p', { class: 'small muted', style: 'margin:4px 0 0' }, el('span', { class: 'loader' }), ` Classificando ${pending} lance${pending > 1 ? 's' : ''}…`) : null);
}

/** Classify every move of the line that isn't done yet (in order), then refresh the views. */
let clsRun = 0;
async function classifyAll(announceIdx = -1) {
  const run = ++clsRun;
  for (let i = 0; i < moves.length; i++) {
    if (doneAt(i)) continue;
    const key = clsKey(i);
    await classify(i).catch(() => null);
    if (run !== clsRun) return;
    if (clsDone.has(key)) {
      renderMoves();
      renderSummary();
      if (i === cursor - 1) showClassification(i === announceIdx);
    }
  }
  renderSummary();
}

/* ---------------- board and moves ---------------- */
function fenAt(n) {
  const g = new Chess();
  for (let i = 0; i < n; i++) g.move(moves[i].san);
  return g.fen();
}
function rebuild() {
  game = new Chess();
  for (let i = 0; i < cursor; i++) game.move(moves[i].san);
}

async function refresh(animated = true, announce = false) {
  arrowMove = null;
  if (!clsBusy) engine.stop();          // end the live search now; a classification already running finishes first
  const sync = board.sync(game, animated);
  board.enableInput(game, game.turn(), onMove);       // you move both sides
  renderMoves();
  updateButtons();
  showClassification();
  renderSummary();
  lines = []; depthNow = 0; linesFen = game.fen();
  renderNow();                          // status, eval bar and list for the new position right away
  const t = ++refreshToken;
  // classify first (depth 16, MultiPV 3), then start the live analysis of the new position
  await classifyAll(announce ? cursor - 1 : -1);
  await sync;
  if (t !== refreshToken) return;
  showClassification();
  analyse();
}
let refreshToken = 0;

/** You played a move on the board (or clicked one in the list). */
function onMove(move) {
  const fenBefore = linesFen;
  const uci = moveToUci(move);
  move.fenBefore = fenAt(cursor);
  showYourMove(move, fenBefore);
  moves = moves.slice(0, cursor);
  moves.push(move);
  cursor = moves.length;
  refresh(false, true);
  return true;
}

function playUci(uci) {
  const fb = game.fen();
  const move = game.move(uciToMove(uci));
  if (!move) return;
  move.fenBefore = fb;
  const fenBefore = linesFen;
  showYourMove(move, fenBefore);
  moves = moves.slice(0, cursor);
  moves.push(move);
  cursor = moves.length;
  refresh(true, true);
}

/** Where did your move rank in the previous position's top 5? */
function showYourMove(move, fenBefore) {
  const box = $('#your-move');
  box.classList.remove('hidden', 'good', 'ok', 'bad');
  const uci = moveToUci(move);
  const ranked = fenBefore && lines.length ? lines : null;
  if (!ranked) {
    box.className = 'your-move';
    box.textContent = `Seu lance: ${pt(move.san)} (o Stockfish ainda não tinha analisado a posição).`;
    return;
  }
  const rank = ranked.findIndex(l => l.move === uci);
  const best = pt(sanOf(fenBefore, ranked[0].move));
  const turn = fenBefore.split(' ')[1];
  if (rank === 0) {
    box.classList.add('good');
    box.textContent = `Seu lance: ${pt(move.san)} é o 1º melhor (${fmtEval(ranked[0].score, turn)}).`;
  } else if (rank > 0) {
    box.classList.add('ok');
    box.textContent = `Seu lance: ${pt(move.san)} é o ${ordinal(rank + 1)} melhor (${fmtEval(ranked[rank].score, turn)}) — o melhor era ${best} (${fmtEval(ranked[0].score, turn)}).`;
  } else {
    box.classList.add('bad');
    box.textContent = `Seu lance: ${pt(move.san)} — fora do top 5. O melhor era ${best} (${fmtEval(ranked[0].score, turn)}).`;
  }
}

/* ---------------- live analysis ---------------- */
function analyse() {
  const fen = game.fen();
  lines = []; depthNow = 0; linesFen = fen;
  renderNow();
  if (game.game_over()) { engine.stop(); return; }
  engine.live(fen, { depth: DEPTH, multipv: MULTIPV, skill: 20 }, (ls, d) => {
    if (fen !== game.fen()) return;
    lines = ls; depthNow = d;
    if (!renderTimer) renderTimer = setTimeout(renderNow, 120);     // update the list live, ~8 times a second
  }).then((res) => {
    if (!res || fen !== game.fen()) return;
    if (res.lines.length) { lines = res.lines; depthNow = Math.max(depthNow, ...res.lines.map(l => l.depth)); }
    renderNow(true);
  });
}

function renderNow(final = false) {
  clearTimeout(renderTimer); renderTimer = null;
  const turn = game.turn();
  const fen = game.fen();
  // status
  let status, kind = 'turn-' + turn;
  if (game.in_checkmate()) { status = `Xeque-mate: ${turn === 'w' ? 'as pretas' : 'as brancas'} ganham.`; kind = 'info'; }
  else if (game.in_draw() || game.in_stalemate()) { status = game.in_stalemate() ? 'Afogamento: empate.' : 'Empate.'; kind = 'info'; }
  else status = `${turn === 'w' ? 'Brancas' : 'Pretas'} jogam${game.in_check() ? ' (em xeque)' : ''}.`;
  $('#status').className = 'status ' + kind;
  $('#status-text').textContent = status;
  $('#depth').textContent = game.game_over() ? '' : depthNow ? `profundidade ${depthNow}${final || depthNow >= DEPTH ? '' : '…'}` : 'a pensar…';
  // top 5
  const list = $('#best-list');
  if (game.game_over()) list.replaceChildren(el('li', { class: 'muted' }, 'Fim de jogo.'));
  else if (!lines.length) list.replaceChildren(el('li', { class: 'muted' }, el('span', { class: 'loader' }), ' O Stockfish está a pensar…'));
  else {
    list.replaceChildren(...lines.slice(0, MULTIPV).map((l, i) => {
      const g = new Chess(fen);
      const pv = [];
      for (const u of l.pv.slice(0, 5)) { const m = g.move(uciToMove(u)); if (!m) break; pv.push(pt(m.san)); }
      return el('li', { class: 'best-item', 'data-uci': l.move, title: 'Jogar este lance', onclick: () => playUci(l.move) },
        el('span', { class: 'rank' }, ordinal(i + 1)),
        el('span', { class: 'san' }, pv[0] || l.move),
        el('span', { class: 'eval ' + (fmtEval(l.score, turn).startsWith('-') ? 'neg' : 'pos') }, fmtEval(l.score, turn)),
        el('span', { class: 'pv' }, pv.slice(1).join(' ')));
    }));
  }
  // eval bar
  let pct = 50, label = '0.0';
  if (game.in_checkmate()) { pct = turn === 'w' ? 0 : 100; label = '#'; }
  else if (game.game_over()) { pct = 50; label = '½'; }
  else if (lines.length) { pct = whitePct(lines[0].score, turn); label = fmtEval(lines[0].score, turn).replace(/^[+-]/, ''); }
  $('#evalbar-fill').style.height = pct + '%';
  const lab = $('#evalbar-label');
  lab.textContent = label;
  lab.classList.toggle('white-side', pct >= 50);
  // arrow for the best move
  const top = !game.game_over() && lines.length ? lines[0].move : null;
  if (top !== arrowMove) { arrowMove = top; drawArrows(); }
}

/** Blue: Stockfish's best move now. Green: the better move for the last move played. */
function drawArrows() {
  board.clearArrows();
  if (arrowMove) { const m = uciToMove(arrowMove); board.arrow(ARROW.live, m.from, m.to); }
  if (clsArrow) board.arrow(ARROW.good, clsArrow.from, clsArrow.to);
}

/* ---------------- move list and buttons ---------------- */
function renderMoves() {
  const box = $('#moves');
  box.replaceChildren();
  moves.forEach((m, i) => {
    if (i % 2 === 0) box.append(el('div', { class: 'num' }, `${i / 2 + 1}.`));
    const r = doneAt(i);
    const c = r && CLASSES[r.key];
    box.append(el('div', { class: 'mv clickable' + (i === cursor - 1 ? ' cur' : '') + (i >= cursor ? ' future' : ''), onclick: () => goTo(i + 1), title: c ? c.label : '' },
      c ? el('span', { class: 'cls-ico', style: `background:${c.color}` }, c.sym) : null, pt(m.san)));
  });
  // scroll only the list box: scrollIntoView would scroll the whole page on a phone
  const cur = box.querySelector('.cur');
  if (cur) box.scrollTop = Math.max(0, cur.offsetTop - box.offsetTop - box.clientHeight / 2);
}
function updateButtons() {
  $('#btn-back').disabled = cursor === 0;
  $('#btn-fwd').disabled = cursor >= moves.length;
}
function goTo(n) {
  cursor = Math.max(0, Math.min(moves.length, n));
  rebuild();
  $('#your-move').classList.add('hidden');
  refresh(true);
}

$('#btn-back').addEventListener('click', () => goTo(cursor - 1));
$('#btn-fwd').addEventListener('click', () => goTo(cursor + 1));
$('#btn-reset').addEventListener('click', () => { moves = []; cursor = 0; clsRun++; rebuild(); $('#your-move').classList.add('hidden'); refresh(true); });
$('#btn-flip').addEventListener('click', async () => {
  orientation = orientation === 'w' ? 'b' : 'w';
  await board.setOrientation(orientation);
  $('#evalbar').classList.toggle('flipped', orientation === 'b');
  arrowMove = null;
  renderNow();
  showClassification();
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(cursor - 1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); goTo(cursor + 1); }
});

// for tests: play a list of SAN moves
window.__analysis = { play: (sans) => { for (const s of sans) { const fb = game.fen(); const m = game.move(s); if (!m) break; m.fenBefore = fb; moves = moves.slice(0, cursor); moves.push(m); cursor = moves.length; } refresh(false); }, results: () => moves.map((_, i) => doneAt(i)) };

const coach = initVoiceCoach({
  page: 'analysis', mode: 'analysis', autoComment: false, getEngine: () => engine, userColor: null, anchor: $('#your-move'),
  commands: {
    undo: () => { if (!cursor) return false; goTo(cursor - 1); return 'Voltei um lance.'; },
    newGame: () => { $('#btn-reset').click(); return 'Tabuleiro reiniciado.'; },
    flip: () => { $('#btn-flip').click(); },
  },
});

refresh(false);
