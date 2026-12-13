// Spoken Portuguese (pt-BR) <-> chess moves. Pure functions, no DOM: used by
// js/voice-coach.js in the browser and by tools/test-voice.mjs in Node.
//
// parseSpokenMove("cavalo efe três", game) -> {move} | {ambiguous, options, question} | {error}

export const PIECE_NAME = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama', k: 'rei' };
const PIECE_WORDS = {
  peao: 'p', peoes: 'p', cavalo: 'n', cavalos: 'n', bispo: 'b', bispos: 'b', torre: 'r', torres: 'r',
  dama: 'q', rainha: 'q', rei: 'k',
};
// letters as heard: "á", "bê", "cê", "dê", "é", "efe", "gê", "agá"
const FILE_WORDS = {
  a: 'a', ah: 'a', ha: 'a', b: 'b', be: 'b', c: 'c', ce: 'c', se: 'c', d: 'd', de: 'd', di: 'd',
  e: 'e', eh: 'e', f: 'f', efe: 'f', fe: 'f', g: 'g', ge: 'g', je: 'g', gue: 'g', h: 'h', aga: 'h', aca: 'h', haga: 'h',
};
// words that are also ordinary Portuguese ("a", "de", "e", "se"): letters only next to a number,
// a piece or "toma"
const WEAK_FILES = new Set(['a', 'ah', 'ha', 'de', 'di', 'e', 'eh', 'se', 'fe', 'je']);
const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8 };
const CAPTURE = new Set(['toma', 'tomo', 'tomar', 'come', 'comer', 'captura', 'capturar', 'x', 'xis', 'pega']);

