// Stockfish (WASM, single-threaded) in a Web Worker, with a promise-based queue.
const WORKER_URL = new URL('../vendor/stockfish/stockfish.js', import.meta.url);

export class Engine {
  constructor() {
    this.worker = new Worker(WORKER_URL);
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.pending = 0;          // normal jobs queued or running
    this.lowQ = [];            // low-priority jobs (voice coach) waiting for an idle engine
    this.lowBusy = false;
    this.cache = new Map();    // fen -> {lines, depth, multipv} from full-strength searches
    this.cacheWatchers = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const fn of [...this.listeners]) fn(line);
    };
    this.worker.onerror = (e) => { console.error('Stockfish worker error', e); };
    this.ready = this._init();
  }

  send(cmd) { this.worker.postMessage(cmd); }

  _waitFor(pred) {
    return new Promise((resolve) => {
      const fn = (line) => { if (pred(line)) { this.listeners.delete(fn); resolve(line); } };
      this.listeners.add(fn);
    });
  }

  async _init() {
    this.send('uci');
    await this._waitFor(l => l === 'uciok');
    this.send('setoption name Hash value 16');
    await this.isReady();
  }

  async isReady() { this.send('isready'); await this._waitFor(l => l === 'readyok'); }

  /**
   * Analyse a position. Jobs are serialised so callers never interleave.
   * opts: {depth, movetime, multipv, skill, elo, onInfo(lines, depth), cancelled()}
   * resolves {bestmove, lines:[{move, score:{cp}|{mate}, pv:[], depth}]}
   * Scores are from the side to move's point of view.
   */
  analyse(fen, opts = {}) {
    if (opts.low) return this._lowJob(fen, opts);
    this.pending++;
    if (this.lowRunning) { this.lowInterrupted = true; this.stop(); }   // the bot never waits for the coach
    const job = this.queue.then(() => this._analyse(fen, opts));
    this.queue = job.catch(() => {});
    job.catch(() => {}).then(() => { this.pending--; this._kickLow(); });
    return job;
  }

  /**
   * Low-priority analysis at full strength (voice coach). Runs only while no normal job is
   * waiting, is interrupted (and retried later) when one arrives, and is answered from the
   * cache as soon as any search of the same position reaches `depth` with enough lines.
   * resolves {lines, depth} (side-to-move POV) or null if dropped.
   */
  _lowJob(fen, { depth = 12, multipv = 1 } = {}) {
    const key = fenKey(fen);
    const hit = this._cached(key, depth, multipv);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve) => {
      const job = { fen, depth, multipv, resolve, done: false };
      const finish = (r) => { if (job.done) return; job.done = true; this.cacheWatchers.delete(watch); resolve(r); };
      job.finish = finish;
      const watch = (k) => { if (k === key) { const h = this._cached(key, depth, multipv); if (h) finish(h); } };
      this.cacheWatchers.add(watch);
      this.lowQ.push(job);
      this._kickLow();
    });
  }

  _cached(key, depth, multipv) {
    const c = this.cache.get(key);
    if (c && c.depth >= depth && c.lines.length >= Math.min(multipv, c.legal || multipv)) return { lines: c.lines.slice(0, multipv), depth: c.depth };
    return null;
  }

  _store(fen, lines, depth, multipv) {
    if (!lines.length) return;
    const key = fenKey(fen);
    const old = this.cache.get(key);
    // only keep complete iterations: every reported line at this depth
    const full = lines.filter(l => l.depth >= depth);
    if (!full.length) return;
    if (old && (old.depth > depth || (old.depth === depth && old.lines.length >= full.length))) return;
    this.cache.set(key, { lines: full.map(l => ({ ...l })), depth, multipv, legal: full.length < multipv ? full.length : undefined });   // fewer lines than asked = all legal moves
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
    for (const fn of [...this.cacheWatchers]) fn(key);
  }

  /** Lines from the cache if a full-strength search of `fen` reached `depth` with `multipv` lines. */
  cached(fen, depth, multipv = 1) { return this._cached(fenKey(fen), depth, multipv); }

  clearLow() { for (const j of this.lowQ) j.finish(null); this.lowQ = []; }

  _kickLow() {
    if (this.pending || this.lowBusy) return;
    this.lowQ = this.lowQ.filter(j => !j.done);
    const j = this.lowQ.shift();
    if (!j) return;
    this.lowBusy = true;
    const job = this.queue.then(async () => {
      if (this.pending || j.done) return null;
      this.lowRunning = true; this.lowInterrupted = false;
      try { return await this._analyse(j.fen, { depth: j.depth, multipv: j.multipv, skill: 20 }); } finally { this.lowRunning = false; }
    });
    this.queue = job.catch(() => {});
    job.catch(() => null).then((r) => {
      this.lowBusy = false;
      if (!j.done) {
        if (!r || this.lowInterrupted) this.lowQ.unshift(j);     // try again when the engine is free
        else j.finish({ lines: r.lines, depth: j.depth });
      }
      this.lowInterrupted = false;
      this._kickLow();
    });
  }

  /**
   * Live analysis (Analysis page): sends "stop" to the running search, then analyses
   * `fen` and calls onUpdate(lines, depth) as Stockfish reports each new depth. A newer
   * call makes the older ones stop and skip, so only the latest position is searched.
   */
  live(fen, opts, onUpdate) {
    const gen = this.liveGen = (this.liveGen || 0) + 1;
    this.stop();
    const current = () => gen === this.liveGen;
    return this.analyse(fen, { ...opts, cancelled: () => !current(), onInfo: (lines, d) => { if (current()) onUpdate(lines, d); } });
  }

  async _analyse(fen, { depth = 12, movetime = 0, multipv = 1, skill = 20, elo = 0, onInfo: report = null, cancelled = null } = {}) {
    await this.ready;
    if (cancelled && cancelled()) return null;
    this.send('setoption name MultiPV value ' + multipv);
    this.send('setoption name Skill Level value ' + skill);
    // elo: play at a limited rating (Stockfish supports 1320 and up); 0 = full strength
    this.send('setoption name UCI_LimitStrength value ' + (elo ? 'true' : 'false'));
    if (elo) this.send('setoption name UCI_Elo value ' + Math.max(1320, elo));
    await this.isReady();
    this.send('position fen ' + fen);
    const lines = [];
    const cacheable = skill >= 20 && !elo;
    let lastDepth = 0;
    const onInfo = (l) => {
      if (!l.startsWith('info') || l.indexOf(' pv ') < 0) return;
      const m = l.match(/ depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)$/);
      if (!m) return;
      const pv = m[5].trim().split(/\s+/);
      // a new depth starts with multipv 1: the previous depth is complete, cache it
      if (cacheable && +m[2] === 1 && +m[1] > lastDepth && lastDepth) this._store(fen, lines.filter(Boolean), lastDepth, multipv);
      if (+m[2] === 1) lastDepth = Math.max(lastDepth, +m[1]);
      lines[+m[2] - 1] = { depth: +m[1], score: { [m[3]]: +m[4] }, pv, move: pv[0] };
      if (report) report(lines.filter(Boolean).map(x => ({ ...x })), +m[1]);
    };
    if (cancelled && cancelled()) return null;      // a newer position arrived while we got ready
    this.listeners.add(onInfo);
    let go = 'go depth ' + depth;
    if (movetime) go += ' movetime ' + movetime;
    this.send(go);
    const bm = await this._waitFor(l => l.startsWith('bestmove'));
    this.listeners.delete(onInfo);
    const bestmove = bm.split(/\s+/)[1];
    // a search that reached its depth is complete (a stopped one only up to the previous depth)
    if (cacheable && lastDepth >= depth) this._store(fen, lines.filter(Boolean), lastDepth, multipv);
    return { bestmove: bestmove === '(none)' ? null : bestmove, lines: lines.filter(Boolean) };
  }

  stop() { this.send('stop'); }
  newGame() { this.queue = this.queue.then(async () => { this.send('ucinewgame'); await this.isReady(); }); return this.queue; }
}

/** Cache key: the position without the move counters. */
export const fenKey = fen => fen.split(' ').slice(0, 4).join(' ');

/** Convert a score to centipawns (mate -> large value), clamped. */
export function scoreToCp(score, clamp = 1000) {
  if (!score) return 0;
  if (score.mate !== undefined) {
    if (score.mate === 0) return -clamp; // side to move is mated
    return score.mate > 0 ? clamp : -clamp;
  }
  return Math.max(-clamp, Math.min(clamp, score.cp));
}

export function formatScore(score, flip = false) {
  if (!score) return '';
  if (score.mate !== undefined) {
    const m = flip ? -score.mate : score.mate;
    return (m > 0 ? '+M' : '-M') + Math.abs(m);
  }
  const cp = (flip ? -score.cp : score.cp) / 100;
  return (cp > 0 ? '+' : '') + cp.toFixed(1);
}
