package game

import (
	"fmt"
	"math/rand/v2"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// landAnswers are what somebody can hear who does something on his land at a wrong moment.
var landAnswers = []error{ErrHasLand, ErrSmallLand, ErrOnlySomeHere, ErrLargestLand, ErrLandGrows, ErrCraneBusy, ErrWorksBusy, ErrPlotTaken, ErrSiteThere, ErrWorkersBusy, ErrHighest, ErrNoSite, ErrNoBuilding, ErrStopFirst, ErrNoStore, ErrEnergyComes}

// actWithLand does one thing with the land of a company on a line.
func (w *world) actWithLand(g *Game, r *rand.Rand, company int64, v LineView, k string, twice int, note func(string, error) bool) {
	ctx := w.t.Context()
	many := func(what string, do func() error) {
		for range twice {
			note(what, do())
		}
	}
	if len(v.Lands) == 0 || len(v.Lands) == 1 && r.IntN(4) == 0 {
		stop := v.Stops[r.IntN(2)].ID
		many("land buy", func() error { _, err := g.BuyLand(ctx, company, v.ID, stop, sim.LandPrice, k); return err })
		return
	}
	l := v.Lands[r.IntN(len(v.Lands))]
	p := l.Places[r.IntN(len(l.Places))]
	switch n := r.IntN(40); {
	case n < 25:
		kind := sim.LandKinds[r.IntN(len(sim.LandKinds))]
		if p.Kind != nil {
			kind = *p.Kind
		} else if p.Place == string(sim.Crane) || p.Place == string(sim.Works) {
			kind = sim.LandKind(p.Place)
		}
		price := kind.Level(min(p.Level+1, 3)).Price
		many("land build", func() error { return g.BuildOnLand(ctx, company, l.ID, p.Place, kind, price, k) })
	case n < 27:
		if grow := l.Size.Terms().Grow; grow != nil {
			many("land grow", func() error { return g.GrowLand(ctx, company, l.ID, grow.Price, k) })
		}
	case n < 28:
		many("land stop", func() error { _, err := g.StopOnLand(ctx, company, l.ID, p.Place, k); return err })
	case n < 30:
		many("land tear down", func() error { _, err := g.TearDownOnLand(ctx, company, l.ID, p.Place, k); return err })
	case n < 31:
		many("land leave", func() error { _, err := g.LeaveLand(ctx, company, l.ID, k); return err })
	case n < 37 && l.Tank != nil:
		amount := min(l.Tank.Room, 100+r.Int64N(9_000))
		many("land energy", func() error { return g.OrderEnergy(ctx, company, l.ID, amount, l.Tank.Offer.Price, k) })
	case n < 38:
		look := catalogue.YardLook{"tree-1": "tree-fir"}
		costs, _ := look.Buy(l.Owned)
		many("land look", func() error { return g.DressLand(ctx, company, l.ID, look, sim.Money(costs)*sim.Euro, k) })
	}
}

// landChecks are what always has to be true for the land of everybody.
func landChecks(g *Game) []struct{ what, sql string } {
	now := fmt.Sprintf("to_timestamp(%d / 1000.0)", g.now().UnixMilli())
	waits := func(kind, land, at string) string {
		return `NOT EXISTS (SELECT FROM game_event e WHERE e.kind = '` + kind + `' AND e.done_at IS NULL AND (e.payload->>'landId')::bigint = ` + land + ` AND (e.payload->>'at')::bigint = (extract(epoch FROM ` + at + `) * 1000)::bigint)`
	}
	return []struct{ what, sql string }{
		{"buildings that are never ready", `SELECT b.land_id || ' ' || b.place FROM line_building b WHERE b.site_until IS NOT NULL AND ` + waits("line_land_ready", "b.land_id", "b.site_until")},
		{"land that grows for ever", `SELECT a.id::text FROM line_land a WHERE a.grows_until IS NOT NULL AND ` + waits("line_land_ready", "a.id", "a.grows_until")},
		{"energy that never comes", `SELECT a.id::text FROM line_land a WHERE a.comes_at IS NOT NULL AND ` + waits("line_energy", "a.id", "a.comes_at")},
		{"sheds to which nobody comes", `SELECT a.id::text FROM line_land a WHERE EXISTS (SELECT FROM line_building b WHERE b.land_id = a.id AND b.kind = 'store' AND b.level > 0) AND (a.orders_at IS NULL OR ` + waits("line_shed", "a.id", "a.orders_at") + `)`},
		{"buildings on land that was given up", `SELECT a.id::text FROM line_land a WHERE a.left_at IS NOT NULL AND (a.tank > 0 OR a.comes_at IS NOT NULL OR a.grows_until IS NOT NULL OR EXISTS (SELECT FROM line_building b WHERE b.land_id = a.id))`},
		{"energy without a store", `SELECT a.id::text FROM line_land a WHERE (a.tank > 0 OR a.tank_value > 0 OR a.comes_at IS NOT NULL) AND NOT EXISTS (SELECT FROM line_building b WHERE b.land_id = a.id AND b.kind = 'tank' AND b.level > 0)`},
		{"own orders that somebody else has", `SELECT o.id::text FROM line_order o WHERE o.own_for IS NOT NULL AND o.company_id <> o.own_for`},
		{"own orders without a shed", `SELECT o.id::text FROM line_order o WHERE o.own_for IS NOT NULL AND o.state = 'open' AND NOT EXISTS (SELECT FROM line_land a JOIN line_building b ON b.land_id = a.id AND b.kind = 'store' AND b.level > 0 WHERE a.company_id = o.own_for AND a.line = o.line AND a.stop = o.from_stop)`},
		{"too many in the works", `SELECT c.company_id || ' ' || c.stop FROM carrier c WHERE c.in_works AND c.busy_until > ` + now + ` GROUP BY c.company_id, c.line, c.stop
			HAVING count(*) > (SELECT coalesce(max(CASE b.level WHEN 3 THEN 2 ELSE 1 END), 0) FROM line_land a JOIN line_building b ON b.land_id = a.id AND b.kind = 'works' AND b.level > 0 WHERE a.company_id = c.company_id AND a.line = c.line AND a.stop = c.stop AND a.left_at IS NULL)`},
		{"land that has paid something else", `SELECT a.id::text FROM line_land a WHERE a.left_at IS NULL AND a.paid <> (SELECT coalesce(-sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.land_id = a.id AND m.kind = 'land')`},
		{"finished buildings without any books", `SELECT a.id::text FROM line_land a JOIN line_building b ON b.land_id = a.id AND b.level > 0 WHERE NOT EXISTS (SELECT FROM yard_books w WHERE w.company_id = a.company_id)`},
	}
}
