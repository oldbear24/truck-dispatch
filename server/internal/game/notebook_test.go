package game

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) notebook(company int64) []CityNotes {
	w.t.Helper()
	notes, err := w.Notebook(w.t.Context(), company)
	if err != nil || notes == nil {
		w.t.Fatalf("notebook = %v, %v, want a list", notes, err)
	}
	return notes
}

func (w *world) wantNotes(company int64, want ...string) {
	w.t.Helper()
	notes := w.notebook(company)
	if len(notes) != len(want) {
		w.t.Fatalf("notebook = %+v, want %d cities", notes, len(want))
	}
	for i, n := range notes {
		if got, _ := json.Marshal(n); string(got) != want[i] {
			w.t.Errorf("notes = %s\nwant    %s", got, want[i])
		}
	}
}

// visit sends our truck empty to a city and returns when it arrived.
func (w *world) visit(city string) int64 {
	w.t.Helper()
	key := fmt.Sprintf("00000000-0000-4000-8000-%012d", w.count(`SELECT count(*) FROM trip`))
	if err := w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, To: city}, key); err != nil {
		w.t.Fatal(err)
	}
	w.arrive()
	w.wantIn(city)
	return w.clock.now().UnixMilli()
}

func TestNotebookRemembersOwnVisits(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`DELETE FROM city_visit`)
	w.wantNotes(w.ours)

	// All roads are 650 km long. Berlin has 1 load on the first visit, then 2.
	w.offer("berlin", "kiel", 650*sim.Euro, 20*day, 25*day)
	w.offer("berlin", "kiel", 6_500*sim.Euro, 0, 25*day)        // has expired
	w.offer("prague", "berlin", 6_500*sim.Euro, 20*day, 25*day) // is elsewhere
	w.visit("berlin")
	paper := w.offer("berlin", "kiel", 975*sim.Euro, 20*day, 25*day)
	w.exec(`UPDATE freight SET cargo = 'paper' WHERE id = $1`, paper)
	// What only a special trailer can take, and what is too heavy, pays more. That says
	// nothing about the city for everybody else.
	w.exec(`UPDATE freight SET reward = 9000000 WHERE id = $1`, w.need(sim.Tipper, "berlin", "kiel", 28))
	w.exec(`UPDATE freight SET reward = 9000000 WHERE id = $1`, w.need(sim.Curtain, "berlin", "kiel", 28))
	w.visit("dresden")
	w.visit("berlin")
	w.need(sim.Reefer, "berlin", "kiel", 20)
	w.need(sim.Reefer, "berlin", "kiel", 20)
	dresden := w.visit("dresden")
	berlin := w.visit("berlin")
	want := []string{
		fmt.Sprintf(`{"city":"berlin","visits":3,"lastVisitAt":%d,"loadsFrom":1,"loadsTo":2,"averagePay":120,"bestPay":150,"topCargo":"steel","trailers":[{"kind":"tipper","visits":2},{"kind":"reefer","visits":1}]}`, berlin),
		fmt.Sprintf(`{"city":"dresden","visits":2,"lastVisitAt":%d,"loadsFrom":0,"loadsTo":0,"averagePay":null,"bestPay":null,"topCargo":null,"trailers":[]}`, dresden),
	}
	w.wantNotes(w.ours, want...)
	w.wantNotes(w.rival) // others learn nothing from it

	// The notes keep what was seen, whatever happens in the city later.
	w.exec(`DELETE FROM freight`)
	w.offer("berlin", "kiel", 6_500*sim.Euro, 20*day, 25*day)
	w.wantNotes(w.ours, want...)
}

func TestNotebookStartsAtHome(t *testing.T) {
	w := newWorld(t)
	for company, city := range map[int64]string{w.ours: "prague", w.rival: "hamburg"} {
		n := w.notebook(company)
		if len(n) != 1 || n[0].City != city || n[0].Visits != 1 || n[0].LastVisitAt != w.clock.now().UnixMilli() ||
			n[0].LoadsFrom != w.open(city) || n[0].AveragePay == nil || *n[0].BestPay < *n[0].AveragePay {
			t.Errorf("notebook = %+v, want the loads in %s", n, city)
		}
	}
}

func TestEveryArrivalCountsOnce(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.offer("hamburg", "berlin", 650*sim.Euro, 20*day, 25*day)
	next := w.offer("hamburg", "kiel", 1_300*sim.Euro, 20*day, 25*day)
	w.dispatch(keyA)
	w.book(next, keyB)
	w.wantVisits("prague 1")
	w.arrive() // and goes on to Kiel at once
	w.wantTrip("kiel")
	w.wantVisits("hamburg 1", "prague 1")
	if n := w.notebook(w.ours)[0]; n.LoadsTo != 1 || *n.BestPay != 100 {
		t.Errorf("notes = %+v, want only the load that is still open", n)
	}
	w.arrive()
	w.wantVisits("kiel 1", "hamburg 1", "prague 1")
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantVisits("kiel 1", "hamburg 1", "prague 1")
}

func (w *world) wantVisits(want ...string) {
	w.t.Helper()
	var got []string
	for _, n := range w.notebook(w.ours) {
		got = append(got, fmt.Sprint(n.City, " ", n.Visits))
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		w.t.Errorf("visits = %v, want %v", got, want)
	}
}

// After a long downtime everything has expired. The truck, which arrived before
// the next market tick was due, must not note an empty city.
func TestArrivalAfterDowntimeFindsAMarket(t *testing.T) {
	w := newWorld(t)
	w.process(0)
	w.dispatch(keyA)
	w.exec(`UPDATE game_event SET run_at = $1 WHERE kind = 'market_tick' AND done_at IS NULL`, time.UnixMilli(w.truck().Trip.ArrivesAt).Add(time.Minute))
	w.clock.advance(10 * day)
	w.start(w.db)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if n, want := w.notebook(w.ours)[0], w.character("hamburg").Loads; n.City != "hamburg" || n.LoadsFrom != want {
		t.Errorf("notes = %+v, want the %d loads of a full market", n, want)
	}
}

// The server was down during the arrival. The visit has the planned time, but
// the offers of the market as it is now.
func TestLateArrivalSeesTheMarketOfNow(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA)
	arrival := w.truck().Trip.ArrivesAt
	w.offer("hamburg", "kiel", 6_500*sim.Euro, day, 25*day) // open on arrival, but not any more
	w.clock.advance(3 * day)
	w.start(w.db)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
	w.offer("hamburg", "kiel", 650*sim.Euro, day, 25*day)
	w.offer("hamburg", "kiel", 650*sim.Euro, day, 25*day)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if n := w.notebook(w.ours)[0]; n.City != "hamburg" || n.LastVisitAt != arrival || n.LoadsFrom != 2 || *n.BestPay != 100 {
		t.Errorf("notes = %+v, want the two offers of now and the arrival at %d", n, arrival)
	}
}
