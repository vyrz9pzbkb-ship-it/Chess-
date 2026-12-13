// Tests spoken Portuguese -> move conversion (js/voice-parse.js).
// Run: node tools/test-voice.mjs
import { createRequire } from 'module';
import { parseSpokenMove, resolveAmbiguity, detectCommand, detectQuestion, sanToWords, moveToPhrase } from '../js/voice-parse.js';

const require = createRequire(import.meta.url);
const { Chess } = require('../vendor/chess.js/chess.js');

let pass = 0, fail = 0;
function check(name, ok, info = '') {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  -> ' + info : ''}`);
}
const game = (moves = '', fen) => {
  const g = fen ? new Chess(fen) : new Chess();
  for (const m of moves.split(' ').filter(Boolean)) if (!g.move(m)) throw new Error('bad ' + m);
  return g;
};

// [description, phrase, position (moves or fen), expected SAN]
const CASES = [
  ['pawn square', 'e4', '', 'e4'],
  ['spoken letters', 'é quatro', '', 'e4'],
  ['dê quatro', 'dê quatro', '', 'd4'],
  ['cê quatro', 'cê quatro', '', 'c4'],
  ['knight', 'cavalo f3', '', 'Nf3'],
  ['knight spoken', 'cavalo efe três', '', 'Nf3'],
  ['knight joined', 'cavalo efe3', '', 'Nf3'],
  ['knight gê', 'cavalo agá três', '', 'Nh3'],
  ['black reply', 'é cinco', 'e4', 'e5'],
  ['pawn capture', 'peão d toma e5', 'd4 e5', 'dxe5'],
  ['pawn capture spoken', 'peão dê toma é cinco', 'd4 e5', 'dxe5'],
  ['pawn capture "come"', 'peão come e5', 'd4 e5', 'dxe5'],
  ['short capture', 'dxe5', 'd4 e5', 'dxe5'],
  ['bishop toma', 'bispo toma f7', 'e4 e5 Bc4 Nc6 Nf3 d6', 'Bxf7+'],
  ['queen', 'dama h5', 'e4 e5', 'Qh5'],
  ['rainha', 'rainha agá cinco', 'e4 e5', 'Qh5'],
  ['short castle', 'roque', 'e4 e5 Nf3 Nc6 Bc4 Bc5', 'O-O'],
  ['roque pequeno', 'roque pequeno', 'e4 e5 Nf3 Nc6 Bc4 Bc5', 'O-O'],
  ['long castle', 'roque grande', 'd4 d5 Nc3 Nc6 Bf4 Bf5 Qd2 Qd7', 'O-O-O'],
  ['roque longo', 'roque longo', 'd4 d5 Nc3 Nc6 Bf4 Bf5 Qd2 Qd7', 'O-O-O'],
  ['promotion queen', 'a oito promove a dama', null, 'a8=Q', '8/P7/8/8/8/8/7k/4K3 w - - 0 1'],
  ['promotion knight', 'a8 promove a cavalo', null, 'a8=N', '8/P7/8/8/8/8/7k/4K3 w - - 0 1'],
  ['promotion default', 'á oito', null, 'a8=Q', '8/P7/8/8/8/8/7k/4K3 w - - 0 1'],
  ['king', 'rei e2', 'e4 e5', 'Ke2'],
  ['knight disambiguated by file', 'cavalo bê dê dois', 'd4 d5 Nf3 Nf6 Bf4 Bf5 e3 e6 c4 c6', 'Nbd2'],
  ['knight from-to', 'cavalo de b1 para d2', 'd4 d5 Nf3 Nf6 Bf4 Bf5 e3 e6 c4 c6', 'Nbd2'],
  ['with filler words', 'eu jogo cavalo para c3', '', 'Nc3'],
  ['rei toma', 'rei toma f2', 'e4 e5 f4 exf4 Ke2 Qh4 Kf3 Qf2', 'Kxf2'],
];

