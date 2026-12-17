# Chess Trainer

A static chess training site (plain HTML/CSS/JS, no build step) with three modes:

- **Puzzles**: 355 tactics puzzles rated about 400 to 2200: 55 of our own plus 300 from the free [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0), covering mates in 1/2/3, forks, pins, skewers, hanging pieces, discovered attacks, sacrifices, deflections, attractions and quiet moves. Filter by theme or pick *Hard (1500+)*. Solutions of any length work; the opponent's replies play automatically. Drag or tap pieces, use hints, and watch an Elo-style puzzle rating move up and down. Streaks and per-theme accuracy are saved in `localStorage`.
- **Openings**: Italian Game and London System for White; 1...e5, Caro-Kann and 1...d5 (vs 1.d4 and 1.Nf3) for Black. 12 lines in total. *Learn* mode explains every move; *Quiz* mode makes you play your side from memory.
- **Best Move**: two modes.
  - *Find the Best Move*: 120 middlegame positions taken from real master games (Morphy to Carlsen), rated from easy to hard. A thinking checklist (Checks? Captures? Threats? What is he threatening?) must be ticked before you can move. Stockfish then grades your move (Best, Good, Inaccuracy, Mistake or Blunder), draws the best move as an arrow and explains it in one sentence. It has its own Elo-style rating.
  - *Guess the Move*: replay 12 famous games (the Immortal Game, the Game of the Century, Kasparov–Topalov 1999…) and guess each move: 5 points for the master's move, 4 for the engine's top choice, 2 for its 2nd or 3rd.
  - The Stats page shows the rating, accuracy, move grades and which kinds of best moves you miss most (checks, captures or quiet moves).
- **Opening Simulator**: drill four openings against a computer that varies its replies.
  - Your moves are always the same: *London* as White (d4, Bf4, e3, Nf3, c3, Nbd2, Bd3, O-O), *Ruy Lopez* as White (e4, Nf3, Bb5, Ba4 only after ...a6, O-O, Re1, Bb3 only after ...b5, c3, h3, d4) and *Caro-Kann* as Black (...c6, ...d5, ...Bf5, ...e6, ...Nf6, ...Nbd7, ...Bd6, ...O-O) against everything.
  - The plan only changes when the opponent creates a real threat (your bishop is attacked, ...Qb6 hits b2, a piece is taken and must be recaptured). A "Change of plan" message explains why.
  - *Learn* mode shows the setup move by move, with real examples of changes of plan, before the quiz.
  - 66 opponent replies (14 vs the London, 28 vs the Ruy Lopez, 16 vs the Caro-Kann setup and 8 in *Caro-Kann + Eslava*), with "Watch out!" alerts for threats. After the book you play on against Stockfish with three middlegame plans on screen.
  - *Caro-Kann + Eslava (sistema c6/d5)* (Black, in Portuguese): 8 fixed lines with your moves written out (Advance, Classical, Exchange, Panov, Two Knights; Slav main line, Slav with e3, vs the London), each with a short plan tip. Opening marked `explicit: true` in `tools/simulator.src.js`: lines list both sides' moves and every move is checked with chess.js. `ONLY=slav node tools/build-simulator.js` rebuilds just that opening.
  - Ruy Lopez side-lines: in about 30% of games Black leaves 1...e5 2...Nc6. After 1.e4: 1...c5 Nf3, 1...e6 d4, 1...c6 d4, 1...d5 exd5, anything else d4. After 1.e4 e5 2.Nf3: 2...d6 d4, 2...Nf6 Nxe5 (3...d6 Nf3), 2...f6 Nxe5, anything else Bc4. A purple box names the opening and gives the plan, Learn mode lists them all, and *Surprise replies* practises only these lines.
  - Accuracy per opening and per opponent reply, with spaced repetition so the lines you miss come back first.
