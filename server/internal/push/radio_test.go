package push

import (
	"strings"
	"testing"
)

// A driver who has heard of a weight check asks only when there is another road, and then
// at once. A closed stop is no question at all, so nobody gets a notification.
func TestQuestionsFromTheRadio(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	writes := func(kind, cause string) {
		t.Helper()
		w.exec(`WITH i AS (INSERT INTO incident (trip_id, kind, cause, leg, at_ms, happened_at, hold_ms)
				SELECT id, $3, $4, 0, 60000, $2, 0 FROM trip WHERE truck_id = $1 AND state = 'active' RETURNING id, trip_id)
			INSERT INTO driver_message (company_id, incident_id, truck_id, driver_id, at, until, near, text)
			SELECT k.company_id, i.id, k.id, t.driver_id, $2, $2 + CASE $3 WHEN 'radio' THEN interval '30 minutes' ELSE interval '0' END, 'Nossen', 'Hm.' FROM i JOIN trip t ON t.id = i.trip_id JOIN truck k ON k.id = t.truck_id`,
			p.truck, w.clock.now(), kind, cause)
		w.process()
	}
	p.drive(p.truck, "berlin")
	writes("closed", "power_cut")
	w.want()
	writes("radio", "weight_check")
	w.want() // nobody knows another road yet
	w.exec(`UPDATE incident SET around = '{"road": 5}' WHERE kind = 'radio'`)
	w.process()
	d := w.sent()
	if len(d) != 1 || d[0].Title != "Božena has heard a warning" || !strings.Contains(d[0].Body, "near Nossen") || d[0].Open != "/?messages" || d[0].header.Get("Urgency") != "high" {
		t.Fatalf("got %+v, want one message about the warning", d)
	}
	w.want()

	// Without another road, there is nothing to decide.
	writes("radio", "weight_check")
	w.exec(`UPDATE incident SET around = '{"road": 0}' WHERE around IS NULL`)
	w.process()
	w.want()
}
