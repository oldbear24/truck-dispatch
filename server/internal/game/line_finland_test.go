package game

import (
	"slices"
	"testing"
	"time"
)

// The lines inside Finland open together with it, with their airports, while the server runs.
func TestLinesInsideFinlandOpenWithIt(t *testing.T) {
	w := withCompanies(begin(t, append(slices.Clone(citiesOfFinland), "luebeck", "kiel")))
	w.quiet()
	ctx := t.Context()
	w.exec(`INSERT INTO border (region) VALUES ('finland')`)
	w.exec(`DELETE FROM weather WHERE region IN ('southfinland', 'lakeland', 'ostrobothnia', 'lapland')`)
	w.again(LinesOn)
	w.events()
	ids := func(list []ClosedLine) (ids []string) {
		for _, l := range list {
			if l.OpensWith != "finland" || len(l.Stops) != 2 || l.Stops[0].Name == "" || l.Stops[1].Name == "" || l.Stops[1].At[1] < 60 {
				t.Errorf("closed line %+v", l)
			}
			ids = append(ids, l.ID)
		}
		return ids
	}
	if got := ids(w.ClosedLines()); !slices.Equal(got, []string{"sea-1", "rail-4", "air-4"}) {
		t.Fatalf("closed lines: %v", got)
	}
	open := func() (list []string) {
		lines, err := w.Lines(ctx, w.ours)
		w.ok(err)
		for _, l := range lines {
			list = append(list, l.ID)
		}
		return list
	}
	if got := open(); slices.Contains(got, "rail-4") || slices.Contains(got, "air-4") {
		t.Errorf("open lines: %v", got)
	}
	w.exec(`UPDATE border SET opened_at = $1 WHERE region = 'finland'`, w.clock.now())
	w.ok(w.afterOpening(ctx))
	w.vanRoads()
	w.realRoads()
	w.events()
	if got := open(); len(w.ClosedLines()) != 0 || !slices.Contains(got, "rail-4") || !slices.Contains(got, "air-4") {
		t.Fatalf("open lines: %v, and closed ones: %+v", got, w.ClosedLines())
	}
	for _, id := range []string{"rail-4", "air-4"} {
		if v := w.lineOf(id, w.ours); len(v.Offers) != 2*w.kindOf(id).Orders.Open {
			t.Errorf("%s has %d orders", id, len(v.Offers))
		}
	}
	if v := w.lineOf("rail-4", w.ours); v.GaugeMm == nil || *v.GaugeMm != 1_524 || w.rail(w.ours).GaugeMm != nil {
		t.Errorf("the rails are %v mm wide", v.GaugeMm)
	}
	// The port belongs to a ship and a train, and only the train can have land there.
	if c, err := w.LandCatalogue(ctx, w.ours, "", vuosaari); err != nil || len(c.Sizes) == 0 {
		t.Errorf("land for the train: %+v, %v", c, err)
	}
}

// Rovaniemi and Oulu have only one runway, which is never closed for work. Helsinki has two, and one of them is closed now
// and then.
func TestALonelyRunwayIsNeverClosed(t *testing.T) {
	w := withCompanies(begin(t, citiesOfFinland))
	w.quiet()
	w.ok(w.openLines(t.Context(), LinesOn, "air-4"))
	for range 90 * 2 {
		w.clock.advance(3 * time.Hour) // twelve hours of the game
		w.events()
	}
	if n := w.count(`SELECT count(*) FROM runway_closure WHERE stop <> 'helsinki-airport'`); n != 0 {
		t.Errorf("%d closures are at the other airports", n)
	}
	closed, err := w.readRunways(t.Context(), w.db)
	w.ok(err)
	for _, stop := range []string{"rovaniemi-airport", "oulu-airport"} {
		if r := runwaysAt(stop); len(r) != 1 || closed.at(stop, w.clock.now()) != nil {
			t.Errorf("%s has the runways %+v", stop, r)
		}
	}
	if r := runwaysAt("helsinki-airport"); len(r) != 2 || r[0].ID != "hel-a" {
		t.Errorf("Helsinki has the runways %+v", r)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_runway'`); n == 0 {
		t.Error("no runway was ever closed in Helsinki")
	}
}

// Every model of a plane gets to Rovaniemi and back, also against the strongest wind, with one load at least.
func TestEveryPlaneGetsToRovaniemi(t *testing.T) {
	l := allLines[slices.IndexFunc(allLines, func(l line) bool { return l.id == "air-4" })]
	for _, m := range append(slices.Clone(l.kind.Models), l.kind.Old()) {
		a := *l.kind.With(m.ID).Air
		a.Kmh -= 70 // hardly ever more, on a way from the south to the north
		way, reserve := a.Fuel(float64(l.way.Meters), straight(l.position(l.stops[1]), l.position(l.alternate.ID)), 1.1)
		if room := a.Most(0.6, 0); way+reserve > min(a.TankKg, room) {
			t.Errorf("%s needs %d kg, its tank takes %d, and with a load of 600 kg there is room for %d", m.ID, way+reserve, a.TankKg, room)
		} else {
			t.Logf("%s needs %d kg of %d, and could take %d with a load of 600 kg", m.ID, way+reserve, a.TankKg, room)
		}
	}
}