- **Análise**: a free board where you move both sides (chess.js rules) with live Stockfish: the 5 best moves for the side to move (MultiPV 5, depth 20, updating while it thinks, Portuguese notation C/B/T/D/R), a vertical evaluation bar, an arrow for the best move, and where your move ranked in the previous position (green 1st, yellow 2nd-5th, red outside the top 5). Click a move in the list to play it; Voltar/Avançar/Reiniciar and Virar tabuleiro. The Stockfish worker is created once when the page opens.
  - **Move classification like chess.com** (`js/classify.js`, both sides): 📖 Book, !! Brilliant, ! Great, ★ Best, 👍 Excellent, ✓ Good, ?! Inaccuracy, ? Mistake, ✕ Miss, ?? Blunder. Stockfish analyses the position before (MultiPV 3, depth 16) and after each move, and turns the score into a win chance for the side that moved (`50 + 50·(2/(1+e^(−0.00368208·cp))−1)`; mate = 100/0). Loss = win% with the best move − win% after the move played. Brilliant needs a real sacrifice (static exchange check), a position that wasn't already won and is still good after it. Great = the only good move, or a move that turns a lost game around. Miss = the opponent just erred badly and this move didn't take the chance. Book = in the site's opening lines, within the first 10 moves.
  - A coloured icon on the destination square, the same icon in the move list, a sentence under the board ("e5 é um Blunder. O melhor era Dxe2#", with a green arrow for the better move; the live best move is blue), spoken in Portuguese in voice mode, and a "Resumo da partida" panel with each side's count per class and accuracy. Results are cached by position, so Voltar/Avançar never recompute. `node tools/test-classify.mjs` checks a sample game (18...Nxe2 = Miss, 19...b6 = Blunder).
