// Voice mode + commentator, shared by every page with a board.
//
//   import { initVoiceCoach } from './voice-coach.js';
//   const coach = initVoiceCoach({ page: 'play', mode: 'game', getEngine: () => engine,
//     userColor: () => userColor, anchor: '#game', commands: { undo, newGame, resign, hint } });
//
// - 🎤 in the header (js/ui.js) turns voice mode on/off for the whole site (localStorage).
// - Speech recognition (pt-BR) turns spoken moves into legal moves (js/voice-parse.js) and runs
//   commands ("desfazer", "nova partida", "dica"…) and questions ("por que você jogou isso?").
// - speechSynthesis (pt-BR) announces the opponent's moves and the comments.
// - The commentator judges the user's moves with Stockfish (low priority on the page's own
//   engine, so the bot never waits for it): best / solid / inaccuracy / blunder / missed mate /
//   piece left hanging. Text comments show in the chat panel even with voice mode off.
import { $, el, sleep, SpeechRecognition, voiceOn, setVoice } from './ui.js';
import { Board, ARROW, uciToMove } from './board.js';
import { Engine } from './engine.js';
import {
  parseSpokenMove, resolveAmbiguity, detectCommand, detectQuestion, sanToWords, ptSan, PIECE_NAME,
} from './voice-parse.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const FEM = { q: true, r: true };
const LEVEL_KEY = 'chesstrainer.coachLevel';
const pick = (arr) => { const a = arr.filter(x => x !== pick.last); const s = a[Math.floor(Math.random() * a.length)] || arr[0]; pick.last = s; return s; };
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
const seu = p => (FEM[p] ? 'sua ' : 'seu ') + PIECE_NAME[p];

const PHRASES = {
  best: ['Boa! Esse era o melhor lance.', 'Excelente, o melhor lance da posição!', 'Perfeito, era exatamente isso.', 'Muito bem! Lance de computador.'],
  solid: ['Lance sólido.', 'Bom lance.', 'Tudo certo, lance sólido.', 'Ok, posição segura.'],
  inaccuracy: ['Impreciso. Era melhor {best}.', 'Hum, não foi o mais preciso. Melhor era {best}.', 'Dava pra fazer melhor: {best}.'],
  blunder: ['Cuidado! O melhor era {best}.', 'Opa, esse lance custa caro. O melhor era {best}.', 'Atenção! Era muito melhor {best}.'],
  correct: ['Certo!', 'Isso mesmo!', 'Boa, correto!', 'Exato!'],
  wrong: ['Não é esse, tenta de novo.', 'Hum, não. Tenta outra vez.', 'Esse não. Pensa mais um pouco.'],
  solved: ['Resolvido! Muito bem.', 'Puzzle resolvido!', 'Boa, resolveu!'],
  notUnderstood: ['Não entendi, repete o lance.'],
  askAgain: ['Pode perguntar de outro jeito? Tipo: por que você jogou isso?'],
};

