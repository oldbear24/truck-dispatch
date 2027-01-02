#!/usr/bin/env bash
# measure.sh VERSION [WORLDS]: a balance test with many worlds, for one version of the game. Only for the branch poland-balance.
set -euo pipefail
if [[ $1 == lines-* || $1 == crews-* || $1 == land-* || $1 == all-* ]]; then # the random test of the trains, FIRST-SEEDS worlds: lines-100-10, or crews-100-10 for the branch with the crews
  b=first-lines; [[ $1 == crews-* ]] && b=lines-crew
  if [[ $1 == land-* ]]; then b=lines-land; fi
  if [[ $1 == all-* ]]; then b=together-proof; fi # land, river and closed runways
  git checkout -q "origin/$b" -- server; git log -1 --oneline "origin/$b"
  IFS=- read -r _ FIRST SEEDS <<<"$1"; export FIRST SEEDS ROUNDS=150
  cd server
  go vet ./internal/game
  for try in 1 2 3; do # sometimes the database cannot be downloaded
    go test -timeout 300m ./internal/game -run 'TestLinesAtRandom$' -v 2>&1 | grep -v " INFO \|=== " | tee ../result.txt || true
    grep -q "no version found matching" ../result.txt || break
    sleep 60
  done
  grep -q "^--- PASS" ../result.txt
  exit
fi
if [[ $1 == finland-* ]]; then # the simulation with the cities of one land: finland-sea-growth for Finland, finland-main-growth for all others
  git checkout -q origin/finland -- server docs web/src web/public tools README.md; git log -1 --oneline origin/finland
  IFS=- read -r _ where what <<<"$1"; if [[ $where == sea* ]]; then export LAND=finland; fi
  if [[ $where == sea?* ]]; then # finland-sea103-growth: with another price of fuel there
    sed -i "s/\"FI\": 112/\"FI\": ${where#sea}/" server/internal/sim/fuel.go; grep -q "\"FI\": ${where#sea}}" server/internal/sim/fuel.go
  fi
  if [[ $where == tests ]]; then # finland-tests-0 to -5: all server tests with a database, dealt out in turn. finland-tests-rest: all others
    cd server
    if [[ $what == rest ]]; then go vet ./... && go test -timeout 60m $(go list ./... | grep -v '/internal/sim$\|/internal/game$') 2>&1 | grep -v "no test files\| INFO " | tee ../result.txt; exit "${PIPESTATUS[0]}"; fi
    if [[ $what == sim* ]]; then go test -timeout 300m ./internal/sim -skip '^TestBuildingsPayForThemselves$' 2>&1 | tail -60; exit "${PIPESTATUS[0]}"; fi
    list=$(go test -list '^Test' ./internal/game | grep '^Test' | awk -v n="$what" 'NR % 6 == n' | paste -sd '|')
    go test -timeout 300m ./internal/game -run "^($list)\$" 2>&1 | grep -v " INFO " | tail -150; exit "${PIPESTATUS[0]}"
  fi
  case $what in
  worlds) t='TestDestinationMattersInEveryWorld|TestDestinationMattersInEverySeason' ;;
  growth) t='TestGrowth|TestGrowthToTenTrucks' ;;
  crowd) t='TestCompaniesShareTheWorld' ;;
  fuel) t='TestNobodyNeedsToThinkOfFuel|TestGrowthWithCheapFuel' ;;
  van) t='TestVanIsWorthItAndTheTruckEarnsMore|TestErrandsAreShort|TestEveryModelIsTheBestForSomebody' ;;
  *) exit 1 ;;
  esac
  cd server # a limit that is made for the mainland may fail in Finland, and the numbers are what counts
  go test -timeout 300m ./internal/sim -run "^($t)\$" -v 2>&1 | grep -v "=== " | tee ../result.txt || true
  grep -q "^--- " ../result.txt
  exit
fi
next=first-lines-next
if [[ $1 == split-* ]]; then next=first-lines-split; set -- "${1#split-}" "${@:2}"; fi # with the player who splits orders, and the new river
if [[ $1 == splitold-* ]]; then next=first-lines-split-base; set -- "${1#splitold-}" "${@:2}"; fi # the same without the river
if [[ $1 == active-* ]]; then # a plane of somebody who looks in every half hour, for 14 days: active-1-year-splits-1
  next=first-lines-active; export LINE_ONLY=air LINE_EVERY=30m LINE_LOOKS=672; set -- "seed-${1#active-}" "${@:2}"
