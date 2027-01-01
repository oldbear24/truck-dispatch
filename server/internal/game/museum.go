package game

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A museum in the yard, see the package sim. A vehicle on one of its stands does not drive,
// needs nobody and wears nothing. It is in the city of the yard, and can come out at any time.
// What visitors pay is a part of the bill for all buildings, and counts by the millisecond.
//
// Nobody can get stuck: somebody who puts a truck in has another one that drives, and for the
// one from the family, two.

var (
	ErrInMuseum = errors.New("it stands in the museum, so take it out first")
	ErrNoMuseum = errors.New("there is no museum in this yard")
	errStands   = Invalid("choose your own vehicles for the stands, each one once")
)

// CannotShow says why a vehicle cannot go into the museum now.
type CannotShow string

func (c CannotShow) Error() string { return string(c) }

const (
	onTheRoad    CannotShow = "It is on the road"
	hasNextLoad  CannotShow = "It has a next load"
	inOtherCity  CannotShow = "It stands in another city, so drive it here first"
	inOtherOne   CannotShow = "It stands in another museum of yours"
	needsAnother CannotShow = "You need another truck that drives"
	needsTwo     CannotShow = "You need two other trucks that drive before she can rest"
)

// guest is a vehicle on a stand, with what visitors see of it.
type guest struct {
	Stand       int            `json:"stand"`
	ID          int64          `json:"id"`
	Name        string         `json:"name"`
	Type        string         `json:"type"`
	Model       string         `json:"model"`
	Look        catalogue.Look `json:"look"`
	Plate       *Plate         `json:"plate"`
	IsInherited bool           `json:"isInherited"`
	Meters      int64          `json:"meters"`
	Years       int            `json:"years"`
}

// guestOf is a subquery for truck k as a guest on some stand.
func guestOf(stand string) string {
	return `json_build_object('stand', ` + stand + `, 'id', k.id, 'name', k.name, 'type', k.type, 'model', k.model, 'look', k.look, 'plate', ` + plateFor(PlateOfTruck, "k.id") + `, 'isInherited', k.is_inherited, 'meters', k.meters, 'years', k.before_years)`
}

// guestsOf is one for all guests of building b.
var guestsOf = `(SELECT json_agg(` + guestOf("s.stand") + ` ORDER BY s.stand) FROM museum_stand s JOIN truck k ON k.id = s.truck_id WHERE s.yard_id = b.yard_id AND s.plot = b.plot)`

func (x guest) adds() (sim.Money, []string) {
	return sim.Exhibit{Model: sim.ModelByID(x.Model), IsFirst: x.IsInherited, Meters: x.Meters, Years: x.Years}.Adds()
}

// tickets is what the visitors of a building pay between two bills.
func (b building) tickets() sim.Money {
	adds := make([]sim.Money, len(b.Guests))
	for i, x := range b.Guests {
		adds[i], _ = x.adds()
	}
	return b.terms().Tickets(adds)
}

// GuestView is a vehicle on a stand as everybody sees it.
type GuestView struct {
	ID    int64          `json:"id"`
	Name  string         `json:"name"`
	Type  string         `json:"type"`
	Model string         `json:"model"`
	Look  catalogue.Look `json:"look"`
	Plate *Plate         `json:"plate"`
}

// guestViews has one for each stand, or null for a free one. It is nil for other buildings.
func (b building) guestViews() []*GuestView {
	if b.terms().Stands == 0 {
		return nil
	}
	list := make([]*GuestView, b.terms().Stands)
	for _, x := range b.Guests {
		list[x.Stand-1] = &GuestView{x.ID, x.Name, x.Type, x.Model, x.Look.Whole(), x.Plate}
	}
	return list
}

// ExhibitView is an own vehicle, with what visitors pay to see it.
type ExhibitView struct {
	GuestView
	Adds    sim.Money `json:"adds"`    // for each visitor, on top of the entrance
	Because []string  `json:"because"` // the most important reason first
	Why     *string   `json:"why"`     // why it cannot go in now, null if it can
}

// MuseumView is a museum with everything that could stand there.
type MuseumView struct {
	Stands   []*int64      `json:"stands"` // vehicles in their order, null for a free stand
	Exhibits []ExhibitView `json:"exhibits"`
	Entrance sim.Money     `json:"entrance"`
	Visitors int           `json:"visitors"` // in a game day
	Costs    sim.Money     `json:"costs"`    // of the building, with every bill
	BillDays int           `json:"billDays"` // from one bill to the next
}

// museumIn returns the finished museum of a yard.
func (y *yard) museumIn() *building {
	i := slices.IndexFunc(y.buildings, func(b building) bool { return b.Kind == sim.Museum && b.Level > 0 })
	if i < 0 {
		return nil
	}
	return &y.buildings[i]
}

// candidate is a vehicle that could stand in the museum of a yard.
type candidate struct {
	guest
	onTrip, isBooked bool
	city             *string
	yard             *int64 // of the museum where it is now
}

