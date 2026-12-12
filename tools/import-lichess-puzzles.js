// Imports puzzles from the Lichess puzzle database (CC0) into data/puzzles.json.
//
//   curl -O https://database.lichess.org/lichess_db_puzzle.csv.zst
//   zstd -d lichess_db_puzzle.csv.zst
//   node tools/import-lichess-puzzles.js lichess_db_puzzle.csv [--per-theme 30] [--seed 1]
//
// Picks puzzles rated 1100-2200 with Popularity >= 80 and NbPlays >= 1000, the same
// number for each theme below, spread evenly over ten rating bands. Your own
// puzzles stay; puzzles from an earlier import are replaced, so it is safe to re-run.
//
// Lichess CSV columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,
// Themes,GameUrl,OpeningTags[,DailyDate]. The FEN is the position BEFORE the
// opponent's move: the first UCI move in Moves is the opponent's, the rest is the
// solution. We play the first move and start the puzzle from the position after it.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { Chess } = require('../vendor/chess.js/chess.js');

const args = process.argv.slice(2);
const csvPath = args.find(a => !a.startsWith('--'));
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? +args[i + 1] : def; };
if (!csvPath) { console.error('usage: node tools/import-lichess-puzzles.js <lichess_db_puzzle.csv> [--per-theme 30] [--seed 1]'); process.exit(1); }
const PER_THEME = opt('per-theme', 30);
const SEED = opt('seed', 1);

const MIN_RATING = 1100, MAX_RATING = 2200, BANDS = 10;
// Lichess theme -> theme used on the site
const THEMES = {
  mateIn2: 'mateIn2', mateIn3: 'mateIn3', fork: 'fork', pin: 'pin', skewer: 'skewer',
  discoveredAttack: 'discovered', sacrifice: 'sacrifice', deflection: 'deflection',
  attraction: 'attraction', quietMove: 'quiet',
};
const TITLES = {
  mateIn2: ['Mate in two', 'Forced mate in 2', 'Two-move finish', 'Checkmate in two moves'],
  mateIn3: ['Mate in three', 'Forced mate in 3', 'Three-move hunt', 'Checkmate in three moves'],
  fork: ['Double attack', 'Find the fork', 'Two targets at once', 'Fork and win'],
  pin: ['Use the pin', 'Pinned and helpless', 'Exploit the pin', 'Pin to win'],
  skewer: ['Find the skewer', 'X-ray attack', 'Skewer along the line', 'Attack through the king'],
  discovered: ['Discovered attack', 'Unleash the hidden piece', 'Move one, attack with two', 'Open the line'],
  sacrifice: ['Sacrifice to win', 'Give material, get more', 'Bold sacrifice', 'The winning sacrifice'],
  deflection: ['Deflect the defender', 'Lure the guard away', 'Remove the defender', 'Pull the defender off'],
  attraction: ['Lure it into the net', 'Drag it onto the square', 'Attraction', 'Bring the target closer'],
  quiet: ['The quiet move', 'No check, no capture', 'Calm but deadly', 'Quiet killer'],
};

// small deterministic RNG so the same CSV and seed give the same selection
function hash(str) {
  let h = 2166136261 ^ SEED;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Convert one CSV row to a site puzzle, or return null (with a reason) if it doesn't check out. */
function convert(row, theme) {
  const g = new Chess();
  if (!g.load(row.fen)) return [null, 'bad FEN'];
  const ucis = row.moves.split(' ');
  const toMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  if (!g.move(toMove(ucis[0]))) return [null, 'opponent move illegal'];
  const fen = g.fen();
  const solution = ucis.slice(1);
  if (solution.length % 2 === 0) return [null, 'solution does not end with the player'];
  const san = [];
  for (const u of solution) {
    const m = g.move(toMove(u));
    if (!m) return [null, 'solution move illegal'];
    san.push(m.san);
  }
  if (theme.startsWith('mate') && !g.in_checkmate()) return [null, 'mate puzzle does not end in mate'];
  const titles = TITLES[theme];
  return [{
    id: 'lichess-' + row.id,
    fen, moves: solution, san, theme, rating: row.rating,
    title: titles[hash(row.id) % titles.length],
    source: { name: 'Lichess', id: row.id, url: `https://lichess.org/training/${row.id}` },
  }];
}

(async () => {
  // 1. read the CSV, keep candidates per theme and rating band
  const cells = {};
  for (const t of Object.keys(THEMES)) cells[t] = Array.from({ length: BANDS }, () => []);
  const rl = readline.createInterface({ input: fs.createReadStream(csvPath), crlfDelay: Infinity });
  let header = null, total = 0, eligible = 0;
  for await (const line of rl) {
    if (!header) { header = line.split(','); continue; }
    total++;
    const c = line.split(',');
    const row = { id: c[0], fen: c[1], moves: c[2], rating: +c[3], popularity: +c[5], plays: +c[6], themes: c[7].split(' ') };
    if (row.rating < MIN_RATING || row.rating > MAX_RATING || row.popularity < 80 || row.plays < 1000) continue;
    const hit = row.themes.filter(t => THEMES[t]);
    if (!hit.length) continue;
    eligible++;
    const band = Math.min(BANDS - 1, Math.floor(((row.rating - MIN_RATING) / (MAX_RATING - MIN_RATING + 1)) * BANDS));
    for (const t of hit) cells[t][band].push(row);
  }
  console.error(`read ${total} puzzles, ${eligible} eligible`);

  // 2. pick PER_THEME per theme, round-robin over the rating bands
  const used = new Set();
  const picked = [];
  const rejected = {};
  for (const lt of Object.keys(THEMES)) {
    const theme = THEMES[lt];
    const queues = cells[lt].map(rows => rows.sort((a, b) => hash(a.id) - hash(b.id)));
    let count = 0;
    while (count < PER_THEME && queues.some(q => q.length)) {
      for (const q of queues) {
        if (count >= PER_THEME) break;
        while (q.length) {
          const row = q.shift();
          if (used.has(row.id)) continue;
          const [p, why] = convert(row, theme);
          if (!p) { rejected[why] = (rejected[why] || 0) + 1; continue; }
          used.add(row.id); picked.push(p); count++;
          break;
        }
      }
    }
    const bands = cells[lt].map(r => r.length);
    console.error(`${theme.padEnd(11)} ${count} picked (candidates per band: ${bands.join(' ')})`);
  }
  if (Object.keys(rejected).length) console.error('skipped:', JSON.stringify(rejected));

  // 3. merge with the site's own puzzles and write
  const out = path.join(__dirname, '../data/puzzles.json');
  const own = JSON.parse(fs.readFileSync(out, 'utf8')).filter(p => !p.source || p.source.name !== 'Lichess');
  const all = [...own, ...picked].sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
  fs.writeFileSync(out, JSON.stringify(all, null, 1));
  const lens = picked.map(p => p.moves.length);
  console.error(`wrote data/puzzles.json: ${own.length} own + ${picked.length} from Lichess = ${all.length}; ` +
    `solution length ${Math.min(...lens)}-${Math.max(...lens)} plies, ${lens.filter(n => n > 5).length} longer than 3 moves`);
})();
