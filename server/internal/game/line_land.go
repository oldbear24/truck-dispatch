package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The land of a company at the stops of the lines, see the package sim. It works as a yard does, with the same
// rules for building, stopping and tearing down, and it is on the same bill. All commands take the lock for the
// lines first and then the one for the yards, and both tables only change with both of them. So the bill, which
// has only the second one, can read and count the land, too.

var (
	ErrHasLand       = errors.New("you have land at this stop already")
	ErrSmallLand     = errors.New("this needs more land")
	ErrOnlySomeHere  = errors.New("there is no room for another one of these on this land")
	ErrLargestLand   = errors.New("this land cannot get any larger")
	ErrLandGrows     = errors.New("this land is growing already")
	ErrWorksBusy     = errors.New("somebody stands in the works right now, so wait until the work is ready")
	ErrCraneBusy     = errors.New("the crane is loading or unloading right now, so wait until it is ready")
	errNoSuchPlace   = Invalid("this land has no such place for this building")
	errWhatOnTheLand = Invalid("choose a building from the list")
)

const lineLandReady = "line_land_ready" // something on the land is finished

type lineLandPayload struct {
	LandID int64  `json:"landId"`
	Place  string `json:"place"` // empty for the land itself
	At     int64  `json:"at"`    // when it is due, so that an event counts only for this work
}

// land is a row in the database, with its buildings.
type land struct {
	id, companyID int64
	line, stop    string
	size          sim.YardSize
	paid          sim.Money
	growsSince    *time.Time
	growsUntil    *time.Time
	look          catalogue.YardLook
	owned         map[string]int
	books         sums
	buildings     []landBuilding
}

// landBuilding is a building as in a yard, for another kind and place.
type landBuilding struct {
	Place string       `json:"place"`
	What  sim.LandKind `json:"what"`
	building
}

func (b landBuilding) terms() sim.LandLevel { return b.What.Level(b.Level) }

var landNames = map[sim.LandKind]string{sim.Crane: "Crane", sim.GoodsShed: "Goods shed", sim.Works: "Works", sim.LineOffice: "Office", sim.EnergyStore: "Energy store"}

var landSizes = map[sim.YardSize]string{sim.SmallYard: "Small land", sim.MediumYard: "Medium land", sim.LargeYard: "Large land"}

func landLevelName(k sim.LandKind, level int) string {
	return fmt.Sprintf("%s, level %d", landNames[k], level)
}

// placesOf are all places for buildings on land of some size.
func placesOf(size sim.YardSize) []string {
	list := []string{string(sim.Crane), string(sim.Works)}
	for i := range size.Terms().Plots {
		list = append(list, strconv.Itoa(i+1))
	}
	return list
}

func (l *land) on(place string) *landBuilding {
	i := slices.IndexFunc(l.buildings, func(b landBuilding) bool { return b.Place == place })
	if i < 0 {
		return nil
	}
	return &l.buildings[i]
}

func (l *land) isBuilt() bool {
	return slices.ContainsFunc(l.buildings, func(b landBuilding) bool { return b.Level > 0 })
}

// rate is what its buildings earn and cost now, for a whole time between two bills.
func (l *land) rate(percent yardLevels) (r sums) {
	for _, b := range l.buildings {
		r.earns += int64(b.terms().Earns) * percent.earnings / 100
		r.costs += int64(b.terms().Costs) * percent.costs / 100
	}
	return r
}

const landColumns = `a.id, a.company_id, a.line, a.stop, a.size, a.paid, a.grows_since, a.grows_until, a.look, a.owned, a.earns, a.costs,
	(SELECT coalesce(json_agg(json_build_object('place', b.place, 'what', b.kind, 'level', b.level, 'paid', b.paid, 'since', b.site_since, 'until', b.site_until, 'sitePaid', b.site_paid) ORDER BY b.place), '[]')
		FROM line_building b WHERE b.land_id = a.id)`

func scanLand(row pgx.CollectableRow) (*land, error) {
	var l land
	err := row.Scan(&l.id, &l.companyID, &l.line, &l.stop, &l.size, &l.paid, &l.growsSince, &l.growsUntil, &l.look, &l.owned, &l.books.earns, &l.books.costs, &l.buildings)
	return &l, err
}

func readLands(ctx context.Context, q querier, where string, args ...any) ([]*land, error) {
	rows, err := q.Query(ctx, `SELECT `+landColumns+` FROM line_land a WHERE `+where+` ORDER BY a.id`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanLand)
}

