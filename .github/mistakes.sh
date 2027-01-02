#!/usr/bin/env bash
# usage: mistakes.sh PART PARTS, in server/
#
# TestAClosedBorderChangesNothing promises that an old world does not notice the new cities before
# their border opens. This script checks the test itself: it puts one mistake after the other into
# the server, and each of them has to turn the test red. TEST_POSTGRES is the address of a database
# server that is only for tests.

set -uo pipefail
part=$1 parts=$2
g=internal/game

# A name, a file, and what sed changes in exactly one place of it. Most are for the proof above. A
# mistake for another test also has its name, and what it has to say.
mistakes=(
	"85 hours between breakdowns|$g/border.go|s/return sim.BetweenBreakdownsBefore/return sim.BetweenBreakdowns()/"
	"92% for fuel in Poland|$g/prices.go|s/if g.isBeforePoland() {/if false {/"
	"260 EUR from the workshop|$g/prices.go|s/p.yards.isBeforePoland = true/p.yards.isBeforePoland = false/|TestTheYardOfAnOldWorld|the bill is .*, and was 58000"
	"90 minutes until the later look|$g/border.go|s/return 60 \* time.Minute/return lookAfter/"
	"a drought in Bydgoszcz and Warsaw|$g/drought.go|s/return slices.DeleteFunc(slices.Clone(RiverPorts), g.isBehind)/return slices.Clone(RiverPorts)/"
	"a new city is the nearest one of a city|$g/border.go|s/return slices.DeleteFunc(slices.Clone(others), g.isBehind)/return others/"
	"a new city is the nearest one of a stop|$g/stopping.go|s/if len(t.places) > 0 \&\& g.isOpen(id) {/if len(t.places) > 0 {/"
	"old roads get shorter too early|$g/renew.go|s/^\t\t\tisBehind = true$/&\n\t\t\tlevel++/"
	"chance closes stops behind the border|$g/closures.go|s/return slices.DeleteFunc(slices.Clone(forTrucks()), .*/return forTrucks()/"
	"another word in a refusal|$g/booking.go|s/\"one\", \"two\", \"three\"/\"one\", \"both\", \"three\"/"
	"a third next load opens a market|internal/sim/dispatcher.go|s/MarketsAhead = 2/MarketsAhead = 3/|TestTheThirdLoadOpensNoMarket|the third next load shows the loads"
)
for luck in rng own worn used lookout; do # the border has luck of its own, see Config.Gates
	mistakes+=("one more question to the luck g.$luck|$g/border.go|s/^\tl.from, l.goods, l.cities = sim.BorderPay/\tg.$luck.IntN(2)\n&/")
done

dir=$(mktemp -d)
bad=0
for i in "${!mistakes[@]}"; do
	((i % parts == part)) || continue
	IFS='|' read -r name file change test says <<<"${mistakes[i]}"
	echo "== $name"
	sed "$change" "$file" >"$dir/changed.go"
	if [ "$(diff "$file" "$dir/changed.go" | grep -c '^>')" = 0 ]; then
		echo "::error::This mistake changes nothing in $file, so correct the script: $name"
		bad=1
		continue
	fi
	echo "{\"Replace\": {\"$PWD/$file\": \"$dir/changed.go\"}}" >"$dir/overlay.json"
	if ! go test -overlay "$dir/overlay.json" -c -o "$dir/game.test" ./internal/game; then
		echo "::error::The server cannot be built with this mistake: $name"
		bad=1
		continue
	fi
	(cd internal/game && "$dir/game.test" -test.timeout 10m -test.run "^${test:-TestAClosedBorderChangesNothing}\$") >"$dir/log.txt" 2>&1
	grep '_test.go:' "$dir/log.txt" | cut -c1-300 | head -6
	# Another failure, such as a crash, is no proof.
	if ! grep -qE "${says:-or they are different|have done something else|has asked its luck}" "$dir/log.txt"; then
		tail -5 "$dir/log.txt" | cut -c1-300
		echo "::error::The test does not notice this mistake: $name"
		bad=1
	fi
done
rm -r "$dir"
exit $bad
