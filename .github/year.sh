#!/usr/bin/env bash
# year.sh WHAT: a year on the lines in the real game. WHAT is LINES-KIND-WHO-SIZE-SEED, such as second-air-splits-1-1.
# LINES is first, second or third, KIND rail, air or river. Three worlds each, from SEED on.
# money-3 compares the third lines with the first ones in the simulation, in 100 worlds.
set -euo pipefail
IFS=- read -r lines kind who size seed <<<"$1"
# A ship: sea-WHO-SIZE-SEED-DAY-MODE-COUNT, such as sea-splits-1-1-once-slow-1. DAY is five, twice or once, and MODE slow, usual or fast.
if [[ $lines == sea ]]; then
	IFS=- read -r _ who size seed day mode count <<<"$1"
	export LINE_ONLY=sea LINE_YEAR=$who-$size LINE_SEED=$seed LINE_WORLDS=3 LINE_DAY=$day LINE_MODE=$mode LINE_COUNT=$count
fi
git rm -rq --cached server && rm -rf server && git checkout -q "$CODE" -- server
echo "=== $1 with $(git log -1 --oneline "$CODE")"
cd server
if [[ $lines == money ]]; then
	LINE_COMPANY=100 LINE_NTH=$kind go test -count=1 -timeout 300m ./internal/sim -run '^TestNewerLinesEarnAsMuch$' -v 2>&1 | grep -v "=== " | tee ../result.txt || true
	grep -q "^--- PASS" ../result.txt
	exit
fi
[[ $lines == second ]] && export LINE_SECOND=1
[[ $lines == third ]] && export LINE_SECOND=3
[[ $lines == sea ]] || export LINE_ONLY=$kind LINE_YEAR=$who-$size LINE_SEED=$seed LINE_WORLDS=3
go test -count=1 -parallel 4 -timeout 300m ./internal/game -run '^TestAYearOnTheLines$' -v 2>&1 | grep -v " INFO \|=== " | cut -c1-900 | tee ../result.txt || true
grep -q "^--- PASS" ../result.txt