// billedLands are those that are on the next bill of a company: also what was given up since the last one.
// Without the lines, nobody can use the land, so it neither earns nor costs anything, and what it has earned
// waits.
func (g *Game) billedLands(ctx context.Context, q querier, companyID int64) ([]*land, error) {
	if !g.HasLines() {
		return nil, nil
	}
	return readLands(ctx, q, `a.company_id = $1 AND (a.left_at IS NULL OR a.earns > 0 OR a.costs > 0)`, companyID)
}

// hasLandBuildings reports whether a company has a finished building on its land, also while nobody can use it.
func hasLandBuildings(ctx context.Context, q querier, companyID int64) (has bool, err error) {
	err = q.QueryRow(ctx, `SELECT EXISTS (SELECT FROM line_land a JOIN line_building b ON b.land_id = a.id WHERE a.company_id = $1 AND a.left_at IS NULL AND b.level > 0)`, companyID).Scan(&has)
	return has, err
}

// countLands adds what the land has earned and cost in some milliseconds. Only countYards calls it, with the
// lock for the yards.
func (g *Game) countLands(ctx context.Context, tx pgx.Tx, companyID int64, percent yardLevels, ms int64) error {
	lands, err := g.billedLands(ctx, tx, companyID)
	if err != nil {
		return err
	}
	for _, l := range lands {
		next := l.books.after(l.rate(percent), ms)
		if next == l.books {
			continue
		}
		if _, err := tx.Exec(ctx, `UPDATE line_land SET earns = $2, costs = $3 WHERE id = $1`, l.id, next.earns, next.costs); err != nil {
			return err
		}
	}
	return nil
}

// onLands carries out a command of a player with all land of the company. Repeating it with the same key
// changes nothing and gives the same result.
func (g *Game) onLands(ctx context.Context, companyID int64, key string, request map[string]any, command func(tx pgx.Tx, lands []*land) (int64, error)) (int64, error) {
	result, err := g.onLines(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		return g.lockedYards(ctx, tx, companyID, func(tx pgx.Tx, _ []*yard) (int64, error) {
			lands, err := readLands(ctx, tx, `a.company_id = $1 AND a.left_at IS NULL`, companyID)
			if err != nil {
				return 0, err
			}
			return command(tx, lands)
		})
	})
	if err == nil {
		g.landsChanged(ctx, companyID)
	}
	return result, err
}

// landsChanged lets everybody ask for the map again.
func (g *Game) landsChanged(ctx context.Context, companyID int64) {
	if err := g.mapHasChanged(ctx); err != nil {
		slog.Warn("tell about land on the map", "company", companyID, "error", err)
	}
}

// onLand is the same for one piece of land.
func (g *Game) onLand(ctx context.Context, companyID, landID int64, key string, request map[string]any, command func(tx pgx.Tx, l *land) (int64, error)) (int64, error) {
	request["land"] = landID
	return g.onLands(ctx, companyID, key, request, func(tx pgx.Tx, lands []*land) (int64, error) {
		i := slices.IndexFunc(lands, func(l *land) bool { return l.id == landID })
		if i < 0 {
			return 0, fmt.Errorf("land: %w", ErrNotFound)
		}
		return command(tx, lands[i])
	})
}

// ErrNoQuay is for a port of ships, where nobody can have land of his own yet.
var ErrNoQuay = Invalid("nobody sells land at this port yet")

// BuyLand buys a small piece of land at a stop, and returns its id.
func (g *Game) BuyLand(ctx context.Context, companyID int64, lineID, stop string, price sim.Money, key string) (int64, error) {
	l, err := g.line(lineID)
	if err != nil {
		return 0, err
	}
	if !slices.Contains(l.stops[:], stop) {
		return 0, Invalid("choose one of the two stops from the list")
	}
	if l.kind.Sea != nil {
		return 0, ErrNoQuay
	}
	return g.onLands(ctx, companyID, key, map[string]any{"do": "buy land", "line": lineID, "stop": stop, "price": price}, func(tx pgx.Tx, lands []*land) (id int64, err error) {
		if slices.ContainsFunc(lands, func(x *land) bool { return x.line == lineID && x.stop == stop }) {
			return 0, ErrHasLand
		}
		if price != g.yardPrices().price(sim.LandPrice) {
			return 0, ErrOtherPrice
		}
		if err := tx.QueryRow(ctx, `INSERT INTO line_land (company_id, line, stop, since, paid) VALUES ($1, $2, $3, $4, $5) RETURNING id`, companyID, lineID, stop, g.now(), int64(price)).Scan(&id); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "land", about{land: &id, what: landSizes[sim.SmallYard]}, entry{"property", -price})
	})
}