- **Play vs Bot**: Stockfish 17.1 (WASM, single-threaded) in a Web Worker, rated 400 to 2000 (Stockfish's own rating limiter from 1400 up; skill level, shallow search and some random moves below). Pick your colour and an optional clock (5+3, 10+5, 15+10). As White choose London or Ruy Lopez practice: the bot usually answers 1.d4 with London-style replies, or 1.e4 with 1...e5 and 2...Nc6; as Black it usually opens 1.e4, so you practise your repertoire.
  - **Automatic review** after every game (checkmate, resignation, draw or timeout): Stockfish at depth 15 (MultiPV 3) on every position classifies each of your moves with the same chess.com-style classes as the Análise page (Book, Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss, Blunder) and computes your accuracy from the win% loss.
  - Tappable evaluation graph, the 3 main lessons of the game, an opening check (did you keep your London, Ruy Lopez or Caro-Kann setup, and when did you leave it), and for each mistake the position, your move, the best move with an arrow, a one-sentence reason and a **Retry** button.
  - Every game and its review is saved in the browser; the **History** page lists them and the Stats page shows your accuracy trend.

- **Modo voz + Comentarista** (Portuguese, on every page with a board: Play, Análise, Simulator, Openings, Puzzles, Best Move). Shared module `js/voice-coach.js`, no paid APIs.
  - 🎤 in the header turns voice mode on or off for the whole site (saved in `localStorage`). It uses the browser's Web Speech API (`pt-BR`): works in Chrome/Edge; elsewhere the 🎤 is hidden and the panel says "Modo voz funciona no Chrome" (text comments and the question box still work).
  - Say moves the way you would say them: "e4", "é quatro", "cavalo efe três", "bispo toma e5", "peão d toma e5", "roque", "roque grande", "a oito promove a dama". If two pieces can go there it asks "Qual cavalo, o de b1 ou o de d2?". The panel shows "Ouvi: …". The parser is `js/voice-parse.js` (tested by `node tools/test-voice.mjs`).
  - Commands: "desfazer", "nova partida", "desistir", "virar tabuleiro", "próximo puzzle", "dica", "qual o melhor lance?".
  - The opponent's moves are announced ("Cavalo para f3", "Bispo toma e5, xeque") and, in Play, the bot sometimes explains its idea ("Estou atacando seu cavalo em c6").
  - Commentator (Todos os lances / Só erros graves / Desligado): after each of your moves Stockfish compares the position before and after (MultiPV 3): best move, solid, inaccuracy (0.5–1.5), blunder (>1.5), missed mate, piece left hanging. It runs on the page's single Stockfish worker at low priority, so the bot never waits for it. Puzzles, Openings, Simulator and Best Move say "Certo!" / "Não é esse, tenta de novo" and explain the line.
  - Ask by voice or in the text box: "Por que você jogou isso?", "O que você está ameaçando?" (draws an arrow), "Qual o melhor lance pra mim?", "Quem está ganhando?", "Que abertura é essa?".

A **Stats** page shows puzzle rating history, streaks and accuracy, opening mastery, and your W/L/D record against each bot level.

## Run locally

The pages load JSON and a Web Worker, so serve them over HTTP (opening the files directly with `file://` won't work):

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

`.github/workflows/pages.yml` publishes the repository root on every push to `main`. One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Project layout

```
index.html, puzzles.html, openings.html, bestmove.html, simulator.html, analysis.html, play.html, history.html, stats.html
css/style.css          dark theme + board colours
js/                    ES modules (board wrapper, engine worker wrapper, one script per page)
data/puzzles.json      generated by tools/build-puzzles.js
data/openings.json     generated by tools/build-openings.js
data/bestmove.json     generated by tools/build-bestmove.js
data/master-games.json generated by tools/build-bestmove.js
data/simulator.json    generated by tools/build-simulator.js
vendor/                chess.js 0.10.3, cm-chessboard 8.7.2, Stockfish 17.1 lite (single-threaded WASM)
tools/                 Node scripts that build and verify the data files
```

### Bot levels

Levels are defined in `js/levels.js`. Each level combines Stockfish's `Skill Level`, a search depth/time limit and, for the lowest levels, a share of random moves (Stockfish alone can't play as weakly as a 200-rated beginner). The ratings are rough estimates.

### Editing puzzles and openings

- Puzzles: add `[fen, keyMoveSAN, theme, rating, title]` to `tools/puzzle-candidates.js`, then run `node tools/build-puzzles.js`. The script uses the vendored Stockfish to check that the key move is clearly the best move (or the right mate), fills in the rest of the line, and rejects anything ambiguous.
- Best Move: `node tools/build-bestmove.js <dir-of-pgn-files> [count]` scans master games for middlegame positions with one clearly best move (checked at depth 18), rates their difficulty and writes `data/bestmove.json`. It also precomputes the engine's top 3 moves for the games listed in `tools/master-games.src.js` (`data/master-games.json`). The PGNs used were the PgnMentor player collections, mirrored in the rozim/ChessData repository. `node tools/explain-bestmove.js` regenerates just the explanations after editing `js/explain.js`.
- Opening Simulator: edit `tools/simulator.src.js`. Lines list only the opponent's moves; your moves come from the fixed setup. Run `node tools/build-simulator.js`: Stockfish checks every setup move, and where one would lose material it makes a change of plan (preferring a recapture, then a setup move played early, then moving the attacked piece) and writes the reason. Write `>Move{reason}` in a line to choose a change of plan yourself, or `>>Move{reason}` for a planned answer to the opening (no threat needed). `{@ Name | plan}` after an opponent move marks where it leaves the main line. A setup entry with `when: 'attacked'` (the Ruy's Ba4 and Bb3) only applies while that piece is attacked.
- Lichess puzzles: download and decompress the database, then run the importer. It picks 30 puzzles per theme (rated 1100-2200, Popularity >= 80, NbPlays >= 1000), spread over ten rating bands, checks every move with chess.js and replaces any earlier import while keeping your own puzzles:
  ```sh
  curl -O https://database.lichess.org/lichess_db_puzzle.csv.zst
  zstd -d lichess_db_puzzle.csv.zst
  node tools/import-lichess-puzzles.js lichess_db_puzzle.csv
  ```
- Openings: edit `tools/openings.src.js` and run `node tools/build-openings.js`, which checks that every move is legal.

## Licenses

- Stockfish.js: GPLv3 (`vendor/stockfish/Copying.txt`)
- cm-chessboard: MIT (`vendor/cm-chessboard/LICENSE`); piece set: Wikimedia standard pieces
- chess.js: BSD-2-Clause (`vendor/chess.js/LICENSE`)

Because the site ships Stockfish, distribute it under terms compatible with the GPLv3.
