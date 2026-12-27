package game

import (
	"reflect"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func (w *world) character(city string) sim.Character {
	w.t.Helper()
	c, err := characterOf(w.t.Context(), w.db, city)
	if err != nil {
		w.t.Fatalf("character of %s: %v", city, err)
	}
	return c
}

func (w *world) characters() map[string]sim.Character {
	w.t.Helper()
	rows, err := w.db.Query(w.t.Context(), `SELECT city_id, sends, needs, loads, pay FROM city_character`)
	if err != nil {
		w.t.Fatal(err)
	}
	places, err := pgx.CollectRows(rows, scanPlace)
	if err != nil {
		w.t.Fatal(err)
	}
	all := map[string]sim.Character{}
	for _, p := range places {
		all[p.ID] = p.Character
	}
	return all
}

func (w *world) wantCharacters(want map[string]sim.Character) {
	w.t.Helper()
	if got := w.characters(); !reflect.DeepEqual(got, want) {
		w.t.Errorf("characters = %+v\nwant %+v", got, want)
	}
}

func TestEveryWorldHasItsOwnCharacters(t *testing.T) {
	w := newWorld(t)
	other := &world{t: t, clock: w.clock}
	other.start(testdb.New(t))
	mine := w.characters()
	if len(mine) != len(StartCities) {
		t.Fatalf("%d characters, want one for each of %d cities", len(mine), len(StartCities))
	}
	good := 0
	for _, c := range StartCities {
		is := mine[c.ID]
		if !slices.Equal(is.Sends, c.Sends) || len(is.Needs) <= len(c.Needs) || !slices.Equal(is.Needs[:len(c.Needs)], c.Needs) {
			t.Errorf("%s is %+v, want the flavour %+v and some secret needs", c.Name, is, c.Flavour)
		}
		if is.Loads >= 5 {
			good++
		}
	}
	if good != len(StartCities)/2 {
		t.Errorf("%d cities have many loads, want one half", good)
	}
	if theirs := other.characters(); reflect.DeepEqual(mine, theirs) {
		t.Errorf("two worlds have the same characters: %+v", theirs)
	}
	w.exec(`DELETE FROM freight`) // what waited for the two new companies
	w.process(0)
	w.wantFullMarkets() // the market works with what is stored
}

// Players can read all roads by their numbers. If a city only knew the roads
// that its first loads need, counting them would show how good it is.
func TestRoadsDoNotTellTheCharacter(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM freight; DELETE FROM route_cache`)
	w.process(0)
	for _, c := range StartCities {
		if n := w.count(`SELECT count(*) FROM route_cache WHERE from_city = '` + c.ID + `'`); n != len(StartCities)-1 {
			t.Errorf("%s with %d loads knows %d roads, want all %d", c.Name, w.character(c.ID).Loads, n, len(StartCities)-1)
		}
	}
}

func TestCharactersSurviveARestart(t *testing.T) {
	w := newWorld(t)
	before := w.characters()
	w.start(w.db)
	w.wantCharacters(before)

	// Neither does an update change them, although it may bring other flavours.
	w.exec(`UPDATE city_character SET sends = '{timber}', needs = '{steel}', loads = 1, pay = 0.5 WHERE city_id = 'prague'`)
	before["prague"] = sim.Character{Flavour: sim.Flavour{Sends: []string{"timber"}, Needs: []string{"steel"}}, Loads: 1, Pay: 0.5}
	w.start(w.db)
	w.wantCharacters(before)
}

func TestAddedCitiesGetACharacter(t *testing.T) {
	w := newWorld(t)
	before := w.characters()
	delete(before, "kiel") // as if a new version had just added it
	w.exec(`DELETE FROM city_character WHERE city_id = 'kiel'`)
	w.exec(`INSERT INTO city VALUES ('vienna', 'Vienna', 'AT', 16.37, 48.21)`) // not in the list of this version
	w.start(w.db)
	after := w.characters()
	if len(after) != len(StartCities)+1 || after["kiel"].Loads == 0 || !slices.Equal(after["kiel"].Sends, flavourOf("kiel").Sends) || len(after["vienna"].Sends) == 0 {
		t.Errorf("Kiel is %+v and Vienna is %+v, want a character for each", after["kiel"], after["vienna"])
	}
	kiel, vienna := after["kiel"], after["vienna"]
	before["kiel"], before["vienna"] = kiel, vienna
	w.wantCharacters(before) // the others are as they were

	w.process(0)
	if n := w.open("vienna"); n != vienna.Loads {
		t.Errorf("Vienna has %d offers, want %d", n, vienna.Loads)
	}
}

func TestSomeCitiesChangeTheirCharacter(t *testing.T) {
	w := newWorld(t)
	w.process(0)
	offers := w.count(`SELECT count(*) FROM freight`)
	before := w.characters()
	var changed []string
	change := func(n int) {
		t.Helper()
		if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) (err error) {
			changed, err = w.changeCharacters(t.Context(), tx, n)
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	change(3)
	after := w.characters()
	if len(changed) != 3 || !slices.IsSorted(changed) {
		t.Fatalf("changed = %v, want 3 cities", changed)
	}
	for city, was := range before {
		is := after[city]
		if !slices.Contains(changed, city) {
			if !reflect.DeepEqual(is, was) {
				t.Errorf("%s was %+v and is %+v, although it did not change", city, was, is)
			}
		} else if (is.Loads >= 5) == (was.Loads >= 5) || !slices.Equal(is.Sends, was.Sends) {
			t.Errorf("%s was %+v and is %+v, want a change that players notice, with the same flavour", city, was, is)
		}
	}
	if n := w.count(`SELECT count(*) FROM freight`); n != offers {
		t.Errorf("%d offers, want the %d open ones to stay", n, offers)
	}
	w.start(w.db)
	w.wantCharacters(after)

	w.exec(`DELETE FROM freight`)
	w.clock.advance(day)
	w.process(0)
	w.wantFullMarkets() // of the new characters
	change(0)
	if len(changed) != 0 {
		t.Errorf("changed = %v, want none", changed)
	}
	w.wantCharacters(after)
}
