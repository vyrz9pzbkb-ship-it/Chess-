// Análise: free board (both sides) with live Stockfish: top 5 moves, eval bar,
// arrow for the best move, and where your move ranked in the previous position.
import { Board, ARROW, uciToMove, moveToUci } from './board.js';
import { Engine } from './engine.js';
import { $, $$, el } from './ui.js';
import { initVoiceCoach } from './voice-coach.js';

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

/* ---------------- board and moves ---------------- */
function rebuild() {
  game = new Chess();
  for (let i = 0; i < cursor; i++) game.move(moves[i].san);
}

async function refresh(animated = true) {
  arrowMove = null;
  await board.sync(game, animated);
  board.enableInput(game, game.turn(), onMove);       // you move both sides
  renderMoves();
  updateButtons();
  analyse();
}

/** You played a move on the board (or clicked one in the list). */
function onMove(move) {
  const fenBefore = linesFen;
  const uci = moveToUci(move);
  showYourMove(move, fenBefore);
  moves = moves.slice(0, cursor);
  moves.push(move);
  cursor = moves.length;
  refresh(false);
  return true;
}

function playUci(uci) {
  const move = game.move(uciToMove(uci));
  if (!move) return;
  const fenBefore = linesFen;
  showYourMove(move, fenBefore);
  moves = moves.slice(0, cursor);
  moves.push(move);
  cursor = moves.length;
  refresh(true);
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
  if (top !== arrowMove) {
    board.clearArrows();
    if (top) { const m = uciToMove(top); board.arrow(ARROW.good, m.from, m.to); }
    arrowMove = top;
  }
}

/* ---------------- move list and buttons ---------------- */
function renderMoves() {
  const box = $('#moves');
  box.replaceChildren();
  moves.forEach((m, i) => {
    if (i % 2 === 0) box.append(el('div', { class: 'num' }, `${i / 2 + 1}.`));
    box.append(el('div', { class: 'mv clickable' + (i === cursor - 1 ? ' cur' : '') + (i >= cursor ? ' future' : ''), onclick: () => goTo(i + 1) }, pt(m.san)));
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
$('#btn-reset').addEventListener('click', () => { moves = []; cursor = 0; rebuild(); $('#your-move').classList.add('hidden'); refresh(true); });
$('#btn-flip').addEventListener('click', async () => {
  orientation = orientation === 'w' ? 'b' : 'w';
  await board.setOrientation(orientation);
  $('#evalbar').classList.toggle('flipped', orientation === 'b');
  arrowMove = null;
  renderNow();
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(cursor - 1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); goTo(cursor + 1); }
});

initVoiceCoach({
  page: 'analysis', mode: 'analysis', getEngine: () => engine, userColor: null, anchor: $('#your-move'),
  commands: {
    undo: () => { if (!cursor) return false; goTo(cursor - 1); return 'Voltei um lance.'; },
    newGame: () => { $('#btn-reset').click(); return 'Tabuleiro reiniciado.'; },
    flip: () => { $('#btn-flip').click(); },
  },
});

refresh(false);
