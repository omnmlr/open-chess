# Historical teaching games

The small built-in library is meant for guided study of actual completed
games, not a claim to contain every historical tournament or all available
instructional games. It has four manually selected scores, transcribed to
modern SAN from the cited historical records. The commentary, questions and
machine-verifiable lesson evidence were authored specifically for OpenChess.
No digitized book, historical annotations, diagrams, proprietary PGN
collection or modern editorial text is distributed.

| Study | Historical score and locator | Plies | Learning focus |
| --- | --- | ---: | --- |
| Morphy versus the Duke of Brunswick and Count Isouard (1858) | G. H. D. Gossip, *The Chess-Players' Manual*, revised by S. Lipschütz, 1888 edition, Game VII, printed p. 61 ([digitized historical volume](https://upload.wikimedia.org/wikipedia/commons/e/e2/The_chess-players%27_manual_-_containing_the_laws_of_the_game_according_to_the_revised_code_laid_down_by_the_British_chess_association_in_1862_%28IA_chessplayersmanu00goss%29.pdf#page=74)) | 33 | Development, long castling, queen sacrifice, exact mate in two |
| Réti–Tartakower (Vienna, 1910) | Edward Lasker, *Chess Strategy*, second edition (1915), J. du Mont translation, Part II Game 35 ([digitized historical text](https://www.gutenberg.org/files/5614/5614-h/5614-h.htm)) | 21 | Discovered/double check, both legal defensive replies, exact mate in two |
| Rotlewi–Rubinstein (Łódź, 1907) | Same *Chess Strategy*, contents and Part II Game 39 | 50 | Capture relationships, piece coordination and a mating net |
| Marshall–Capablanca (New York, 1918) | J. R. Capablanca, *Chess Fundamentals*, first published 1921, Part II Game 14, printed pp. 238–246 ([1921 original-edition digitization](https://archive.org/details/chessfundamental00capa), [digitized text consulted](https://www.gutenberg.org/files/33870/33870-h/33870-h.htm)) | 78 | Rook activity despite a pawn deficit, a promotion threat and king activity |

Only the factual historical moves, player surnames/names, year, general
location and recorded result are included. The edition of Gossip's manual
used here has an 1888 copyright notice, not a publication date derived from
the 1862 rules mentioned in the title. The Morphy game's exact day and
anecdotal opera details are contested; [Edward Winter's historical source
discussion](https://chesshistory.com/winter/extra/morphy.html) is linked for
context, not copied. The PGNs deliberately use `YYYY.??.??` and unknown
rounds. The name Rotlewi is used without committing to a disputed given-name
spelling.

Two games end in actual board-verified checkmate. Game 39 finishes in the
written score at Rh3 (Black wins; the historical text mentions a mating
threat). This is **not** an additional played mating move. The Capablanca
score says White resigned after 39...Kxf4, and the replay is nonterminal.
Do not treat a reported outcome in a historical game as a board-verified
checkmate.

The cited factual move scores appeared in books published in 1888, 1915
and 1921. The historical moves and match facts are not copyrighted
annotations. The original Capablanca edition is in the
[public-domain scan collection](https://commons.wikimedia.org/wiki/File:Chess_fundamentals_(IA_chessfundamental00capa).pdf).
No claims are made about rights in arbitrary modern translations, editions
or source annotations.

## Workflow

The helper exports `listTeachingGames({query?,theme?,difficulty?,limit?})`
and `getTeachingGame({id})` from `src/teaching-games.mjs`. The former returns
compact catalog entries without game positions. Search matching ignores
case, accents, and punctuation; filters can request a theme or
beginner/intermediate/advanced study. The latter returns a complete PGN,
the legally replayed positions and eight curated highlights across the
four games. Each highlight's `ply` is the position before the relevant move.
A host can pause there, ask the learner to consider their own ideas, reveal
the actual move and then discuss the evidence. A text-only client can
provide the same study without a native board.

This is an open-book study library: the selected detail includes the
complete historical line and explanations. It is not a fresh assessment,
and sections cannot be used to infer player skill or claim learning gains.
The two mate-in-two highlights result from exhaustive bounded search of
all legal defensive replies. Other highlights report board facts (rook and
pawn locations, attacked targets, material counts, actual captures/checks),
not engine-best-move assertions. In particular, the recorded Rubinstein
combination is instructive, but the published line is not proof of a
forced continuation against every alternative defense.

## Verification

```sh
node --test test/teaching-games.test.mjs
# Optional independent verifier requires Python chess==1.11.2:
node --input-type=module -e "import {listTeachingGames,getTeachingGame} from './src/teaching-games.mjs';console.log(JSON.stringify(listTeachingGames().items.map(x=>getTeachingGame({id:x.game.id}))))" \\
  | python scripts/verify-teaching-games.py
```

The JavaScript acceptance tests check search, source metadata, full legal
replay, PGN parser round-trip, result distinctions, exact mating proof and
positional highlights. Independently, python-chess 1.11.2 replayed **4/4
games, all 182 plies**, matched every returned SAN/UCI/FEN, and independently
enumerated the **two exact mate-in-two proof sets**. No Stockfish search or
external runtime request is required for the historical library. These
checks validate the software's scores and tactical evidence, not the
scholarly certainty of every historical anecdote or pedagogical efficacy.