fi
if [[ $1 == wet-* ]]; then next=first-lines-wet; set -- "${1#wet-}" "${@:2}"; fi # with the new river and 10 cm more water
if [[ $1 == awake-* ]]; then # train, plane and boat of somebody who looks in every half hour for 16 hours a day, for 14 days: awake-1-year-splits-1
  next=first-lines-awake; export LINE_EVERY=30m LINE_AWAKE=16h LINE_LOOKS=448; set -- "seed-${1#awake-}" "${@:2}"
fi
if [[ $1 == short-* ]]; then # the same 14 days as awake-, for somebody with 5 looks a day: short-1-year-splits-1
  next=first-lines-awake; export LINE_LOOKS=70; set -- "seed-${1#short-}" "${@:2}"
fi
if [[ $1 == many-* ]]; then # many-3-boat-1-year-splits-0: three small boats of one company, in the worlds 1, 2 and 3
  next=three-boats; IFS=- read -r _ LINE_COUNT rest <<<"$1"; export LINE_COUNT; set -- "$rest" "${@:2}"
fi
if [[ $1 == old-* ]]; then next=first-lines-base; set -- "${1#old-}" "${@:2}"; fi # the same without the newest change
if [[ $1 == boat-* ]]; then export LINE_ONLY=river; set -- "seed-${1#boat-}" "${@:2}"; fi
if [[ $1 == seed-* ]]; then # seed-4-year-sensible-1: a year in the worlds 4, 5 and 6
  IFS=- read -r _ LINE_SEED rest <<<"$1"; export LINE_SEED; set -- "$rest" "${@:2}"