// Opening names (longest matching prefix of the game's SAN moves wins).
const OPENINGS = [
  ['e4', 'Abertura do Peão do Rei'], ['e4 e5', 'Jogo Aberto'],
  ['e4 e5 Nf3 Nc6 Bb5', 'Ruy Lopez (Abertura Espanhola)'], ['e4 e5 Nf3 Nc6 Bb5 a6', 'Ruy Lopez, Defesa Morphy'],
  ['e4 e5 Nf3 Nc6 Bb5 Nf6', 'Ruy Lopez, Defesa Berlim'], ['e4 e5 Nf3 Nc6 Bb5 d6', 'Ruy Lopez, Defesa Steinitz'],
  ['e4 e5 Nf3 Nc6 Bc4', 'Abertura Italiana'], ['e4 e5 Nf3 Nc6 Bc4 Bc5', 'Giuoco Piano (Italiana)'],
  ['e4 e5 Nf3 Nc6 Bc4 Nf6', 'Defesa dos Dois Cavalos'], ['e4 e5 Nf3 Nc6 d4', 'Abertura Escocesa'],
  ['e4 e5 Nf3 Nc6 Nc3 Nf6', 'Abertura dos Quatro Cavalos'], ['e4 e5 Nf3 d6', 'Defesa Philidor'],
  ['e4 e5 Nf3 Nf6', 'Defesa Petrov'], ['e4 e5 Nf3 f6', 'Defesa Damiano'], ['e4 e5 Nf3 d5', 'Gambito Elefante'],
  ['e4 e5 f4', 'Gambito do Rei'], ['e4 e5 Nc3', 'Abertura Vienense'], ['e4 e5 Bc4', 'Abertura do Bispo'],
  ['e4 c5', 'Defesa Siciliana'], ['e4 c5 c3', 'Siciliana Alapin'],
  ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', 'Siciliana Najdorf'], ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6', 'Siciliana Dragão'],
  ['e4 e6', 'Defesa Francesa'], ['e4 c6', 'Defesa Caro-Kann'], ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5', 'Caro-Kann Clássica'],
  ['e4 c6 d4 d5 e5', 'Caro-Kann, Variante do Avanço'], ['e4 d5', 'Defesa Escandinava'], ['e4 Nf6', 'Defesa Alekhine'],
  ['e4 d6', 'Defesa Pirc'], ['e4 g6', 'Defesa Moderna'],
  ['d4', 'Abertura do Peão da Dama'], ['d4 d5 c4', 'Gambito da Dama'], ['d4 d5 c4 e6', 'Gambito da Dama Recusado'],
  ['d4 d5 c4 dxc4', 'Gambito da Dama Aceito'], ['d4 d5 c4 c6', 'Defesa Eslava'], ['d4 Nf6', 'Defesa Índia'],
  ['d4 Nf6 c4 g6 Nc3 Bg7', 'Defesa Índia do Rei'], ['d4 Nf6 c4 g6 Nc3 d5', 'Defesa Grünfeld'],
  ['d4 Nf6 c4 e6 Nc3 Bb4', 'Defesa Nimzo-Índia'], ['d4 Nf6 c4 e6 Nf3 b6', 'Defesa Índia da Dama'],
  ['d4 Nf6 c4 c5', 'Defesa Benoni'], ['d4 f5', 'Defesa Holandesa'],
  ['c4', 'Abertura Inglesa'], ['Nf3', 'Abertura Réti'],
];

export function openingName(sans) {
  const white = sans.filter((_, i) => i % 2 === 0).slice(0, 5);
  if (white[0] === 'd4' && white.includes('Bf4') && !white.includes('c4')) {
    const black = sans.filter((_, i) => i % 2 === 1).slice(0, 4);
    return black.includes('c6') && black.includes('d5') ? 'Sistema Londres contra a estrutura Eslava' : 'Sistema Londres';
  }
  let best = null;
  for (const [seq, name] of OPENINGS) {
    const s = seq.split(' ');
    if (s.length <= sans.length && s.every((m, i) => m === sans[i]) && (!best || s.length > best[0])) best = [s.length, name];
  }
  return best && best[1];
}

/** FEN with the other side to move (for "what is the threat?"). */
function flipTurn(fen) {
  const p = fen.split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w';
  p[3] = '-';
  return p.join(' ');
}

/** Score from the mover's point of view in centipawns (mates as big numbers). */
const toCp = (score) => (!score ? 0 : score.mate !== undefined ? (score.mate > 0 ? 10000 - score.mate * 10 : -10000 - score.mate * 10) : Math.max(-1500, Math.min(1500, score.cp)));

