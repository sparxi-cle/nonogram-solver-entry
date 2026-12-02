[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/sparxi-cle/nonogram-solver-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/sparxi-cle/nonogram-solver-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram solver — make.fun bounty entry

An agent-written nonogram solver for the [make.fun "Build the best nonogram solver" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) ($150, 50 places).

## How it works

`main.ts` (Node 22, no dependencies) reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for all 10 instances in one run, inside the 60 s wall budget.

- **Exact line solving** by dynamic programming: for each row/column it computes, from the clues and the cells already known, which cells are forced in every consistent placement (forward/backward DP, no placement enumeration).
- **Propagation** to a fixpoint over all rows and columns.
- **Full probing**: it tries both values of every unknown cell; a contradiction forces the opposite value. Rounds repeat until they stop denting the puzzle.
- **Backtracking**: branches on the most constrained line (fewest unknown cells — a line with *u* unknowns has at most 2^*u* placements), or on the unknown cell whose fill fraction is closest to 1/2, majority value first.
- **Deterministic**: fixed iteration order, no clock, no randomness; the search is capped by a work counter (line evaluations), split across the set by puzzle size, so two runs write identical bytes.

## Practice-set result

6/10 instances solved (score 600,000) in ~13 s on the kit's practice set; the house baseline (line-guess 1.0.0) scores 200,000 (2/10). The four 60–70 puzzles do not solve in any affordable budget and are capped tight so they cannot eat the wall.