fi
if [[ $1 == company-* || $1 == year-* || $1 == when-* ]]; then # what trains, planes and boats do to a whole company (company-WORLDS), and a whole year in the real game (year-1)
  git checkout -q "origin/$next" -- server; git log -1 --oneline "origin/$next"
  cd server
  if [[ $1 == year-* ]]; then
    LINE_WORLDS=3 LINE_YEAR=${1#*-} go test -parallel 4 -timeout 300m ./internal/game -run 'TestAYearOnTheLines$' -v 2>&1 | grep -v " INFO \|=== " | tee ../result.txt || true
  elif [[ $1 == when-* ]]; then # when to buy a train
    LINE_WAYS=${1##*-}; LINE_COMPANY=${1#*-}; export LINE_WAYS LINE_COMPANY=${LINE_COMPANY%-*} # when-2-plane
    go test -timeout 300m ./internal/sim -run 'TestWhenToBuyATrain$' -v 2>&1 | grep -v "=== " | tee ../result.txt || true
  else
    LINE_COMPANY=${1#*-} go test -timeout 300m ./internal/sim -run 'TestCompaniesWithTrainsPlanesAndBoats$' -v 2>&1 | grep -v "=== " | tee ../result.txt || true
  fi
  grep -q "^--- PASS" ../result.txt
  exit
fi
v=$1 worlds=${2:-96}
W=server/internal/game/world.go
without() { for c in "$@"; do grep -q "{City{\"$c\"" $W || exit 1; sed -i "/{City{\"$c\"/,+2d" $W; done; }
breakdowns() { sed -i 's/driveBetweenBreakdowns = 85/driveBetweenBreakdowns = 75/' server/internal/sim/trouble.go; git diff --quiet server/internal/sim/trouble.go && exit 1 || true; }
fuel() { git checkout d0cc68d -- server/internal/sim/fuel.go; }
goods() { python3 .github/goods.py "$1"; git diff --stat server/internal/game/world.go; git diff --quiet server/internal/game/world.go && exit 1 || true; }
fee() { sed -i "s/CancelFee = 50 \* Euro/CancelFee = $1 * Euro/" server/internal/sim/dispatcher.go; git diff --quiet server/internal/sim/dispatcher.go && exit 1 || true; }
all="warsaw lodz poznan gdansk krakow bydgoszcz torun lublin rzeszow bialystok olsztyn"
case $v in empty-opening) git checkout -q origin/opening -- server; v=empty ;; esac
case $v in
fresh-fuel) git checkout -q origin/poland-east -- server ;;
honest) git checkout -q origin/day-plan -- server ;;
chain-*) git checkout -q 65cf302 -- server ;;
esac
case ${v#buildings-} in
fresh-fuel|honest|chain-*) ;;
empty|worlds-*|step24-*|step3-*|step-*|once-*|one-ahead) ;;
fuel-*) sed -i -E "s/\"PL\": [0-9]+/\"PL\": ${v#fuel-}/" server/internal/sim/fuel.go; grep -q "\"PL\": ${v#fuel-}," server/internal/sim/fuel.go ;;
now) ;;
workshop-*) sed -i "s/BuildingLevel{Price: 7_500 \* Euro, Costs: 70 \* Euro, Earns: 240 \* Euro,/BuildingLevel{Price: 7_500 * Euro, Costs: 70 * Euro, Earns: ${v##*-} * Euro,/" server/internal/sim/yard.go; grep -q "Costs: 70 \* Euro, Earns: ${v##*-} \* Euro" server/internal/sim/yard.go; git diff --stat server ;;
old) git checkout -q d0cc68d -- server ;;
none) without $all ;;
none-old-values) without $all; breakdowns; fuel ;;
breakdowns) breakdowns ;;
breakdowns-*) sed -i "s/driveBetweenBreakdowns = 85/driveBetweenBreakdowns = ${v##*-}/" server/internal/sim/trouble.go; grep -q "driveBetweenBreakdowns = ${v##*-} " server/internal/sim/trouble.go ;;
fuel) fuel ;;
west) without poznan bydgoszcz torun ;;
middle) without warsaw lodz ;;
north) without gdansk olsztyn ;;
east) without bialystok lublin ;;
south) without krakow rzeszow ;;
goods-*) goods "${v#goods-}" ;;
fee-*) fee "${v#fee-}" ;;
*) exit 1 ;;
esac
grep -c '{City{"' $W
cd server
case $v in
fresh-fuel) grep -q "wise), 3, 100}" internal/sim/fuel_test.go; sed -i 's/^\tfor seed := range uint64(worlds) {$/\tfor n := range uint64(worlds) {\n\t\tseed := n + 1000 \/\/ worlds that nobody has used yet/' internal/sim/dispatcher_test.go; grep -q "seed := n + 1000" internal/sim/dispatcher_test.go; t=TestNobodyNeedsToThinkOfFuel ;;
honest) python3 ../.github/honest.py; t=TestHonestPlayerGivesBack ;;
chain-*) python3 ../.github/chain.py; t=TestChainsOnlyToLook; export OFTEN=$(cut -d- -f2 <<<"$v") STRICT=$([[ $v == *-strict ]] && echo 1 || echo 0) ;;
worlds-*) cat ../.github/new/fuel_test.go >internal/sim/fuel_test.go; cat ../.github/new/fleet_test.go >internal/sim/fleet_test.go; sed -i "s/{average.with(wise), 3, 80}/{average.with(wise), 3, ${v##*-}}/" internal/sim/fuel_test.go; grep -q "wise), 3, ${v##*-}}" internal/sim/fuel_test.go; t=TestNobodyNeedsToThinkOfFuel ;;
empty) python3 ../.github/empty.py; t=TestNobodyNeedsToThinkOfFuel ;;
fuel-*) sed -i "s/const worlds, days = 40, 28 /const worlds, days = 160, 28 /" internal/sim/fuel_test.go; grep -q "worlds, days = 160, 28" internal/sim/fuel_test.go; t=TestNobodyNeedsToThinkOfFuel ;;
buildings-*) sed -i "s/const trucks, worlds = 3, 2\$/const trucks, worlds = 3, $worlds/" internal/sim/yard_test.go; grep -q "worlds = 3, $worlds" internal/sim/yard_test.go; t='(TestBuildingsPayForThemselves|TestTheRoadIs.*)' ;;
*) case $v in step24-*|step3-*|step-*|once-*|one-ahead) python3 ../.github/rule.py $v ;; esac; sed -i "s/	worlds := 2\$/	worlds := $worlds/" internal/sim/dispatcher_test.go; grep -q "worlds := $worlds" internal/sim/dispatcher_test.go; t=TestNobodyBooksOnlyToLook ;;
esac
go vet ./internal/sim
go test -timeout 300m ./internal/sim -run "$t\$" -v | tee ../result.txt || true
grep -q "^--- " ../result.txt