const looksEnglish = (t) => {
  const w = t.toLowerCase().match(/[a-z']+/g) || [];
  const en = w.filter(x => ['the', 'and', 'to', 'of', 'is', 'with', 'your', 'you', 'for', 'this', 'black', 'white', 'move', 'it', 'on'].includes(x)).length;
  const pt = w.filter(x => ['o', 'os', 'as', 'de', 'do', 'da', 'que', 'com', 'para', 'seu', 'sua', 'um', 'uma', 'no', 'na', 'lance'].includes(x)).length;
  return en > pt + 1;
};

export function initVoiceCoach(opts = {}) {
  const coach = new VoiceCoach(opts);
  window.__coach = coach;           // for tests: __coach.hear('cavalo f3')
  return coach;
}

class VoiceCoach {
  constructor({ page = '', mode = 'game', getEngine = null, userColor = null, anchor = null, commands = {}, autoComment = true }) {
    this.autoComment = autoComment;           // false: the page comments the moves itself (Análise)
    this.page = page;
    this.mode = mode;                              // 'game' | 'analysis' | 'trainer'
    this.getEngineFn = getEngine;
    this.userColorFn = typeof userColor === 'function' ? userColor : () => userColor;
    this.commands = commands;
    this.level = localStorage.getItem(LEVEL_KEY) || 'all';
    this.known = null;                             // last position the coach has seen
    this.pendingComment = null;
    this.ambiguity = null;
    this.commentToken = 0;
    this.speaking = 0;
    this.chain = Promise.resolve();
    this.buildPanel(anchor);
    Board.watch((ev, board) => this.onBoard(ev, board));
    window.addEventListener('voicemode', (e) => this.setListening(e.detail));
    if (voiceOn()) this.setListening(true);
    if ('speechSynthesis' in window) speechSynthesis.getVoices();   // start loading voices
  }

  get board() { return Board.current; }

  /* ---------------- panel ---------------- */
  buildPanel(anchor) {
    const levelSel = el('select', { id: 'coach-level', 'aria-label': 'Comentarista' },
      el('option', { value: 'all' }, 'Todos os lances'), el('option', { value: 'serious' }, 'Só erros graves'), el('option', { value: 'off' }, 'Desligado'));
    levelSel.value = this.level;
    levelSel.addEventListener('change', () => { this.level = levelSel.value; localStorage.setItem(LEVEL_KEY, this.level); });
    this.heardEl = el('div', { class: 'coach-heard small', hidden: true });
    this.logEl = el('div', { class: 'coach-log', 'aria-live': 'polite' });
    this.input = el('input', { type: 'text', id: 'coach-input', placeholder: SpeechRecognition ? 'Pergunte ou dite um lance…' : 'Pergunte ou digite um lance…', autocomplete: 'off', enterkeyhint: 'send' });
    const form = el('form', { class: 'coach-ask' }, this.input, el('button', { class: 'btn sm', type: 'submit' }, 'Enviar'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = this.input.value.trim();
      if (!t) return;
      this.input.value = '';
      this.hear(t, 'text');
    });
    this.micBtn = SpeechRecognition ? el('button', { class: 'btn sm coach-mic', type: 'button', title: 'Modo voz' }, '🎤') : null;
    if (this.micBtn) this.micBtn.addEventListener('click', () => setVoice(!voiceOn()));
    this.panel = el('div', { class: 'panel coach', id: 'coach' },
      el('div', { class: 'coach-head' }, el('h3', {}, '💬 Comentarista'), el('span', { class: 'grow' }), this.micBtn, levelSel),
      SpeechRecognition ? null : el('p', { class: 'small muted coach-nosr' }, 'Modo voz funciona no Chrome. Os comentários em texto funcionam aqui também.'),
      this.heardEl, this.logEl, form);
    const side = $('aside.side');
    const a = typeof anchor === 'string' ? $(anchor) : anchor;
    const host = a && (a.closest('aside.side > *') || a);
    if (host && host.parentElement) host.after(this.panel);
    else if (side) side.prepend(this.panel);
    else document.querySelector('main').append(this.panel);
    this.updateMic();
  }

  log(text, who = 'coach', kind = '') {
    const b = el('div', { class: `bubble ${who} ${kind}` }, text);
    this.logEl.append(b);
    while (this.logEl.children.length > 40) this.logEl.firstElementChild.remove();
    this.logEl.scrollTop = this.logEl.scrollHeight;
    return b;
  }

  /** Show + speak (voice mode). `kind`: good | ok | bad | info | move. */
  say(text, kind = '', { speak = true, comment = false, direct = false, speech = null } = {}) {
    if (comment && this.level === 'off') return;
    const out = () => {
      this.log(text, kind === 'move' ? 'opp' : 'coach', kind);
      if (speak) this.speak(speech || text.replace(/\s*\([^)]*\)/g, ''));
    };
    // keep the order: a move announcement may be waiting for the comment on the previous move
    if (direct) out(); else this.chain = this.chain.then(out);
  }
  correct(note) {
    this.say(pick(PHRASES.correct), 'good', { comment: true });
    if (note) this.say(note, 'info', { comment: true });
  }
  wrong() { this.say(pick(PHRASES.wrong), 'bad', { comment: true }); }
  solved() { this.say(pick(PHRASES.solved), 'good', { comment: true }); }
  setMode(m) { this.mode = m; }
  reset() { this.known = null; this.ambiguity = null; this.commentToken++; this.pendingComment = null; }

  /* ---------------- speech output ---------------- */
  speak(text) {
    if (!voiceOn() || !('speechSynthesis' in window) || !text) return;
    const u = new SpeechSynthesisUtterance(text);
    const en = looksEnglish(text);
    u.lang = en ? 'en-US' : 'pt-BR';
    const voices = speechSynthesis.getVoices();
    const v = voices.find(x => x.lang === u.lang) || voices.find(x => x.lang && x.lang.startsWith(en ? 'en' : 'pt'));
    if (v) u.voice = v;
    u.rate = 1.05;
    this.speaking++;
    const done = () => { setTimeout(() => { this.speaking = Math.max(0, this.speaking - 1); }, 350); };
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
  }

  /* ---------------- speech input ---------------- */
  updateMic() {
    const on = voiceOn();
    if (this.micBtn) this.micBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.panel.classList.toggle('listening', on && !!SpeechRecognition);
  }

  setListening(on) {
    this.updateMic();
    if (!SpeechRecognition) return;
    if (!on) {
      this.wantListen = false;
      if (this.rec) try { this.rec.stop(); } catch (e) { /* ignore */ }
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      return;
    }
    this.wantListen = true;
    if (!this.rec) {
      const r = this.rec = new SpeechRecognition();
      r.lang = 'pt-BR';
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 3;
      r.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          const text = res[0].transcript.trim();
          if (this.speaking) continue;                 // our own voice
          if (!res.isFinal) { this.showHeard(text, true); continue; }
          const alts = [...res].map(a => a.transcript.trim()).filter(Boolean);
          this.hear(text, 'voice', alts);
        }
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          this.wantListen = false;
          this.say('Não consegui usar o microfone. Permita o acesso ao microfone no navegador.', 'bad', { speak: false });
          setVoice(false);
        }
      };
      r.onend = () => { this.listening = false; if (this.wantListen) setTimeout(() => this.startRec(), 250); };
    }
    this.startRec();
    if (!this.greeted) { this.greeted = true; this.say('Modo voz ligado. Diga um lance, como "cavalo f3", ou pergunte algo.', 'info'); }
  }

  startRec() {
    if (!this.wantListen || this.listening) return;
    try { this.rec.start(); this.listening = true; } catch (e) { /* already started */ }
  }

  showHeard(text, interim = false) {
    this.heardEl.hidden = false;
    this.heardEl.textContent = 'Ouvi: ' + text + (interim ? '…' : '');
    this.heardEl.classList.toggle('interim', interim);
  }

  /* ---------------- understanding ---------------- */
  /** Handle a phrase (voice or typed). `alts`: other recognition alternatives. */
  async hear(text, source = 'voice', alts = []) {
    if (source === 'voice') this.showHeard(text);
    this.log(text, 'you');
    const board = Board.current;
    const game = board && board.game;
    // answering "Qual cavalo, o de b1 ou o de d2?"
    if (this.ambiguity && game && game.fen() === this.ambiguity.fen) {
      const m = resolveAmbiguity(text, this.ambiguity.candidates);
      if (m) { this.ambiguity = null; return this.playMove(m); }
    }
    this.ambiguity = null;
    const cmd = detectCommand(text);
    if (cmd) return this.runCommand(cmd);
    const q = detectQuestion(text);
    if (q) return this.answer(q);
    if (!game) return this.say(pick(PHRASES.askAgain), 'info');
    const tries = [text, ...alts.filter(a => a !== text)];
    let firstErr = null;
    for (const t of tries) {
      const r = parseSpokenMove(t, game);
      if (r.move || r.ambiguous) {
        if (!board.canMove()) return this.say(game.game_over() ? 'A partida terminou.' : !board.inputColor ? 'Agora não dá para jogar no tabuleiro.' : 'Espera a sua vez.', 'info');
        if (r.ambiguous) {
          this.ambiguity = { fen: game.fen(), candidates: r.candidates };
          return this.say(r.question, 'info');
        }
        return this.playMove(r.move);
      }
      firstErr = firstErr || r;
    }
    if (firstErr && firstErr.reason) return this.say(firstErr.reason, 'bad');
    if (firstErr && firstErr.error === 'no-square') return this.say(pick(PHRASES.askAgain), 'info');
    return this.say(pick(PHRASES.notUnderstood), 'bad');
  }

  playMove(m) {
    const board = Board.current;
    if (!board || !board.playMove({ from: m.from, to: m.to, promotion: m.promotion })) return this.say('Espera a sua vez.', 'info');
    this.log('▶ ' + ptSan(m.san), 'you', 'move');
  }

  runCommand(cmd) {
    const fn = this.commands[cmd];
    if (cmd === 'flip' && !fn) {
      const b = Board.current;
      if (b) b.setOrientation(b.cb.getOrientation() === 'w' ? 'b' : 'w');
      return this.say('Tabuleiro virado.', 'info');
    }
    if (cmd === 'hint' && !fn) return this.answer('best');
    if (!fn) return this.say('Esse comando não funciona nesta página.', 'info');
    const LABEL = { undo: 'Lance desfeito.', newGame: 'Nova partida.', resign: 'Você desistiu.', flip: 'Tabuleiro virado.', nextPuzzle: 'Próximo puzzle.', hint: '' };
    const r = fn();
    if (typeof r === 'string') { if (r) this.say(r, 'info'); }
    else if (r !== false && LABEL[cmd]) this.say(LABEL[cmd], 'info');
    else if (r === false) this.say('Agora não dá.', 'info');
  }

  /* ---------------- engine ---------------- */
  engine() {
    const e = this.getEngineFn && this.getEngineFn();
    if (e) return e;
    if (!this.ownEngine) this.ownEngine = new Engine();
    return this.ownEngine;
  }
  eval(fen, depth = 12, multipv = 1) { return this.engine().analyse(fen, { low: true, depth, multipv }); }

  /* ---------------- board events ---------------- */
  onBoard(ev, board) {
    if (board !== Board.current) return;
    if (ev.type === 'user') {
      const fenAfter = board.game.fen();
      this.known = fenAfter;
      if (this.autoComment && (this.mode === 'game' || this.mode === 'analysis') && this.level !== 'off') this.commentOn(ev.move, ev.fenBefore, fenAfter);
      return;
    }
    // sync: did the opponent just make one move from the last position we saw?
    const game = ev.game;
    const fen = game.fen();
    if (fen === this.known) return;
    const prev = this.known;
    this.known = fen;
    const hist = game.history({ verbose: true });
    const last = hist[hist.length - 1];
    if (!last || this.mode === 'analysis') return this.prefetch(game);
    const undone = game.undo();
    const fenBefore = game.fen();
    game.move(undone);
    if (fenBefore === prev) this.announce(last, fenBefore, fen);
    this.prefetch(game);
  }

  /** While the user thinks, evaluate their position so the comment is instant. */
  prefetch(game) {
    if (this.mode !== 'game' || this.level === 'off' || game.game_over()) return;
    const uc = this.userColorFn();
    if (uc && game.turn() !== uc) return;
    this.eval(game.fen(), 12, 3);
  }

  announce(move, fenBefore, fenAfter) {
    // let the comment on the user's previous move come first
    const pending = this.pendingComment;
    this.chain = this.chain.then(async () => {
      if (pending) await Promise.race([pending, sleep(2500)]);
      this.say(sanToWords(move.san), 'move', { direct: true });
    });
    if (this.mode === 'game' && this.level === 'all' && !move.san.includes('#') && Math.random() < 0.5) {
      const idea = this.botIdea(move, fenAfter);
      if (idea) this.say(idea, 'info', { comment: true });
    }
  }

  /** What does the piece that just moved attack? ("Estou atacando seu cavalo em c6.") */
  botIdea(move, fenAfter) {
    if (move.san.includes('+')) return null;
    const g = new Chess(flipTurn(fenAfter));
    const caps = g.moves({ square: move.to, verbose: true }).filter(m => m.captured && m.captured !== 'k');
    let best = null;
    for (const c of caps) {
      g.move(c);
      const defended = g.moves({ verbose: true }).some(r => r.to === c.to);
      g.undo();
      const gain = defended ? VALUE[c.captured] - VALUE[c.piece] : VALUE[c.captured];
      if (gain > 0 && (!best || gain > best.gain)) best = { c, gain, defended };
    }
    if (!best) {
      if (move.san.startsWith('O-O')) return 'Roquei para deixar meu rei seguro.';
      return null;
    }
    return `Estou atacando ${seu(best.c.captured)} em ${best.c.to}${best.defended ? '' : ', que está sem defesa'}.`;
  }

  async commentOn(move, fenBefore, fenAfter) {
    const t = ++this.commentToken;
    let release;
    this.pendingComment = new Promise(r => { release = r; });
    try {
      const text = await this.judge(move, fenBefore, fenAfter);
      if (t !== this.commentToken || !text) return;
      const serious = text.kind === 'bad' || text.kind === 'mate';
      if (this.level === 'serious' && !serious) return;
      this.say(text.text, text.kind === 'mate' ? 'bad' : text.kind, { comment: true, direct: true });
    } catch (e) { console.error(e); } finally { release(); if (t === this.commentToken) this.pendingComment = null; }
  }

  async judge(move, fenBefore, fenAfter) {
    const after = new Chess(fenAfter);
    if (after.in_checkmate()) return { text: 'Xeque-mate! Muito bem!', kind: 'good' };
    const [b, a] = await Promise.all([this.eval(fenBefore, 12, 3), after.game_over() ? null : this.eval(fenAfter, 12, 1)]);
    if (!b || !b.lines.length) return null;
    const bestLine = b.lines[0];
    const bestSan = new Chess(fenBefore).move(uciToMove(bestLine.move)).san;
    const bestWords = `${lower(sanToWords(bestSan))} (${ptSan(bestSan)})`;
    const userUci = move.from + move.to + (move.promotion || '');
    const afterScore = a && a.lines.length ? a.lines[0].score : { cp: 0 };
    const afterCp = -toCp(afterScore);
    const bestCp = toCp(bestLine.score);
    const loss = Math.max(0, bestCp - afterCp) / 100;
    // missed a forced mate
    if (bestLine.score.mate > 0 && bestLine.score.mate <= 5 && !(afterScore.mate < 0) && userUci !== bestLine.move) {
      return { text: `Tinha mate em ${bestLine.score.mate} com ${bestWords}!`, kind: 'mate' };
    }
    if (userUci === bestLine.move || loss < 0.1) return { text: pick(PHRASES.best), kind: 'good' };
    // a piece left hanging: the opponent's best reply takes it and we can't take back
    if (loss >= 0.5 && a && a.lines[0]) {
      const g = new Chess(fenAfter);
      const reply = g.move(uciToMove(a.lines[0].move));
      if (reply && reply.captured && reply.captured !== 'p') {
        const recapture = g.moves({ verbose: true }).some(r => r.to === reply.to);
        if (!recapture) return { text: `${seu(reply.captured).replace(/^./, c => c.toUpperCase())} em ${reply.to} ficou sem defesa. O melhor era ${bestWords}.`, kind: 'bad' };
      }
    }
    if (loss < 0.5) return { text: pick(PHRASES.solid), kind: 'ok' };
    // still clearly winning: no alarm, just the faster way
    if (afterCp >= 500) return { text: `Continua ganhando, mas ${bestWords} era mais forte.`, kind: 'ok' };
    if (loss <= 1.5) return { text: pick(PHRASES.inaccuracy).replace('{best}', bestWords), kind: 'ok' };
    return { text: pick(PHRASES.blunder).replace('{best}', bestWords), kind: 'bad' };
  }

  /* ---------------- questions ---------------- */
  async answer(q) {
    const board = Board.current;
    const game = board && board.game;
    if (!game) return this.say('Ainda não há posição no tabuleiro.', 'info');
    const fen = game.fen();
    const uc = this.userColorFn();
    if (q === 'opening') {
      const name = openingName(game.history());
      return this.say(name ? `Essa é a ${name}.` : game.history().length ? 'Não reconheço o nome dessa abertura.' : 'Ainda não houve lances.', 'info');
    }
    if (game.game_over()) return this.say(game.in_checkmate() ? 'A partida terminou em xeque-mate.' : 'A partida terminou empatada.', 'info');
    if (q === 'best') {
      this.say('Deixa eu ver…', 'info', { speak: false });
      const r = await this.eval(fen, 14, 1);
      if (!r || !r.lines.length || game.fen() !== fen) return;
      const m = uciToMove(r.lines[0].move);
      const san = new Chess(fen).move(m).san;
      board.clearArrows(); board.arrow(ARROW.hint, m.from, m.to);
      const who = uc && game.turn() !== uc ? 'Para mim, o melhor é' : 'O melhor lance é';
      return this.say(`${who} ${lower(sanToWords(san))} (${ptSan(san)}).`, 'info');
    }
    if (q === 'who') {
      const r = await this.eval(fen, 12, 1);
      if (!r || !r.lines.length) return;
      let cp = toCp(r.lines[0].score);
      const mate = r.lines[0].score.mate;
      if (game.turn() === 'b') cp = -cp;                 // White's point of view
      const side = cp >= 0 ? 'w' : 'b';
      const name = c => (uc ? (c === uc ? 'você' : 'eu') : c === 'w' ? 'as brancas' : 'as pretas');
      const verb = c => (uc ? (c === uc ? 'está' : 'estou') : 'estão');
      const abs = Math.abs(cp);
      const ev = mate !== undefined ? `mate em ${Math.abs(mate)}` : `${(cp / 100 > 0 ? '+' : '') + (cp / 100).toFixed(1)}`;
      let text;
      if (mate !== undefined) text = `${name(side)} ${uc && side !== uc ? 'tenho' : 'tem'} mate forçado em ${Math.abs(mate)}.`;
      else if (abs < 40) text = 'Está equilibrado.';
      else if (abs < 120) text = `${name(side)} ${verb(side)} um pouco melhor.`;
      else if (abs < 300) text = `${name(side)} ${verb(side)} claramente melhor.`;
      else text = `${name(side)} ${verb(side)} ganhando.`;
      text = text.charAt(0).toUpperCase() + text.slice(1);
      return this.say(`${text} (${ev})`, 'info');
    }
    // "why" / "threat": about the last move of the side that just moved
    const hist = game.history({ verbose: true });
    const last = hist[hist.length - 1];
    if (!last) return this.say('Ainda não houve lances.', 'info');
    if (uc && last.color === uc && q === 'why') return this.say('O último lance foi seu! Pergunte depois que eu jogar.', 'info');
    const threat = await this.threat(fen);
    if (game.fen() !== fen) return;
    if (q === 'threat') {
      if (game.in_check()) return this.say('Você está em xeque! Primeiro proteja o rei.', 'bad');
      if (!threat) return this.say('Nenhuma ameaça direta agora.', 'info');
      board.clearArrows(); board.arrow(ARROW.bad, threat.move.from, threat.move.to);
      if (!threat.serious) return this.say(`Nada grave. Minha ideia seria ${lower(sanToWords(threat.move.san))} (${ptSan(threat.move.san)}).`, 'info');
      return this.say(`Estou ameaçando ${lower(sanToWords(threat.move.san))} (${ptSan(threat.move.san)}).`, 'bad');
    }
    // why
    const parts = [];
    const n = hist.length;
    if (last.san.startsWith('O-O')) parts.push('Roquei para deixar meu rei seguro e ligar as torres.');
    else if (last.captured) parts.push(`Eu tomei ${seu(last.captured)} em ${last.to}.`);
    if (last.san.includes('+')) parts.push('Para dar xeque.');
    if (!parts.length) {
      const back = last.color === 'w' ? '1' : '8';
      if (last.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(last.to) && n <= 16) parts.push('Para ocupar o centro.');
      else if ('nb'.includes(last.piece) && last.from[1] === back && n <= 20) parts.push(`Para desenvolver meu ${PIECE_NAME[last.piece]} e preparar o roque.`);
      else if (last.piece === 'p' && last.flags.includes('p')) parts.push('Para promover o peão!');
    }
    const idea = this.botIdea(last, fen);
    if (idea && !idea.startsWith('Roquei')) parts.push(idea.replace('Estou atacando', 'Agora ataco'));
    if (threat && threat.serious && !(idea && threat.move.captured)) {
      parts.push(`E ameaço ${lower(sanToWords(threat.move.san))} (${ptSan(threat.move.san)}).`);
      board.clearArrows(); board.arrow(ARROW.bad, threat.move.from, threat.move.to);
    }
    if (!parts.length) parts.push(`Para melhorar a posição ${FEM[last.piece] ? 'da minha' : 'do meu'} ${PIECE_NAME[last.piece]} e preparar os próximos lances.`);
    return this.say(parts.join(' '), 'info');
  }

  /** What would the side that just moved play if it could move again? */
  async threat(fen) {
    const g = new Chess(fen);
    if (g.in_check()) return null;
    const nf = flipTurn(fen);
    const ng = new Chess(nf);
    if (!ng.moves().length) return null;
    const [r, base] = await Promise.all([this.eval(nf, 10, 1), this.eval(fen, 10, 1)]);
    if (!r || !r.lines.length) return null;
    const move = ng.move(uciToMove(r.lines[0].move));
    if (!move) return null;
    const gain = toCp(r.lines[0].score) - (base && base.lines.length ? -toCp(base.lines[0].score) : 0);
    return { move, serious: gain >= 150 || !!move.captured && VALUE[move.captured] >= 3 || move.san.includes('#') };
  }
}
