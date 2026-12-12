import * as store from './storage.js';
import { $, $$, el, sparkline, fetchJSON } from './ui.js';
import { BOT_ELOS } from './levels.js';

const THEME_LABEL = {
  mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', fork: 'Fork', pin: 'Pin',
  skewer: 'Skewer', hanging: 'Hanging piece', discovered: 'Discovered attack',
  sacrifice: 'Sacrifice', deflection: 'Deflection', attraction: 'Attraction', quiet: 'Quiet move',
};

const stat = (v, l) => el('div', { class: 'stat' }, el('div', { class: 'v' }, String(v)), el('div', { class: 'l' }, l));
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
const bar = (a, b) => el('div', { class: 'bar' }, el('span', { style: `width:${b ? (100 * a) / b : 0}%` }));
const row = (cells, head = false) => el('tr', {}, ...cells.map(c => el(head ? 'th' : 'td', {}, c)));

function render() {
  const p = store.load('puzzles', store.PUZZLE_DEFAULTS);
  const o = store.load('openings', store.OPENING_DEFAULTS);
  const b = store.load('bot', store.BOT_DEFAULTS);

  /* puzzles */
  $('#puzzle-stats').replaceChildren(
    stat(Math.round(p.rating), 'Puzzle rating'),
    stat(Math.max(...p.history), 'Peak rating'),
    stat(p.streak, 'Current streak'),
    stat(p.bestStreak, 'Best streak'),
    stat(pct(p.solved, p.attempts), 'Accuracy'),
    stat(`${p.solved}/${p.attempts}`, 'Solved / attempted'),
  );
  $('#rating-chart').replaceChildren(p.history.length > 1
    ? sparkline(p.history)
    : el('p', { class: 'muted small' }, 'Solve a few puzzles to see your rating graph.'));
  $('#theme-table').replaceChildren(
    row(['Theme', 'Solved', 'Accuracy', ''], true),
    ...Object.keys(THEME_LABEL).map((t) => {
      const r = p.themes[t] || { attempts: 0, solved: 0 };
      return row([THEME_LABEL[t], `${r.solved}/${r.attempts}`, pct(r.solved, r.attempts), bar(r.solved, r.attempts)]);
    }),
  );

  /* best move */
  const bm = store.load('bestmove', store.BESTMOVE_DEFAULTS);
  const gq = Object.assign({}, store.BESTMOVE_DEFAULTS.guess, bm.guess);
  const good = (bm.grades.Best || 0) + (bm.grades.Good || 0);
  $('#bm-stats').replaceChildren(
    stat(Math.round(bm.rating), 'Best Move rating'),
    stat(Math.max(...bm.history), 'Peak rating'),
    stat(pct(good, bm.attempts), 'Accuracy (Best or Good)'),
    stat(bm.attempts, 'Positions rated'),
    stat(pct(gq.points, gq.maxPoints), 'Guess the Move score'),
    stat(`${gq.master}/${gq.moves}`, 'Master moves guessed'),
  );
  $('#bm-chart').replaceChildren(bm.history.length > 1
    ? sparkline(bm.history)
    : el('p', { class: 'muted small' }, 'Rate a few positions to see your graph.'));
  const KINDS = { check: 'Checks', capture: 'Captures', quiet: 'Quiet moves' };
  let worst = null;
  $('#bm-kind-table').replaceChildren(
    row(['Kind of best move', 'Seen', 'Missed', 'Miss rate', ''], true),
    ...Object.keys(KINDS).map((k) => {
      const r = bm.kinds[k] || { seen: 0, missed: 0 };
      if (r.seen >= 3 && (!worst || r.missed / r.seen > worst.rate)) worst = { k, rate: r.missed / r.seen };
      const b = el('div', { class: 'bar' }, el('span', { style: `width:${r.seen ? (100 * r.missed) / r.seen : 0}%;background:var(--danger)` }));
      return row([KINDS[k], String(r.seen), String(r.missed), pct(r.missed, r.seen), b]);
    }),
  );
  $('#bm-miss-note').textContent = worst
    ? `You miss ${KINDS[worst.k].toLowerCase()} most often (${Math.round(worst.rate * 100)}%). Counts both modes: a miss is anything worse than Good, or a guess that wasn't the master's or engine's top move.`
    : 'Play a few positions or guesses to see which kinds of moves you overlook.';
  const GR = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Blunder'];
  $('#bm-grade-table').replaceChildren(
    row(['Grade', 'Count', 'Share', ''], true),
    ...GR.map(g => row([g, String(bm.grades[g] || 0), pct(bm.grades[g] || 0, bm.attempts), bar(bm.grades[g] || 0, bm.attempts)])),
  );

  /* opening simulator */
  const sim = store.load('sim', store.SIM_DEFAULTS);
  fetchJSON('data/simulator.json').then((d) => {
    const tiles = [];
    for (const [id, op] of Object.entries(d.openings)) {
      const o = sim.openings[id] || { moves: 0, correct: 0 };
      const g = sim.games[id] || { w: 0, l: 0, d: 0 };
      tiles.push(stat(pct(o.correct, o.moves), `${op.name} accuracy`));
      tiles.push(stat(`${g.w}-${g.l}-${g.d}`, `${op.name}: W-L-D after the opening`));
    }
    $('#sim-stats').replaceChildren(...tiles);
    const rows = [row(['Opponent reply', 'Tries', 'Accuracy', 'Box', ''], true)];
    for (const [id, op] of Object.entries(d.openings)) {
      rows.push(el('tr', {}, el('td', { colspan: 5, style: 'color:var(--muted);font-weight:700;padding-top:14px' }, op.name)));
      const ls = d.lines.filter(l => l.opening === id).map(l => ({ l, s: sim.lines[l.id] }))
        .sort((a, b) => (a.s ? a.s.correct / a.s.moves : 2) - (b.s ? b.s.correct / b.s.moves : 2));
      for (const { l, s } of ls) {
        rows.push(row([l.name, String(s ? s.attempts : 0), s ? pct(s.correct, s.moves) : '–', s ? `${s.box}/5` : '–', s ? bar(s.correct, s.moves) : '']));
      }
    }
    $('#sim-table').replaceChildren(...rows);
  }).catch(() => $('#sim-table').replaceChildren(row(['Could not load the simulator data.'])));

  /* bot */
  const byElo = b.elo || {};
  const all = [...Object.values(byElo), ...Object.values(b.levels)];
  const tot = all.reduce((a, r) => ({ w: a.w + r.w, l: a.l + r.l, d: a.d + r.d }), { w: 0, l: 0, d: 0 });
  const games = tot.w + tot.l + tot.d;
  const beaten = Object.entries(byElo).filter(([, r]) => r.w > 0).map(([k]) => +k);
  const saved = store.load('games', store.GAMES_DEFAULTS).games;
  const reviewed = saved.filter(g => g.review && g.review.accuracy != null);
  const avgAcc = reviewed.length ? Math.round(reviewed.reduce((s2, g) => s2 + g.review.accuracy, 0) / reviewed.length) : null;
  const last10 = reviewed.slice(-10);
  const recent = last10.length ? Math.round(last10.reduce((s2, g) => s2 + g.review.accuracy, 0) / last10.length) : null;
  $('#bot-stats').replaceChildren(
    stat(games, 'Games played'),
    stat(`${tot.w}-${tot.l}-${tot.d}`, 'Wins - losses - draws'),
    stat(pct(tot.w, games), 'Win rate'),
    stat(beaten.length ? Math.max(...beaten) : '–', 'Highest rating beaten'),
    stat(avgAcc == null ? '–' : avgAcc + '%', 'Average accuracy'),
    stat(recent == null ? '–' : recent + '%', 'Accuracy, last 10 games'),
  );
  // accuracy trend over time
  const trend = $('#acc-chart');
  if (reviewed.length > 1) {
    trend.replaceChildren(sparkline(reviewed.map(g => g.review.accuracy)),
      el('p', { class: 'small muted', style: 'margin:6px 0 0' }, `${reviewed.length} reviewed games, oldest on the left. Latest: ${reviewed[reviewed.length - 1].review.accuracy}%.`));
  } else {
    trend.replaceChildren(el('p', { class: 'muted small' }, 'Finish two or more games against the bot to see your accuracy trend.'));
  }
  const blunders = reviewed.reduce((s2, g) => s2 + g.review.counts.Blunder, 0);
  const mistakes = reviewed.reduce((s2, g) => s2 + g.review.counts.Mistake, 0);
  $('#acc-note').textContent = reviewed.length ? `Per game: ${(blunders / reviewed.length).toFixed(1)} blunders and ${(mistakes / reviewed.length).toFixed(1)} mistakes on average.` : '';
  const rows = [row(['Bot rating', 'W', 'L', 'D', 'Win %', ''], true),
    ...BOT_ELOS.map((e) => {
      const r = byElo[e] || { w: 0, l: 0, d: 0 };
      const g = r.w + r.l + r.d;
      return row([String(e), String(r.w), String(r.l), String(r.d), pct(r.w, g), bar(r.w, g)]);
    })];
  const old = Object.values(b.levels).reduce((a, r) => ({ w: a.w + r.w, l: a.l + r.l, d: a.d + r.d }), { w: 0, l: 0, d: 0 });
  const og = old.w + old.l + old.d;
  if (og) rows.push(row(['Earlier games (levels 1-10)', String(old.w), String(old.l), String(old.d), pct(old.w, og), bar(old.w, og)]));
  $('#bot-table').replaceChildren(...rows);

  /* openings */
  fetchJSON('data/openings.json').then((ops) => {
    const rows = [row(['Line', 'Studied', 'Quizzes', 'Best', 'Mastered'], true)];
    for (const op of ops) {
      rows.push(el('tr', {}, el('td', { colspan: 5, style: 'color:var(--muted);font-weight:700;padding-top:14px' },
        `${op.name} (${op.side === 'w' ? 'White' : 'Black'})`)));
      op.lines.forEach((l, i) => {
        const r = o.lines[`${op.id}/${i}`] || {};
        rows.push(row([
          el('a', { href: `openings.html#${op.id}/${i}` }, l.name),
          r.studied ? '✓' : '–',
          String(r.quizzes || 0),
          r.quizzes ? r.best + '%' : '–',
          r.perfect ? '✓' : '–',
        ]));
      });
    }
    $('#opening-table').replaceChildren(...rows);
  }).catch(() => $('#opening-table').replaceChildren(row(['Could not load openings.'])));
}

$$('[data-reset]').forEach(btn => btn.addEventListener('click', () => {
  const what = btn.dataset.reset;
  const label = { bot: 'bot game (and saved game history)', puzzles: 'puzzle', openings: 'opening', bestmove: 'Best Move', sim: 'Opening Simulator' }[what];
  if (!confirm(`Reset all ${label} statistics? This cannot be undone.`)) return;
  store.clear(what);
  if (what === 'bot') store.clear('games');
  render();
}));

render();
