#!/bin/bash
# arms.sh <reps> <"models"> <docs or -> <arm>...   runs and grades the arms
cd "$(dirname "$0")/../.."
reps=$1; models=$2; docs=$3; shift 3
d=(); [ "$docs" != - ] && d=(--docs "$docs")
for m in $models; do for a in "$@"; do
  src=tests/tmp/evals/src/$a; [ -d "$src" ] || src=src
  ../kirby-copilot/node_modules/.bin/jiti tests/evals/run.ts --name "$a" --src "$src" --model "$m" --reps "$reps" "${d[@]}" 2>&1 | tail -3 &
done; done; wait
for m in $models; do uv run tests/evals/grade.py "$@" --model "${m#*:}" -v > "tests/tmp/evals/report-$1-${m#*:}.txt" 2>&1 & done; wait
for m in $models; do echo "#### $m"; grep -E "^===|^SUM|failed|Error" "tests/tmp/evals/report-$1-${m#*:}.txt" | cut -c1-200; done