export const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clean = s => strip(s).replace(/[.,;:!?¿¡"'()]/g, ' ').replace(/\s+/g, ' ').trim();

/** Portuguese SAN for display: C cavalo, B bispo, T torre, D dama, R rei. */
export const ptSan = san => san.replace(/[KQRBN]/g, c => ({ K: 'R', Q: 'D', R: 'T', B: 'B', N: 'C' }[c]));

/** A move as spoken words: "Cavalo para f3", "Bispo toma e5, xeque", "Roque pequeno". */
export function sanToWords(san) {
  const tail = san.endsWith('#') ? ', xeque-mate' : san.endsWith('+') ? ', xeque' : '';
  const s = san.replace(/[+#]/g, '');
  if (s === 'O-O') return 'Roque pequeno' + tail;
  if (s === 'O-O-O') return 'Roque grande' + tail;
  const piece = { K: 'Rei', Q: 'Dama', R: 'Torre', B: 'Bispo', N: 'Cavalo' }[s[0]] || 'Peão';
  const m = s.match(/([a-h][1-8])(=([QRBN]))?$/);
  const promo = m && m[3] ? `, promove a ${PIECE_NAME[m[3].toLowerCase()]}` : '';
  return `${piece} ${s.includes('x') ? 'toma' : 'para'} ${m ? m[1] : s}${promo}${tail}`;
}

/** A natural phrase for a move (tests, and the "best move" answer). */
export function moveToPhrase(m, style = 0) {
  if (m.san.startsWith('O-O-O')) return 'roque grande';
  if (m.san.startsWith('O-O')) return 'roque';
  const SPOKEN_FILE = { a: 'á', b: 'bê', c: 'cê', d: 'dê', e: 'é', f: 'efe', g: 'gê', h: 'agá' };
  const SPOKEN_NUM = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito'];
  const sq = s => (style % 2 ? `${SPOKEN_FILE[s[0]]} ${SPOKEN_NUM[+s[1]]}` : s);
  const piece = m.piece === 'p' ? (m.captured ? `peão ${m.from[0]}` : '') : PIECE_NAME[m.piece];
  const dis = m.piece !== 'p' && /^[NBRQ][a-h1-8]x?[a-h][1-8]/.test(m.san) ? ` ${m.san[1]}` : '';
  const promo = m.promotion ? ` promove a ${PIECE_NAME[m.promotion]}` : '';
  return `${piece}${dis} ${m.captured ? 'toma ' : ''}${sq(m.to)}${promo}`.trim();
}

/** Turn a transcript into tokens: pieces, squares, files, ranks, captures. */
function tokens(text, loose = false) {
  const words = text.split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    const num = x => (x == null ? null : /^[1-8]$/.test(x) ? +x : NUM_WORDS[x] || null);
    if (PIECE_WORDS[w]) { out.push({ t: 'piece', v: PIECE_WORDS[w] }); continue; }
    if (CAPTURE.has(w)) { out.push({ t: 'x' }); continue; }
    let m = w.match(/^([a-h])x?([a-h])([1-8])$/);           // "dxe5", "de5"
    if (m) { out.push({ t: 'file', v: m[1] }, { t: 'x' }, { t: 'sq', v: m[2] + m[3] }); continue; }
    m = w.match(/^([a-h])([1-8])$/);                        // "e4"
    if (m) { out.push({ t: 'sq', v: w }); continue; }
    m = w.match(/^([a-z]+?)([1-8])$/);                      // "efe3", "agá8"
    if (m && FILE_WORDS[m[1]]) { out.push({ t: 'sq', v: FILE_WORDS[m[1]] + m[2] }); continue; }
    if (FILE_WORDS[w] && num(next)) { out.push({ t: 'sq', v: FILE_WORDS[w] + num(next) }); i++; continue; }
    if (num(w)) { out.push({ t: 'rank', v: num(w) }); continue; }
    if (FILE_WORDS[w]) out.push({ t: 'file', v: FILE_WORDS[w], weak: WEAK_FILES.has(w) });
  }
  // weak letters ("de", "e", "a") are usually prepositions; in loose mode they count right after a
  // piece or right before "toma"
  return out.filter((tk, i) => !tk.weak || (loose && ((out[i - 1] && out[i - 1].t === 'piece') || (out[i + 1] && out[i + 1].t === 'x'))));
}

/**
 * Parse a spoken move for the side to move in `game` (chess.js).
 * Returns {move} (a chess.js verbose move), {ambiguous, options, question, candidates} or {error}.
 */
export function parseSpokenMove(transcript, game) {
  let text = clean(transcript);
  const legal = game.moves({ verbose: true });
  if (!text) return { error: 'empty' };
  // castling
  if (/\broque\b/.test(text)) {
    const long = /\b(grande|longo|comprido|lado da dama)\b/.test(text);
    const mv = legal.find(m => m.san.replace(/[+#]/g, '') === (long ? 'O-O-O' : 'O-O'));
    return mv ? { move: mv } : { error: 'illegal', reason: long ? 'O roque grande não é possível agora.' : 'O roque não é possível agora.' };
  }
  // promotion: "promove a dama", "vira dama", "coroa em cavalo"
  let promo = null;
  text = text.replace(/\b(promove|promover|promocao|promovendo|vira|coroa|coroar|e)\s+(a|para|pra|em|uma|um)?\s*(dama|rainha|torre|bispo|cavalo)\b/, (_, a, b, p) => {
    promo = PIECE_WORDS[p]; return ' ';
  });
  const strict = matchTokens(tokens(text), legal, promo);
  if (strict.move) return strict;
  const loose = matchTokens(tokens(text, true), legal, promo);
  return loose.move ? loose : strict;
}

function matchTokens(tk, legal, promo) {
  const squares = tk.filter(t => t.t === 'sq');
  if (!squares.length) return { error: 'no-square' };
  const target = squares[squares.length - 1].v;
  const fromSq = squares.length > 1 ? squares[squares.length - 2].v : null;
  const pieceTk = tk.find(t => t.t === 'piece');
  const fileTk = tk.find(t => t.t === 'file');
  const rankTk = tk.find(t => t.t === 'rank');
  const capture = tk.some(t => t.t === 'x');
  let cands = legal.filter(m => m.to === target);
  if (fromSq) cands = cands.filter(m => m.from === fromSq);
  if (fileTk && !fromSq) cands = cands.filter(m => m.from[0] === fileTk.v);
  if (rankTk && !fromSq) cands = cands.filter(m => +m.from[1] === rankTk.v);
  if (capture) cands = cands.filter(m => m.captured);
  if (pieceTk) cands = cands.filter(m => m.piece === pieceTk.v);
  else if (cands.some(m => m.piece === 'p')) cands = cands.filter(m => m.piece === 'p');   // "e4" = the pawn
  if (cands.some(m => m.promotion)) cands = cands.filter(m => m.promotion === (promo || 'q'));
  if (cands.length === 1) return { move: cands[0] };
  if (!cands.length) return { error: 'illegal', target };
  const froms = [...new Set(cands.map(m => m.from))].sort();
  const piece = PIECE_NAME[cands[0].piece];
  const list = froms.map(f => `o de ${f}`);
  const question = `Qual ${piece}, ${list.slice(0, -1).join(', ')} ou ${list[list.length - 1]}?`;
  return { ambiguous: true, options: froms, candidates: cands, question };
}

/** After "Qual cavalo, o de b1 ou o de d2?": pick the candidate from the answer ("o de b1", "bê um", "b"). */
export function resolveAmbiguity(transcript, candidates) {
  const tk = tokens(clean(transcript), true);
  const sq = tk.find(t => t.t === 'sq');
  const file = tk.find(t => t.t === 'file');
  const rank = tk.find(t => t.t === 'rank');
  let c = candidates;
  if (sq) c = c.filter(m => m.from === sq.v);
  else if (file) c = c.filter(m => m.from[0] === file.v);
  else if (rank) c = c.filter(m => +m.from[1] === rank.v);
  else return null;
  return c.length === 1 ? c[0] : null;
}

/** Voice commands. Returns a command key or null. */
export function detectCommand(transcript) {
  const t = clean(transcript);
  if (/^(desfazer|desfaz|voltar lance|volta( um)? lance|anular)\b/.test(t)) return 'undo';
  if (/\b(nova partida|novo jogo|comecar de novo|recomecar|reiniciar)\b/.test(t)) return 'newGame';
  if (/\b(desistir|desisto|abandonar|abandono)\b/.test(t)) return 'resign';
  if (/\bvirar( o)? tabuleiro\b|^virar$/.test(t)) return 'flip';
  if (/\bproximo (puzzle|problema|exercicio)\b|^proximo$/.test(t)) return 'nextPuzzle';
  if (/^(uma )?dica\b|\bme da uma dica\b/.test(t)) return 'hint';
  return null;
}

/** Questions for the commentator. Returns a question key or null. */
export function detectQuestion(transcript) {
  const t = clean(transcript);
  if (/\b(melhor lance|melhor jogada|o que (eu )?jogo|que lance (eu )?jogo)\b/.test(t)) return 'best';
  if (/\b(por que|porque|pq)\b.*\b(jogou|fez|jogaste|isso|esse lance)\b/.test(t)) return 'why';
  if (/\bameac/.test(t)) return 'threat';
  if (/\b(quem (esta|ta) (ganhando|melhor|vencendo)|avaliacao|como (esta|ta) a (partida|posicao)|quem ganha)\b/.test(t)) return 'who';
  if (/\babertura\b/.test(t)) return 'opening';
  return null;
}
