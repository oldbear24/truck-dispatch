#!/usr/bin/env bash
# same.sh: plays with the code BEFORE twice, and with the code AFTER once. All three must be equal.
set -euo pipefail
play() {
  git rm -rq --cached server && rm -rf server && git checkout -q "$1" -- server
  echo "=== $2: $(git log -1 --oneline "$1")"
  (cd server && go test -count=1 -timeout 280m ./internal/game -run '^TestLinesPlayTheSame$' -v 2>&1 | grep -v " INFO \|=== " | cut -c1-600 | tee ../result.txt) || true
  grep -q "^--- PASS" result.txt || echo "=== DIFFERENT"
}
play "$BEFORE" "the old code writes down everything"
ls -la "$LINE_SAME"; grep -c . "$LINE_SAME"
play "$BEFORE" "the old code once more, to see if the play is repeatable"
play "$AFTER" "the new code"