// GrowLand makes it larger after some time. Until then, everything goes on.
func (g *Game) GrowLand(ctx context.Context, companyID, landID int64, price sim.Money, key string) error {
	_, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "grow land", "price": price}, func(tx pgx.Tx, l *land) (int64, error) {
		grow := l.size.Terms().Grow
		switch {
		case l.growsUntil != nil:
			return 0, ErrLandGrows
		case grow == nil:
			return 0, ErrLargestLand
		case price != g.yardPrices().price(grow.Price):
			return 0, ErrOtherPrice
		}
		until := g.inGameTime(grow.Takes)
		if err := g.spendOn(ctx, tx, companyID, "land", about{land: &l.id, what: landSizes[l.size.Next()]}, entry{"property", -price}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_land SET paid = paid + $2, grows_since = $3, grows_until = $4 WHERE id = $1`, l.id, int64(price), g.now(), until); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, until, lineLandReady, lineLandPayload{l.id, "", until.UnixMilli()})
	})
	return err
}

// LeaveLand gives it up, with everything on it. It returns what the company gets back.
func (g *Game) LeaveLand(ctx context.Context, companyID, landID int64, key string) (sim.Money, error) {
	back, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "leave land"}, func(tx pgx.Tx, l *land) (int64, error) {
		if isBusy, err := g.isCraneBusy(ctx, tx, l); err != nil {
			return 0, err
		} else if isBusy {
			return 0, ErrCraneBusy
		}
		if inside, err := g.inWorks(ctx, tx, companyID, l.line, l.stop); err != nil {
			return 0, err
		} else if len(inside) > 0 {
			return 0, ErrWorksBusy
		}
		sum := l.leaving(g.now())
		if _, err := tx.Exec(ctx, `DELETE FROM line_building WHERE land_id = $1`, l.id); err != nil {
			return 0, err
		}
		if err := emptyStore(ctx, tx, l.id); err != nil {
			return 0, err
		}
		if err := endShedOrders(ctx, tx, l); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_land SET left_at = $2, grows_since = NULL, grows_until = NULL WHERE id = $1`, l.id, g.now()); err != nil {
			return 0, err
		}
		return int64(sum), g.getBack(ctx, tx, companyID, "land", about{land: &l.id, what: landSizes[l.size]}, sum)
	})
	return sim.Money(back), err
}

// leaving is what comes back when it is given up at some moment, with everything on it.
func (l *land) leaving(at time.Time) sim.Money {
	sum, stopped := l.paid, sim.Money(0)
	for _, b := range l.buildings {
		sum += b.Paid
		if b.isSite() {
			stopped += b.stopping(at)
		}
	}
	return sum*sim.PercentBack/100 + stopped
}

