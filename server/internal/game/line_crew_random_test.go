package game

import (
	"context"
	"math/rand/v2"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var crewAnswers = []error{ErrCrewOnTrip, ErrCrewAway, ErrManyCrew, ErrCrewWaiting, ErrPupil, ErrNotForSeat, ErrStaysTruck, ErrApplicant, ErrManyDrivers, ErrDriverBusy, ErrInMuseum}

// actWithCrew does something about the people on trains, planes and boats, for TestLinesAtRandom.
func (w *world) actWithCrew(g *Game, r *rand.Rand, company int64, lines []LineView, k string, twice int, note func(what string, err error) bool) {
	ctx := w.t.Context()
	v, err := g.Crew(ctx, company)
	if !note("crew", err) {
		return
	}
	l := lines[r.IntN(len(lines))]
	for range 5 { // rather one with a carrier
		if len(l.Carriers) == 0 {
			l = lines[r.IntN(len(lines))]
		}
	}
	switch n := r.IntN(100); {
	case n < 20:
		a := v.Adverts[r.IntN(len(v.Adverts))]
		for range twice {
			note("crew advert", g.AdvertiseCrew(ctx, company, a.Role, a.Price, k))
		}
	case n < 45 && len(v.Applicants) > 0:
		a := v.Applicants[r.IntN(len(v.Applicants))]
		for range twice {
			_, err := g.HireCrew(ctx, company, a.ID, k)
			note("crew hire", err)
		}
	case n < 80 && len(v.Members) > 0 && len(l.Carriers) > 0:
		c, m := l.Carriers[r.IntN(len(l.Carriers))], v.Members[r.IntN(len(v.Members))]
		for range 8 { // rather somebody who fits
			for _, s := range c.Crew {
				if s.Role == m.Role {
					for range twice {
						note("crew seat", g.SetCrew(ctx, company, c.ID, s.Seat, &m.ID, k))
					}
					return
				}
			}
			m = v.Members[r.IntN(len(v.Members))]
		}
		note("crew seat of another", g.SetCrew(ctx, company, c.ID, c.Crew[0].Seat, &m.ID, k))
	case n < 84 && len(l.Carriers) > 0:
		c := l.Carriers[r.IntN(len(l.Carriers))]
		note("crew gets out", g.SetCrew(ctx, company, c.ID, c.Crew[r.IntN(len(c.Crew))].Seat, nil, k))
	case n < 88 && len(v.Members) > 0:
		note("crew dismiss", g.DismissCrew(ctx, company, v.Members[r.IntN(len(v.Members))].ID, k))
	case n < 92 && len(v.Messages) > 0:
		note("crew read", g.ReadCrewMessages(ctx, company, v.Messages[r.IntN(len(v.Messages))].ID))
	case len(v.School) > 0:
		people, err := g.People(ctx, company)
		if !note("people", err) {
			return
		}
		s, d := v.School[r.IntN(len(v.School))], people.Drivers[r.IntN(len(people.Drivers))]
		for _, x := range lines {
			if x.ID != s.Line || len(x.Carriers) == 0 {
				continue
			}
			price := s.Price
			for _, id := range s.Licensed {
				if id == d.ID {
					price = 0
				}
			}
			c := x.Carriers[r.IntN(len(x.Carriers))]
			for range twice {
				_, err := g.Learn(ctx, company, d.ID, s.Role, c.ID, price, k)
				note("crew learns", err)
			}
		}
	}
}

// wantCrewFits checks that everybody is at one place, and is paid as it was said.
func (w *world) wantCrewFits(ctx context.Context) {
	w.t.Helper()
	for _, x := range []struct{ what, sql string }{
		{"people on a carrier of another company", `SELECT p.id::text FROM crew_member p JOIN carrier c ON c.id = p.carrier_id WHERE c.company_id <> p.company_id`},
		{"people in a wrong seat", `SELECT p.id::text FROM crew_member p JOIN carrier c ON c.id = p.carrier_id WHERE (p.seat = 'pupil') <> (p.lessons IS NOT NULL)
			OR p.seat <> 'pupil' AND (p.role, rtrim(p.seat, '12'), rtrim(c.line, '-1234')) NOT IN (('engineDriver', 'driver', 'rail'), ('captain', 'captain', 'air'), ('firstOfficer', 'firstOfficer', 'air'), ('skipper', 'skipper', 'river'), ('deckhand', 'deckhand', 'river'), ('master', 'master', 'sea'), ('mate', 'mate', 'sea'), ('shipEngineer', 'shipEngineer', 'sea'), ('sailor', 'sailor', 'sea'))`},
		{"people who are on a trip and not on its carrier", `SELECT p.id::text FROM carrier_trip_crew x JOIN carrier_trip t ON t.id = x.trip_id JOIN crew_member p ON p.id = x.member_id WHERE t.state IN ('planned', 'underway') AND (p.carrier_id IS DISTINCT FROM t.carrier_id OR p.seat <> x.seat)`},
		{"people who have made another number of trips", `SELECT p.id::text FROM crew_member p WHERE p.trips <> (SELECT count(*) FROM carrier_trip_crew x JOIN carrier_trip t ON t.id = x.trip_id WHERE x.member_id = p.id AND t.state = 'done')`},
		{"people who drive a truck, too", `SELECT p.id::text FROM crew_member p JOIN driver d ON d.id = p.was_driver WHERE (p.left_at IS NULL) = (d.left_at IS NULL) AND d.can_leave AND NOT EXISTS (SELECT FROM crew_member o WHERE o.was_driver = d.id AND o.id <> p.id)`},
		{"truck drivers who are on a truck and have left", `SELECT d.id::text FROM driver d JOIN truck k ON k.driver_id = d.id WHERE d.left_at IS NOT NULL`},
		{"trips without a full crew", `SELECT t.id::text FROM carrier_trip t WHERE (SELECT count(*) FROM carrier_trip_crew x WHERE x.trip_id = t.id AND x.seat <> 'pupil') <> CASE WHEN t.carrier_id IN (SELECT id FROM carrier WHERE line LIKE 'river%') AND NOT t.at_anchor THEN 4 WHEN t.carrier_id IN (SELECT id FROM carrier WHERE model = 'sea_0') THEN 3 WHEN t.carrier_id IN (SELECT id FROM carrier WHERE line LIKE 'sea%') THEN 5 ELSE 2 END`},
		// A trip of a boat costs the same for any length, but its people are paid by the hour. A usual one takes 27
		// hours, and then they are in its price, for each model. The longest one that exists takes 84 hours, and
		// costs 38% of its crew, see TestTheLongestTripOfABoat. Until 1 January 2027, this was a half, because
		// each trip cost more.
		{"trips that cost less than a third of their crew", `SELECT concat_ws(' ', t.id, t.from_stop, t.mode, 'costs', t.cost, 'energy', t.energy_cost, 'drive', t.drive_ms, 'crew', (SELECT string_agg(x.seat || ' ' || x.price, ', ') FROM carrier_trip_crew x WHERE x.trip_id = t.id)) FROM carrier_trip t
			WHERE 3 * t.cost <= (SELECT coalesce(sum(x.price), 0) FROM carrier_trip_crew x WHERE x.trip_id = t.id)`},
		{"messages from hired people, or from another time", `SELECT m.id::text FROM crew_message m JOIN carrier_trip t ON t.id = m.trip_id WHERE m.at < t.departs_at OR m.at > t.arrives_at OR NOT EXISTS (SELECT FROM carrier_trip_crew x WHERE x.trip_id = t.id AND x.member_id = m.member_id)`},
		{"schools that cost something else", `SELECT m.id::text FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'school' AND e.amount NOT IN (-150000, -90000, -70000)`},
		{"schools that were paid twice or not", `SELECT p.company_id::text FROM crew_member p WHERE p.was_driver IS NOT NULL GROUP BY p.company_id HAVING count(*) <> (SELECT count(*) FROM money_transaction m WHERE m.kind = 'school' AND m.company_id = p.company_id)`},
	} {
		rows, err := w.db.Query(ctx, x.sql)
		must(w.t, err)
		list, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(w.t, err)
		if len(list) > 0 {
			w.t.Errorf("%d %s: %.400v", len(list), x.what, list)
		}
	}
	// Nobody begins with more work behind them than the rules allow.
	rows, err := w.db.Query(ctx, `SELECT `+crewRow+` FROM crew_member p`)
	must(w.t, err)
	people, err := pgx.CollectRows(rows, pgx.RowToStructByPos[crewMember])
	must(w.t, err)
	for _, p := range people {
		for _, k := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat, sim.Ship} {
			if c := k.Crew(); c.Has(p.Role) && (c.Most == 0 && p.WorkedMs != 0 || c.Most > 0 && ms(p.WorkedMs) > 3*c.Most) {
				w.t.Errorf("%s %d has worked for %v", p.Role, p.ID, ms(p.WorkedMs))
			}
		}
	}
}