for (const [name, phrase, moves, want, fen] of CASES) {
  let g;
  try { g = game(moves || '', fen); } catch (e) { continue; }
  const r = parseSpokenMove(phrase, g);
  if (want === null) {
    // only check that we don't crash; report what we got
    console.log(`info ${name}: "${phrase}" -> ${r.move ? r.move.san : r.ambiguous ? r.question : r.error}`);
    continue;
  }
  check(`${name}: "${phrase}"`, r.move && r.move.san === want, r.move ? r.move.san : r.ambiguous ? r.question : r.error);
}

// Ambiguity: two knights can go to d2
{
  const g = game('d4 d5 Nf3 Nf6 Bf4 Bf5 e3 e6 c4 c6');
  // knights b1 & f3 can both reach d2
  const r = parseSpokenMove('cavalo d2', g);
  check('ambiguous question', r.ambiguous && r.question === 'Qual cavalo, o de b1 ou o de f3?', r.question || r.error);
  const pick = r.ambiguous && resolveAmbiguity('o de b1', r.candidates);
  check('ambiguity answer "o de b1"', pick && pick.san === 'Nbd2', pick && pick.san);
  const pick2 = r.ambiguous && resolveAmbiguity('efe três', r.candidates);
  check('ambiguity answer "efe três"', pick2 && pick2.san === 'Nfd2', pick2 && pick2.san);
  const pick3 = r.ambiguous && resolveAmbiguity('bê', r.candidates);
  check('ambiguity answer "bê"', pick3 && pick3.san === 'Nbd2', pick3 && pick3.san);
}
// Pawn captures with two pawns
{
  const g = game('e4 d5 c4 Nf6 Nc3 c6');
  const r = parseSpokenMove('peão toma d5', g);
  check('two pawns can take -> question', r.ambiguous && /Qual peão/.test(r.question), r.question || r.error || (r.move && r.move.san));
}
// Not understood
check('nonsense -> error', !!parseSpokenMove('banana com queijo', new Chess()).error);
check('illegal -> error', parseSpokenMove('e5', new Chess()).error === 'illegal');

// Commands & questions
const CMDS = [['desfazer', 'undo'], ['nova partida', 'newGame'], ['desistir', 'resign'], ['virar tabuleiro', 'flip'],
  ['próximo puzzle', 'nextPuzzle'], ['dica', 'hint'], ['cavalo f3', null]];
for (const [p, want] of CMDS) check(`command "${p}"`, detectCommand(p) === want, String(detectCommand(p)));
const QS = [['Por que você jogou isso?', 'why'], ['O que você está ameaçando?', 'threat'], ['Qual o melhor lance pra mim?', 'best'],
  ['qual o melhor lance?', 'best'], ['Quem está ganhando?', 'who'], ['Que abertura é essa?', 'opening'], ['bom dia', null]];
for (const [p, want] of QS) check(`question "${p}"`, detectQuestion(p) === want, String(detectQuestion(p)));

// Speech output
const SAY = [['Nf3', 'Cavalo para f3'], ['Bxe5+', 'Bispo toma e5, xeque'], ['Qxf7#', 'Dama toma f7, xeque-mate'],
  ['O-O', 'Roque pequeno'], ['O-O-O+', 'Roque grande, xeque'], ['e4', 'Peão para e4'], ['exd5', 'Peão toma d5'], ['a8=Q', 'Peão para a8, promove a dama']];
for (const [san, want] of SAY) check(`say ${san}`, sanToWords(san) === want, sanToWords(san));

// Round trip: every legal move in a few positions, spoken two ways, must parse back to itself
// (or to a disambiguation question that the from-square answers)
const POS = ['', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Nc3', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4 Nd5'];
let rt = 0, rtFail = 0;
for (const pos of POS) {
  const g = game(pos);
  for (const m of g.moves({ verbose: true })) for (const style of [0, 1]) {
    const phrase = moveToPhrase(m, style);
    let r = parseSpokenMove(phrase, g);
    if (r.ambiguous) r = { move: resolveAmbiguity(m.from, r.candidates) };
    rt++;
    if (!r.move || r.move.san !== m.san) { rtFail++; console.log(`FAIL round trip ${m.san}: "${phrase}" -> ${r.move ? r.move.san : r.error}`); }
  }
}
check(`round trip ${rt} phrases`, rtFail === 0, `${rtFail} failed`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
