#!/usr/bin/env bash
# year.sh WHAT: a year on the lines in the real game. WHAT is LINES-KIND-WHO-SIZE-SEED, such as second-air-splits-1-1.
# LINES is first or second, KIND rail, air or river. Three worlds each, from SEED on.
set -euo pipefail
IFS=- read -r lines kind who size seed <<<"$1"
git rm -rq --cached server && rm -rf server && git checkout -q "$CODE" -- server
echo "=== $1 with $(git log -1 --oneline "$CODE")"
[[ $lines == second ]] && export LINE_SECOND=1
export LINE_ONLY=$kind LINE_YEAR=$who-$size LINE_SEED=$seed LINE_WORLDS=3
cd server
go test -count=1 -parallel 4 -timeout 300m ./internal/game -run '^TestAYearOnTheLines$' -v 2>&1 | grep -v " INFO \|=== " | cut -c1-900 | tee ../result.txt || true
grep -q "^--- PASS" ../result.txt
