#!/usr/bin/env bash
# year.sh WHAT: a year on the lines in the real game. WHAT is LINES-KIND-WHO-SIZE-SEED, such as second-air-splits-1-1.
# LINES is first, second or third, KIND rail, air or river. Three worlds each, from SEED on.
# money-3 compares the third lines with the first ones in the simulation, in 100 worlds.
set -euo pipefail
IFS=- read -r lines kind who size seed <<<"$1"
git rm -rq --cached server docs web && rm -rf server docs web && git checkout -q "$CODE" -- server docs web # some tests read the others, too
echo "=== $1 with $(git log -1 --oneline "$CODE")"
cd server
if [[ $lines == money ]]; then
	LINE_COMPANY=100 LINE_NTH=$kind go test -count=1 -timeout 300m ./internal/sim -run '^TestNewerLinesEarnAsMuch$' -v 2>&1 | grep -v "=== " | tee ../result.txt || true
	grep -q "^--- PASS" ../result.txt
	exit
fi
# tests-game-K is part K of 5 of the tests of the game, tests-rest-0 all others but the long simulations, tests-random-N
# five long random worlds with lines from N on, and same-rail or same-river-HASH plays twice: with the code of HASH and
# with this one, and both have to be equal.
if [[ $lines == tests ]]; then
	case $kind in
	game)
		go test -c -o game.test ./internal/game
		tests=$(cd internal/game && TEST_POSTGRES=none ../../game.test -test.list '^Test' | grep '^Test' | awk -v p="$who" 'NR % 5 == p')
		go test -race -count=1 -timeout 60m ./internal/game -run "^($(paste -sd '|' <<<"$tests"))\$" ;;
	rest)
		test -z "$(gofmt -l .)"
		go vet ./...
		go test -race -count=1 -timeout 60m $(go list ./... | grep -vE '/internal/(sim|game)$')
		skip=$(git show "$CODE:.github/workflows/ci.yml" | sed -n 's/^ *SIMULATIONS: //p')
		go test -count=1 -timeout 60m -skip "$skip" ./internal/sim ;;
	random)
		FIRST=$who SEEDS=5 ROUNDS=400 go test -race -count=1 -timeout 120m ./internal/game -run '^TestLinesAtRandom$' -v | grep -v " INFO \|=== " ;;
	esac
	exit
fi
if [[ $lines == try ]]; then # try-TestName-N-M is one test of the game, with SHIPS=N, M times
	SHIPS=$who go test -count="${size:-1}" -timeout 120m ./internal/game -run "^$kind\$" -v | grep -v " INFO \|=== " | cut -c1-1500
	exit
fi
if [[ $lines == same ]]; then
	export LINE_ONLY=$kind LINE_YEAR=splits LINE_LOOKS=150 LINE_SAME=$PWD/../before.txt
	(git worktree add -q ../before "$who" && cd ../before/server && go test -count=1 -timeout 120m ./internal/game -run '^TestLinesPlayTheSame$' -v | grep -v " INFO \|=== ")
	# With the winds, each trip has one more field, which is null for trains and boats.
	sed -i 's/"ownCrane":null},"crew"/"ownCrane":null,"high":null},"crew"/g' "$LINE_SAME"
	go test -count=1 -timeout 120m ./internal/game -run '^TestLinesPlayTheSame$' -v | grep -v " INFO \|=== " | cut -c1-900
	exit
fi
[[ $lines == second ]] && export LINE_SECOND=1
[[ $lines == third ]] && export LINE_SECOND=3
[[ $lines == fourth ]] && export LINE_SECOND=4 # rail or air, in Finland
export LINE_ONLY=$kind LINE_YEAR=$who-$size LINE_SEED=$seed LINE_WORLDS=3
go test -count=1 -parallel 4 -timeout 300m ./internal/game -run '^TestAYearOnTheLines$' -v 2>&1 | grep -v " INFO \|=== " | cut -c1-900 | tee ../result.txt || true
grep -q "^--- PASS" ../result.txt
