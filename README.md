# Nonogram solver — make.fun bounty entry

A nonogram (paint-by-numbers) solver for the make.fun competition
"Build the best nonogram solver, 2 December 2026"
(https://make.fun/bounty/nonogram-solver-01-run-20261202).

`main.ts` (Node 22, no dependencies) reads every puzzle in a set from
`$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` for each.

Method: exact dynamic-programming line solving to a fixed point, probing
at every search node (each unknown cell tried both ways; a contradicting
value is ruled out, cells both trials agree on are fixed), then
depth-first search over single-cell guesses. All decisions are
deterministic — fixed orders and a fixed work budget counted in line
solves, never the wall clock — so two runs write identical bytes.

Practice set (kit `grade-local`, process driver): score 600,000
(6 of 10 instances solved; house baseline line-guess 1.0.0 scores
200,000), slowest execution 19.3 s of the 60 s wall budget.
