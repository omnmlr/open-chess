# Curriculum evidence and provenance

The small starter catalog has 14 position cards: move rules and checkmate
versus stalemate, check evasions, exact mate in two, and king/pawn and rook/pawn
endgames. The intended beginner/intermediate/advanced tiers indicate task
complexity and explanation style, not calibrated strength or FIDE ratings.
The advanced entries are exact endgame and refutation probes, not an exhaustive
professional curriculum and not automated strategic judgments.

Public practice and public assessment positions are separately authored/source
grouped. None is secret, so these are regression and onboarding fixtures only.
A group-disjoint first attempt is not proof of human transfer or prior
unfamiliarity. A genuine longitudinal assessment needs a private, independently
graded dataset and must account for cue exposure, related positions and history.

## Grading and provenance

- The `rule` cards check an explicit requested legal operation, not the
  objectively strongest move. FIDE standard move rules are the reference.
  When both capture and non-capture knight promotion, or both en-passant moves,
  satisfy the prompt, both count.
- Original mate cards enumerate all legal opponent replies inside the given
  limit. The single external practice card is Lichess CC0 puzzle `00sHx`; the
  dataset's first UCI move is replayed to get the actual start. See
  [Lichess database terms and schema](https://database.lichess.org/#puzzles).
  The shortened defense checks only whether a legal evasion permits immediate
  mate on the next move, not the eventual game result.
- Four built-in tablebase exercises use original synthetic FENs, separately
  checked offline against public Syzygy tables. Only WDL categories and
  original positions are shipped; no tablebase bytes or Python dependency is
  bundled. All outcome-preserving moves get credit. There is no DTZ/DTM
  optimality claim. The root halfmove clock is zero, and there is no earlier
  repetition history in these authored positions. Other positions require
  their own qualification.

## Recheck WDL snapshots independently

Optional provenance check, separate from normal offline Node tests: obtain
`KPvK.rtbw` and `KRvKP.rtbw`, and any capture transition files needed by the
Python checker, from the
[Lichess tablebase directory](https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/).
The Stage IV verification used python-chess 1.11.2 with its Syzygy reader and
the following source hashes:

```text
02fd2bdcd92821c869458f019f63524def1c9e7a2862ca8d2b16dc7712b16183  KPvK.rtbw
3968c2bfced3a5ecfbb54166ec13d4e7b70f3b03c495af4ae87cad2ec75a0749  KRvKP.rtbw
```

Use `table.probe_wdl(board)` at each listed FEN. For each legal root move,
push it and negate the result of `probe_wdl`: the child describes the *other*
side. Compare the full move map with `proof.moveWdl5`. Never include analysis
proof or its outcomes in a participant-facing assessment prompt.

See the [advanced supplement](advanced-training.md) for nine additional exact
rook endgame positions and five ungraded positional candidate studies. The
adaptive planner and the assessment selector both use the expanded bank.