func (g *Game) candidates(ctx context.Context, q querier, companyID int64) ([]candidate, error) {
	rows, err := q.Query(ctx, `SELECT `+guestOf("0")+`, k.city_id IS NULL, EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting'), k.city_id, (SELECT s.yard_id FROM museum_stand s WHERE s.truck_id = k.id)
		FROM truck k WHERE k.company_id = $1 AND k.gone_at IS NULL AND NOT EXISTS (SELECT FROM lease l WHERE l.truck_id = k.id) ORDER BY k.number`, companyID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (c candidate, err error) {
		err = row.Scan(&c.guest, &c.onTrip, &c.isBooked, &c.city, &c.yard)
		return c, err
	})
}

// whyNot says why a vehicle cannot go into the museum of a yard, or nothing. Others are the
// trucks of the company that still drive without it, also the leased ones.
func (c candidate) whyNot(y *yard, others int) error {
	switch {
	case c.yard != nil && *c.yard != y.id:
		return inOtherOne
	case c.yard != nil:
		return nil
	case c.onTrip:
		return onTheRoad
	case c.isBooked:
		return hasNextLoad
	case *c.city != y.city:
		return inOtherCity
	}
	return c.stuck(others)
}

func (c candidate) stuck(others int) error {
	switch {
	case c.Type != sim.Truck.ID:
		return nil
	case c.IsInherited && others < 2:
		return needsTwo
	case others < 1:
		return needsAnother
	}
	return nil
}

// drives counts the trucks of a company that are in no museum.
func drives(ctx context.Context, q querier, companyID int64) (n int, err error) {
	err = q.QueryRow(ctx, `SELECT count(*) FROM truck k WHERE k.company_id = $1 AND k.type = $2 AND k.gone_at IS NULL AND NOT EXISTS (SELECT FROM museum_stand s WHERE s.truck_id = k.id)`, companyID, sim.Truck.ID).Scan(&n)
	return n, err
}

// Museum returns the museum of a yard.
func (g *Game) Museum(ctx context.Context, companyID, yardID int64) (v MuseumView, err error) {
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		yards, err := yardsOf(ctx, tx, companyID)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == yardID })
		if i < 0 {
			return fmt.Errorf("yard: %w", ErrNotFound)
		}
		b := yards[i].museumIn()
		if b == nil {
			return ErrNoMuseum
		}
		all, err := g.candidates(ctx, tx, companyID)
		if err != nil {
			return err
		}
		others, err := drives(ctx, tx, companyID)
		if err != nil {
			return err
		}
		percent := g.yardPrices()
		earns := func(m sim.Money) sim.Money { return m * sim.Money(percent.earnings) / 100 }
		v = MuseumView{Stands: make([]*int64, b.terms().Stands), Exhibits: []ExhibitView{}, Entrance: earns(sim.MuseumEntrance), Costs: b.terms().Costs * sim.Money(percent.costs) / 100, BillDays: sim.YardBillDays}
		var adds []sim.Money
		for _, x := range b.Guests {
			v.Stands[x.Stand-1] = &x.ID
			a, _ := x.adds()
			adds = append(adds, a)
		}
		v.Visitors = b.terms().VisitorsFor(adds)
		for _, c := range all {
			x := ExhibitView{GuestView: GuestView{c.ID, c.Name, c.Type, c.Model, c.Look.Whole(), c.Plate}}
			x.Adds, x.Because = c.adds()
			x.Adds = earns(x.Adds)
			if no := c.whyNot(yards[i], others-1); no != nil {
				x.Why = new(no.Error())
			}
			v.Exhibits = append(v.Exhibits, x)
		}
		return nil
	})
	return v, err
}

// comeOut puts the normal trailer that belongs to a truck behind it again, if it still stands
// in that city and nobody else is going to take it. The caller has locked the trailers.
func comeOut(ctx context.Context, tx pgx.Tx, truckID int64, city string) error {
	_, err := tx.Exec(ctx, `UPDATE trailer r SET truck_id = $1, city_id = NULL WHERE r.comes_with = $1 AND r.city_id = $2 AND r.gone_at IS NULL AND `+freeTrailer, truckID, city)
	return err
}

// allComeOut is for a museum that somebody is going to tear down, or for a whole yard with
// plot 0. It returns the vehicles.
func allComeOut(ctx context.Context, tx pgx.Tx, companyID, yardID int64, plot int) ([]int64, error) {
	var city string
	var trucks []int64
	if err := tx.QueryRow(ctx, `SELECT y.city_id, (SELECT array_agg(s.truck_id ORDER BY s.truck_id) FROM museum_stand s WHERE s.yard_id = y.id AND $3 IN (0, s.plot)) FROM yard y WHERE y.id = $2 AND y.company_id = $1`, companyID, yardID, plot).Scan(&city, &trucks); err != nil {
		return nil, missing("yard", err)
	}
	if len(trucks) == 0 {
		return nil, nil
	}
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return nil, err
	}
	for _, id := range trucks {
		if err := comeOut(ctx, tx, id, city); err != nil {
			return nil, err
		}
	}
	return trucks, nil
}