// BuildOnLand begins a new building, or the next level of the one that stands there.
func (g *Game) BuildOnLand(ctx context.Context, companyID, landID int64, place string, kind sim.LandKind, price sim.Money, key string) error {
	if !slices.Contains(sim.LandKinds, kind) {
		return errWhatOnTheLand
	}
	_, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "build on land", "place": place, "kind": kind, "price": price}, func(tx pgx.Tx, l *land) (int64, error) {
		isFront := place == string(sim.Crane) || place == string(sim.Works)
		if !slices.Contains(placesOf(l.size), place) || (isFront || kind.IsInFront()) && place != string(kind) {
			return 0, errNoSuchPlace
		}
		allowed := l.size.LandAllows()[kind]
		b, level, sites, same := l.on(place), 1, 0, 0
		for _, x := range l.buildings {
			if x.isSite() {
				sites++
			}
			if x.What == kind {
				same++
			}
		}
		if b != nil {
			level = b.Level + 1
		}
		switch {
		case b != nil && b.What != kind:
			return 0, ErrPlotTaken
		case b != nil && b.isSite():
			return 0, ErrSiteThere
		case level > len(kind.Levels()):
			return 0, ErrHighest
		case level > allowed.Level:
			return 0, ErrSmallLand
		case b == nil && same >= allowed.Count:
			return 0, ErrOnlySomeHere
		case sites >= l.size.Terms().Sites:
			return 0, ErrWorkersBusy
		}
		next := kind.Level(level)
		if price != g.yardPrices().price(next.Price) {
			return 0, ErrOtherPrice
		}
		until := g.inGameTime(next.Takes)
		if err := g.spendOn(ctx, tx, companyID, "building", about{land: &l.id, what: landLevelName(kind, level)}, entry{"property", -price}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO line_building (land_id, place, kind, site_since, site_until, site_paid) VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (land_id, place) DO UPDATE SET site_since = excluded.site_since, site_until = excluded.site_until, site_paid = excluded.site_paid`,
			l.id, place, kind, g.now(), until, int64(price)); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, until, lineLandReady, lineLandPayload{l.id, place, until.UnixMilli()})
	})
	return err
}

// StopOnLand ends the work at a place. What was there before stays. It returns what the company gets back.
func (g *Game) StopOnLand(ctx context.Context, companyID, landID int64, place, key string) (sim.Money, error) {
	back, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "stop on land", "place": place}, func(tx pgx.Tx, l *land) (int64, error) {
		b := l.on(place)
		if b == nil || !b.isSite() || !b.Until.After(g.now()) {
			return 0, ErrNoSite
		}
		var err error
		if b.Level == 0 {
			_, err = tx.Exec(ctx, `DELETE FROM line_building WHERE land_id = $1 AND place = $2`, l.id, place)
		} else {
			_, err = tx.Exec(ctx, `UPDATE line_building SET site_since = NULL, site_until = NULL, site_paid = NULL WHERE land_id = $1 AND place = $2`, l.id, place)
		}
		if err != nil {
			return 0, err
		}
		sum := b.stopping(g.now())
		return int64(sum), g.getBack(ctx, tx, companyID, "building", about{land: &l.id, what: landLevelName(b.What, b.Level+1)}, sum)
	})
	return sim.Money(back), err
}

// TearDownOnLand takes a building away. It returns what the company gets back.
func (g *Game) TearDownOnLand(ctx context.Context, companyID, landID int64, place, key string) (sim.Money, error) {
	back, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "tear down on land", "place": place}, func(tx pgx.Tx, l *land) (int64, error) {
		at := l.on(place)
		if at == nil {
			return 0, ErrNoBuilding
		}
		b := *at
		if b.isSite() {
			return 0, ErrStopFirst
		}
		if b.What == sim.Works {
			if inside, err := g.inWorks(ctx, tx, companyID, l.line, l.stop); err != nil {
				return 0, err
			} else if len(inside) > 0 {
				return 0, ErrWorksBusy
			}
		}
		if b.What == sim.Crane {
			if isBusy, err := g.isCraneBusy(ctx, tx, l); err != nil {
				return 0, err
			} else if isBusy {
				return 0, ErrCraneBusy
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM line_building WHERE land_id = $1 AND place = $2`, l.id, place); err != nil {
			return 0, err
		}
		l.buildings = slices.DeleteFunc(l.buildings, func(x landBuilding) bool { return x.Place == place })
		if n, _ := l.shedOrders(); b.What == sim.GoodsShed && n == 0 {
			if err := endShedOrders(ctx, tx, l); err != nil {
				return 0, err
			}
		}
		if b.What == sim.EnergyStore {
			if err := emptyStore(ctx, tx, l.id); err != nil {
				return 0, err
			}
		}
		return int64(b.tearing()), g.getBack(ctx, tx, companyID, "building", about{land: &l.id, what: landLevelName(b.What, b.Level)}, b.tearing())
	})
	return sim.Money(back), err
}