// SetStands decides who stands where in the museum of a yard. It is free, and happens at once:
// the driver of a vehicle gets out, and its trailer stays in the city. The normal one that
// belongs to a truck is behind it again when it comes out, if it is still free there.
func (g *Game) SetStands(ctx context.Context, companyID, yardID int64, stands []*int64, key string) (MuseumView, error) {
	var changed []int64
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "museum", "yard": yardID, "stands": stands}, func(tx pgx.Tx) (int64, error) {
		var city string
		if err := tx.QueryRow(ctx, `SELECT city_id FROM yard WHERE id = $1 AND company_id = $2 AND left_at IS NULL`, yardID, companyID).Scan(&city); err != nil {
			return 0, missing("yard", err)
		}
		all, err := g.candidates(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		others, err := drives(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		// With the fleet locked, no vehicle comes or goes, and none gets a trip. So the locks
		// of the trucks are only for what happens by itself, and those come in their order.
		wanted := map[int64]*candidate{}
		for _, id := range stands {
			if id == nil {
				continue
			}
			i := slices.IndexFunc(all, func(c candidate) bool { return c.ID == *id })
			if i < 0 || wanted[*id] != nil {
				return 0, errStands
			}
			wanted[*id] = &all[i]
		}
		y := &yard{id: yardID, city: city}
		var in, out, stay []candidate
		for _, c := range all {
			isIn := c.yard != nil && *c.yard == yardID
			switch {
			case wanted[c.ID] != nil && isIn:
				stay = append(stay, c)
			case wanted[c.ID] != nil && !isIn:
				if in = append(in, c); c.Type == sim.Truck.ID {
					others--
				}
			case wanted[c.ID] == nil && isIn:
				if out = append(out, c); c.Type == sim.Truck.ID {
					others++
				}
			}
		}
		slices.SortFunc(in, func(a, b candidate) int { return int(a.ID - b.ID) })
		slices.SortFunc(out, func(a, b candidate) int { return int(a.ID - b.ID) })
		// An admin can have moved one of them a moment ago, so only what is read with its lock counts.
		at := map[int64]whereabouts{}
		both := slices.Concat(in, out, stay)
		slices.SortFunc(both, func(a, b candidate) int { return int(a.ID - b.ID) })
		for _, c := range both {
			w, err := locate(ctx, tx, companyID, c.ID)
			if err != nil {
				return 0, err
			}
			at[c.ID] = w
		}
		for _, c := range stay {
			if !at[c.ID].isShown {
				return 0, inOtherCity
			}
			// A guest that stands in another city is from version 0.20.1 or before, where this
			// moment was missed. It stays until the company takes it out.
		}
		for _, c := range in {
			w := at[c.ID]
			if w.onTrip || w.stop != nil {
				return 0, onTheRoad
			}
			c.city = &w.city
			if no := c.whyNot(y, others); no != nil {
				return 0, no
			}
			if err := getOut(ctx, tx, c.ID, w); err != nil {
				return 0, err
			}
			changed = append(changed, c.ID)
		}
		if len(in)+len(out) > 0 {
			if err := lockTrailers(ctx, tx, companyID); err != nil {
				return 0, err
			}
		}
		for _, c := range in {
			if err := leaveTrailer(ctx, tx, c.ID); err != nil {
				return 0, err
			}
		}
		for _, c := range out {
			if err := comeOut(ctx, tx, c.ID, at[c.ID].city); err != nil {
				return 0, err
			}
			changed = append(changed, c.ID)
		}
		return g.lockedYards(ctx, tx, companyID, inOne(yardID, func(tx pgx.Tx, y *yard) (int64, error) {
			b := y.museumIn()
			if b == nil {
				return 0, ErrNoMuseum
			}
			if len(stands) != b.terms().Stands {
				return 0, errStands
			}
			if _, err := tx.Exec(ctx, `DELETE FROM museum_stand WHERE yard_id = $1 AND plot = $2`, y.id, b.Plot); err != nil {
				return 0, err
			}
			for i, id := range stands {
				if id == nil {
					continue
				}
				if _, err := tx.Exec(ctx, `INSERT INTO museum_stand (yard_id, plot, stand, truck_id, since) VALUES ($1, $2, $3, $4, $5)`, y.id, b.Plot, i+1, *id, g.now()); err != nil {
					return 0, err
				}
				if err := dogStays(ctx, tx, *id); err != nil {
					return 0, err
				}
			}
			return 0, nil
		}))
	})
	if err != nil {
		return MuseumView{}, err
	}
	g.yardsChanged(ctx, companyID)
	for _, id := range changed {
		g.OnTruckChange(id)
	}
	return g.Museum(ctx, companyID, yardID)
}