// DressLand changes its look, with the things, the prices and the rules of a yard.
func (g *Game) DressLand(ctx context.Context, companyID, landID int64, look catalogue.YardLook, price sim.Money, key string) error {
	_, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "dress land", "look": look, "price": price}, func(tx pgx.Tx, l *land) (int64, error) {
		var sizes []string
		for _, s := range sim.YardSizes[:slices.Index(sim.YardSizes, l.size)+1] {
			sizes = append(sizes, string(s))
		}
		clean, err := catalogue.CleanLand(look, sizes)
		if err != nil {
			return 0, Invalid(err.Error())
		}
		costs, owned := clean.Buy(l.owned)
		if sim.Money(costs)*sim.Euro != price {
			return 0, ErrOtherPrice
		}
		if price > 0 {
			if err := g.spendOn(ctx, tx, companyID, "decoration", about{land: &l.id}, entry{"decoration", -price}); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE line_land SET look = $2, owned = $3 WHERE id = $1`, l.id, clean, owned)
		return 0, err
	})
	return err
}

// finishOnLand lets a building or new land be ready. It returns the company, or 0 if there is nothing to do
// any more.
func (g *Game) finishOnLand(ctx context.Context, tx pgx.Tx, p lineLandPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM line_land WHERE id = $1`, p.LandID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("land %d: %w", p.LandID, err)
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	lands, err := readLands(ctx, tx, `a.id = $1 AND a.left_at IS NULL`, p.LandID)
	if err != nil || len(lands) == 0 {
		return 0, err // given up
	}
	l, at := lands[0], time.UnixMilli(p.At)
	if p.Place == "" {
		if l.growsUntil == nil || !l.growsUntil.Equal(at) {
			return 0, nil
		}
		_, err := tx.Exec(ctx, `UPDATE line_land SET size = $2, grows_since = NULL, grows_until = NULL WHERE id = $1`, l.id, l.size.Next())
		return companyID, err
	}
	b := l.on(p.Place)
	if b == nil || !b.isSite() || !b.Until.Equal(at) {
		return 0, nil // the player has stopped it
	}
	yards, err := yardsOf(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	if err := g.countYards(ctx, tx, companyID, yards, at); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE line_building SET level = level + 1, paid = paid + site_paid, site_since = NULL, site_until = NULL, site_paid = NULL WHERE land_id = $1 AND place = $2`, l.id, p.Place); err != nil {
		return 0, err
	}
	if b.What == sim.GoodsShed { // also a larger one has new customers at once
		if err := nextShedOrders(ctx, tx, l.id, at); err != nil {
			return 0, err
		}
	}
	return companyID, g.openBooks(ctx, tx, companyID, at, *b.Since)
}

// LandView is a piece of land as its owner sees it, with the forms of a yard.
type LandView struct {
	ID         int64              `json:"id"`
	Stop       string             `json:"stop"`
	Size       sim.YardSize       `json:"size"`
	GrowsSince *int64             `json:"growsSince"` // both are null if it does not grow
	GrowsUntil *int64             `json:"growsUntil"`
	IsAsleep   bool               `json:"isAsleep"` // the money did not reach for the last bill
	Look       catalogue.YardLook `json:"look"`
	Owned      map[string]int     `json:"owned"`
	Places     []LandPlace        `json:"places"` // all of them
	Tank       *LandTank          `json:"tank"`   // null without an energy store
	Books      BooksView          `json:"books"`
	Back       []Back             `json:"back"` // for giving it up
}

type LandPlace struct {
	Place string           `json:"place"`
	Kind  *sim.LandKind    `json:"kind"` // null if it is free
	Level int              `json:"level"`
	Site  *BuildingSite    `json:"site"`  // what is built there now, or null
	Back  []Back           `json:"back"`  // for tearing it down. Null as long as nothing is finished.
	Does  map[string]int64 `json:"does"`  // as in the catalogue, for the level that works now. Null without one.
	Saved *Saved           `json:"saved"` // only for an office, as soon as somebody has hired a truck there
}

// landViews returns the land of a company on one line.
func (g *Game) landViews(ctx context.Context, q querier, companyID int64, lineID string) ([]LandView, error) {
	list := []LandView{}
	lands, err := readLands(ctx, q, `a.company_id = $1 AND a.line = $2 AND a.left_at IS NULL`, companyID, lineID)
	if err != nil || len(lands) == 0 {
		return list, err
	}
	b, err := readBooks(ctx, q, companyID)
	if err != nil {
		return nil, err
	}
	of, err := g.line(lineID)
	if err != nil {
		return nil, err
	}
	now, percent := g.now(), g.yardPrices()
	for _, l := range lands {
		habits, err := g.landHabitsOf(ctx, q, companyID, of, l.stop)
		if err != nil {
			return nil, err
		}
		day := g.energyAt(of, l.stop, sim.DayOfEnergy())
		v := LandView{ID: l.id, Stop: l.stop, Size: l.size, GrowsSince: milli(l.growsSince), GrowsUntil: milli(l.growsUntil), Look: l.look, Owned: l.owned, IsAsleep: b != nil && b.isAsleep && l.isBuilt()}
		if b != nil {
			v.Books.Earns, v.Books.Costs = g.money(l.books.after(l.rate(percent), b.worked(b.next)))
			v.Books.NextAt = b.next.UnixMilli()
		}
		var sites []building
		for _, place := range placesOf(l.size) {
			p := LandPlace{Place: place}
			if x := l.on(place); x != nil {
				p.Kind, p.Level = &x.What, x.Level
				if x.isSite() {
					sites = append(sites, x.building)
					p.Site = &BuildingSite{x.Level + 1, x.Since.UnixMilli(), x.Until.UnixMilli(), backs(now, []building{x.building}, x.stopping)}
				}
				if x.Level > 0 {
					p.Back, p.Does = []Back{{x.tearing(), nil}}, withSavings(landDoes(x.What, x.Level, percent, of.kind), habits.saves(of.kind, x.What, x.Level, day))
					if x.What == sim.LineOffice {
						if p.Saved, err = g.savedOn(ctx, q, l.id); err != nil {
							return nil, err
						}
					}
				}
			}
			v.Places = append(v.Places, p)
		}
		v.Back = backs(now, sites, l.leaving)
		if v.Tank, err = g.tankView(ctx, q, companyID, of, l.stop); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, nil
}

// withSavings adds what a building saves with what this company does, if that is anything.
func withSavings(does map[string]int64, cents float64) map[string]int64 {
	if n := wholeEuros(sim.Money(cents)); n > 0 {
		does["saves"] = int64(n)
	}
	return does
}

// landDoes has only what a level does, so the names depend on the building.
func landDoes(k sim.LandKind, level int, percent yardLevels, of sim.LineKind) map[string]int64 {
	l := k.Level(level)
	list := map[string]int64{"earns": int64(l.Earns) * percent.earnings / 100}
	switch k {
	case sim.Crane:
		list["percentLess"] = int64(of.CraneLess(level))
	case sim.GoodsShed:
		list["loads"], list["percentMore"] = int64(l.Orders), sim.OwnLoadPercent
		if level >= sim.CooledFrom && slices.ContainsFunc(of.Orders.Goods, func(c sim.Cargo) bool { return c.Trailer == sim.Reefer }) {
			list["isCooled"] = 1
		}
	case sim.Works:
		list["partsPercentOff"], list["percentLess"], list["carriers"] = int64(l.PartsOff), int64(l.WorkQuicker), int64(l.Carriers)
	case sim.LineOffice:
		list["trucksPercentOff"] = int64(l.TrucksOff)
	case sim.EnergyStore:
		list["percentOff"], list["size"] = l.PercentOff, int64(l.Fillings*of.Filling())
	}
	for name, n := range list {
		if n == 0 {
			delete(list, name)
		}
	}
	return list
}

// LandCatalogue is what a company can build at a stop, in the form of the one for yards.
type LandCatalogue struct {
	Sizes     map[sim.YardSize]LandSizeTerms  `json:"sizes"`
	Buildings map[sim.LandKind][]LevelForSale `json:"buildings"`
	BillDays  int                             `json:"billDays"` // game days
	Stop      StopTerms                       `json:"stop"`
	Land      LandPriceTerms                  `json:"land"`
}

type LandSizeTerms struct {
	Plots  int                          `json:"plots"`
	Sites  int                          `json:"sites"` // at the same time
	Allows map[sim.LandKind]AllowedView `json:"allows"`
	Grow   *GrowTerms                   `json:"grow"` // null for the largest one
}

type LandPriceTerms struct {
	Price       sim.Money `json:"price"` // of a small one
	PercentBack int       `json:"percentBack"`
}

// LandCatalogue returns what a company can build at a stop, and how long that takes to pay for itself. The line only
// counts for a stop that two of them share. Without it, it is the first one.
func (g *Game) LandCatalogue(ctx context.Context, companyID int64, lineID, stop string) (LandCatalogue, error) {
	known := g.openNow()
	i := slices.IndexFunc(known, func(l line) bool {
		return slices.Contains(l.stops[:], stop) && (lineID == "" && l.kind.Sea == nil || l.id == lineID)
	})
	if i < 0 {
		return LandCatalogue{}, fmt.Errorf("stop: %w", ErrNotFound)
	}
	if known[i].kind.Sea != nil {
		return LandCatalogue{}, ErrNoQuay
	}
	of := known[i].kind
	habits, err := g.landHabitsOf(ctx, g.db, companyID, known[i], stop)
	if err != nil {
		return LandCatalogue{}, err
	}
	day := g.energyAt(known[i], stop, sim.DayOfEnergy())
	percent := g.yardPrices()
	c := LandCatalogue{Sizes: map[sim.YardSize]LandSizeTerms{}, Buildings: map[sim.LandKind][]LevelForSale{}, BillDays: sim.YardBillDays,
		Stop: StopTerms{int(sim.StopFree.Minutes()), sim.StopLater}, Land: LandPriceTerms{percent.price(sim.LandPrice), sim.PercentBack}}
	for _, size := range sim.YardSizes {
		t := size.Terms()
		s := LandSizeTerms{Plots: t.Plots, Sites: t.Sites, Allows: map[sim.LandKind]AllowedView{}}
		for kind, a := range size.LandAllows() {
			s.Allows[kind] = AllowedView(a)
		}
		if t.Grow != nil {
			s.Grow = &GrowTerms{percent.price(t.Grow.Price), t.Grow.Takes.Hours()}
		}
		c.Sizes[size] = s
	}
	for _, kind := range sim.LandKinds {
		for i, l := range kind.Levels() {
			c.Buildings[kind] = append(c.Buildings[kind], LevelForSale{Price: percent.price(l.Price), Hours: l.Takes.Hours(), Costs: l.Costs * sim.Money(percent.costs) / 100,
				Does: withSavings(landDoes(kind, i+1, percent, of), habits.saves(of, kind, i+1, day)), PaysBackDays: habits.landPaysBack(of, kind, i+1, day, percent)})
		}
	}
	return c, nil
}

// PublicLand is the land of any company, as everybody sees it: no number that belongs to the owner, not even
// when something will be finished.
type PublicLand struct {
	ID        int64              `json:"id"`
	Line      string             `json:"line"` // two of them can share the stop
	Stop      string             `json:"stop"`
	CompanyID int64              `json:"companyId"`
	Name      string             `json:"name"`    // of the company
	Colours   [2]string          `json:"colours"` // those of its first vehicle
	Size      sim.YardSize       `json:"size"`
	Look      catalogue.YardLook `json:"look"`
	Places    []PublicLandPlace  `json:"places"` // all of them
}

type PublicLandPlace struct {
	Place string        `json:"place"`
	Kind  *sim.LandKind `json:"kind"`
	Level int           `json:"level"`
	Site  *PublicSite   `json:"site"`
}

// LandMap returns the land of everybody.
func (g *Game) LandMap(ctx context.Context) ([]PublicLand, error) {
	if !g.HasLines() {
		return nil, ErrNotFound
	}
	rows, err := g.db.Query(ctx, `SELECT a.id, a.line, a.stop, a.company_id, c.name, a.size, a.look, coalesce(k.model, $1), coalesce(k.look, '{}'),
			(SELECT coalesce(json_agg(json_build_object('place', b.place, 'what', b.kind, 'level', b.level, 'since', b.site_since, 'until', b.site_until)), '[]') FROM line_building b WHERE b.land_id = a.id)
		FROM line_land a JOIN company c ON c.id = a.company_id
		LEFT JOIN LATERAL (SELECT model, look FROM truck WHERE company_id = c.id AND gone_at IS NULL ORDER BY number LIMIT 1) k ON true
		WHERE a.left_at IS NULL ORDER BY a.id`, inheritance[0].model)
	if err != nil {
		return nil, err
	}
	now := g.now()
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v PublicLand, err error) {
		var model string
		var look catalogue.Look
		var l land
		if err := row.Scan(&v.ID, &v.Line, &v.Stop, &v.CompanyID, &v.Name, &v.Size, &v.Look, &model, &look, &l.buildings); err != nil {
			return v, err
		}
		colours := catalogue.ModelByID(model).Colours(look)
		v.Colours = [2]string{colours["main"], colours["second"]}
		for _, place := range placesOf(v.Size) {
			p := PublicLandPlace{Place: place}
			if b := l.on(place); b != nil {
				p.Kind, p.Level = &b.What, b.Level
				if b.isSite() {
					p.Site = &PublicSite{b.Level + 1, stepOf(*b.Since, *b.Until, now)}
				}
			}
			v.Places = append(v.Places, p)
		}
		return v, nil
	})
	if list == nil {
		list = []PublicLand{}
	}
	return list, err
}
