package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The yards of a company and what is built there. The one in the home city is free and
// stays for ever. Nobody has to build anything, and for whoever never does, there is
// nothing here that costs, earns or changes anything.
//
// What is finished follows from the time: a building site has one event for its end. All
// commands take the lock of the fleet first, and then the one for all yards of the
// company. A truck that leaves has that of the trip, the truck and the trailers before.

var (
	ErrPlotTaken    = errors.New("another building stands on this plot already")
	ErrSiteThere    = errors.New("the workers are still busy with this building")
	ErrWorkersBusy  = errors.New("the workers are busy with another building")
	ErrHighest      = errors.New("this building cannot get any larger")
	ErrSmallYard    = errors.New("this needs a larger yard")
	ErrOnlySome     = errors.New("there is no room for another one of these in this yard")
	ErrNoSite       = errors.New("nothing is built there now, it may be finished already")
	ErrNoBuilding   = errors.New("there is no building on this plot")
	ErrStopFirst    = errors.New("stop the work on this building first")
	ErrLargestYard  = errors.New("this yard cannot get any larger")
	ErrYardGrows    = errors.New("this yard is growing already")
	ErrHasYard      = errors.New("you have a yard in this city already")
	ErrNeverThere   = errors.New("nobody of your company has been in this city yet, send a vehicle there or drive there yourself")
	ErrYardAtHome   = errors.New("your first yard stays yours for ever")
	ErrOtherPrice   = errors.New("this has another price now, look at it again")
	errNoSuchPlot   = Invalid("this yard has no such plot")
	errWhatBuilding = Invalid("choose a building from the list")
)

const yardReady = "yard_ready" // something in a yard is finished

type yardReadyPayload struct {
	YardID int64 `json:"yardId"`
	Plot   int   `json:"plot"` // 0 for the land itself
	At     int64 `json:"at"`   // when it is due, so that an event counts only for this work
}

// yard is a row in the database, with its buildings.
type yard struct {
	id         int64
	companyID  int64
	city       string
	size       sim.YardSize
	isHome     bool
	site       *string // see yard_sites.go
	moves      int
	paid       sim.Money // for the land
	growsSince *time.Time
	growsUntil *time.Time
	look       catalogue.YardLook
	owned      map[string]int
	books      sums
	buildings  []building // by plot

	tank      sim.Tank   // of the fuel station
	ordered   sim.Tank   // for it
	fuelComes *time.Time // nil without an order
	loadsAt   *time.Time // when the customers of the warehouses have new loads
	callsAt   *time.Time // when strangers can call the workshop
}

type building struct {
	Plot  int              `json:"plot"`
	Kind  sim.BuildingKind `json:"kind"`
	Level int              `json:"level"` // 0 until it is finished for the first time
	Paid  sim.Money        `json:"paid"`  // for the finished levels

	// The next level is built between these. All are null if not.
	Since    *time.Time `json:"since"`
	Until    *time.Time `json:"until"`
	SitePaid *sim.Money `json:"sitePaid"`

	Guests []guest `json:"guests"` // on the stands of a museum
}

func (b building) isSite() bool { return b.Until != nil }

// terms are what the finished level costs and does.
func (b building) terms() sim.BuildingLevel { return b.Kind.Level(b.Level) }

var buildingNames = map[sim.BuildingKind]string{sim.Workshop: "Workshop", sim.Depot: "Warehouse", sim.Office: "Office", sim.FuelStation: "Fuel station", sim.Wash: "Truck wash", sim.Museum: "Museum"}

// levelName is such as "Workshop, level 2".
func levelName(k sim.BuildingKind, level int) string {
	return fmt.Sprintf("%s, level %d", buildingNames[k], level)
}

func (y *yard) on(plot int) *building {
	i := slices.IndexFunc(y.buildings, func(b building) bool { return b.Plot == plot })
	if i < 0 {
		return nil
	}
	return &y.buildings[i]
}

func (y *yard) terms() sim.YardTerms { return y.size.Terms() }

// yardChange is one step in the history of a yard. Nobody sees it yet.
type yardChange struct {
	what  string
	plot  int
	kind  sim.BuildingKind
	level int
	size  sim.YardSize
	look  catalogue.YardLook // nil for everything else
	site  *string
}

// remember keeps a step for ever.
func remember(ctx context.Context, tx pgx.Tx, yardID int64, at time.Time, c yardChange) error {
	_, err := tx.Exec(ctx, `INSERT INTO yard_change (yard_id, at, what, plot, kind, level, size, look, site_id) VALUES ($1, $2, $3, nullif($4, 0), nullif($5, ''), nullif($6, 0), nullif($7, ''), $8, $9)`,
		yardID, at, c.what, c.plot, string(c.kind), c.level, string(c.size), c.look, c.site)
	return err
}

var yardColumns = `y.id, y.company_id, y.city_id, y.size, y.is_home, y.site_id, y.moves, y.paid, y.grows_since, y.grows_until, y.look, y.owned, y.earns, y.costs,
	y.tank_ml, y.tank_value, coalesce(y.ordered_ml, 0), coalesce(y.ordered_value, 0), y.fuel_comes_at, y.loads_at, y.calls_at,
	(SELECT coalesce(json_agg(json_build_object('plot', b.plot, 'kind', b.kind, 'level', b.level, 'paid', b.paid, 'since', b.site_since, 'until', b.site_until, 'sitePaid', b.site_paid, 'guests', ` + guestsOf + `) ORDER BY b.plot), '[]')
		FROM building b WHERE b.yard_id = y.id)`

func scanYard(row pgx.CollectableRow) (*yard, error) {
	var y yard
	var paid int64
	err := row.Scan(&y.id, &y.companyID, &y.city, &y.size, &y.isHome, &y.site, &y.moves, &paid, &y.growsSince, &y.growsUntil, &y.look, &y.owned, &y.books.earns, &y.books.costs,
		&y.tank.Ml, &y.tank.Value, &y.ordered.Ml, &y.ordered.Value, &y.fuelComes, &y.loadsAt, &y.callsAt, &y.buildings)
	y.paid = sim.Money(paid)
	return &y, err
}

// yardsOf returns the yards of a company, the one at home first.
func yardsOf(ctx context.Context, q querier, companyID int64) ([]*yard, error) {
	rows, err := q.Query(ctx, `SELECT `+yardColumns+` FROM yard y WHERE y.company_id = $1 AND y.left_at IS NULL ORDER BY y.is_home DESC, y.id`, companyID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanYard)
}

// lockYards lets only one transaction at a time change the yards of a company. It comes
// after the locks of the fleet, of a trip, of a truck and of the trailers.
func lockYards(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `SELECT FROM yard WHERE company_id = $1 ORDER BY id FOR NO KEY UPDATE`, companyID)
	return err
}

// inYard carries out a command of a player in one of the own yards. Repeating it with the
// same key changes nothing and gives the same result.
func (g *Game) inYard(ctx context.Context, companyID, yardID int64, key string, request map[string]any, command func(tx pgx.Tx, y *yard) (int64, error)) (int64, error) {
	request["yard"] = yardID
	return g.withYards(ctx, companyID, key, request, inOne(yardID, command))
}

// inOne finds the yard of a command.
func inOne(yardID int64, command func(tx pgx.Tx, y *yard) (int64, error)) func(tx pgx.Tx, yards []*yard) (int64, error) {
	return func(tx pgx.Tx, yards []*yard) (int64, error) {
		i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == yardID })
		if i < 0 {
			return 0, fmt.Errorf("yard: %w", ErrNotFound)
		}
		return command(tx, yards[i])
	}
}

// closing is inYard for a command that takes a building away, or all of them if the plot is
// 0. If the second dispatcher loses his desk by that, he goes home first, because the locks
// of the trucks come before those of the yards.
func (g *Game) closing(ctx context.Context, companyID, yardID int64, plot int, key string, request map[string]any, command func(tx pgx.Tx, y *yard) (int64, error)) (int64, error) {
	request["yard"] = yardID
	var trucks, guests []int64
	result, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (_ int64, err error) {
		var hasOther bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM yard y JOIN building b ON b.yard_id = y.id WHERE y.company_id = $1 AND b.kind = 'office' AND b.level >= 2 AND NOT (y.id = $2 AND $3 IN (0, b.plot)))`,
			companyID, yardID, plot).Scan(&hasOther); err != nil {
			return 0, err
		}
		if !hasOther {
			if _, trucks, err = g.clearDesk(ctx, tx, companyID, secondDesk); err != nil {
				return 0, err
			}
		}
		// The trailers come after the trucks, like everywhere.
		if guests, err = allComeOut(ctx, tx, companyID, yardID, plot); err != nil {
			return 0, err
		}
		return g.lockedYards(ctx, tx, companyID, inOne(yardID, command))
	})
	if err == nil {
		g.yardsChanged(ctx, companyID)
		for _, id := range trucks {
			g.OnNextChange(companyID, id)
		}
		for _, id := range guests {
			g.OnTruckChange(id)
		}
		g.tellYardLoads(ctx, companyID)
	}
	return result, err
}

// tellYardLoads sends the vehicles of a company again that have a next load, because
// something in its yards works now or does not any more, and they count with that.
func (g *Game) tellYardLoads(ctx context.Context, companyID int64) {
	if err := g.sendNextLoads(ctx, `k.company_id = $1`, companyID); err != nil && ctx.Err() == nil {
		slog.Warn("tell what is new for the next loads", "company", companyID, "error", err)
	}
}

func (g *Game) withYards(ctx context.Context, companyID int64, key string, request map[string]any, command func(tx pgx.Tx, yards []*yard) (int64, error)) (int64, error) {
	result, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		return g.lockedYards(ctx, tx, companyID, command)
	})
	if err == nil {
		g.yardsChanged(ctx, companyID)
	} else if errors.Is(err, ErrOtherPrice) {
		g.OnNextChange(companyID, 0) // the page has an old one
	}
	return result, err
}

// yardsChanged tells the company, and the map of everybody, about a command that worked.
func (g *Game) yardsChanged(ctx context.Context, companyID int64) {
	if err := g.mapHasChanged(ctx); err != nil {
		slog.Warn("tell about a yard on the map", "company", companyID, "error", err)
	}
	g.OnNextChange(companyID, 0)
	g.wakeWorker()
}

// lockedYards runs a command with the locks for it. The caller has the one of the fleet.
func (g *Game) lockedYards(ctx context.Context, tx pgx.Tx, companyID int64, command func(tx pgx.Tx, yards []*yard) (int64, error)) (int64, error) {
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	yards, err := yardsOf(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	// Whoever builds is there, also if nobody has seen the page since then. What was
	// before that does not count again.
	if err := g.countYards(ctx, tx, companyID, yards, g.now()); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE yard_books SET active_at = $2 WHERE company_id = $1`, companyID, g.now()); err != nil {
		return 0, err
	}
	return command(tx, yards)
}

func (g *Game) yardPrices() yardLevels { return g.prices.now.Load().yards }

// inGameTime returns the moment after some game time from now, as it is stored.
func (g *Game) inGameTime(d time.Duration) time.Time {
	return g.now().Add(g.clock.Real(d)).Truncate(time.Millisecond)
}

// BuyYard buys a small yard in another city, and returns its id. Without a site, it gets
// the free one nearest to the middle. As with everything for a yard, the player has to know
// the price, or nothing happens.
func (g *Game) BuyYard(ctx context.Context, companyID int64, city, site string, price sim.Money, key string) (int64, error) {
	if g.atlas[city] == nil {
		return 0, Invalid("choose a city from the list")
	}
	if g.isBehind(city) {
		return 0, ErrBorder
	}
	return g.withYards(ctx, companyID, key, map[string]any{"do": "buy yard", "city": city, "site": site, "price": price}, func(tx pgx.Tx, yards []*yard) (id int64, err error) {
		if slices.ContainsFunc(yards, func(y *yard) bool { return y.city == city }) {
			return 0, ErrHasYard
		}
		var wasThere bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM city_visit WHERE company_id = $1 AND city_id = $2)`, companyID, city).Scan(&wasThere); err != nil {
			return 0, err
		}
		if !wasThere { // or the owner has looked around with his own car
			if cities, err := g.carCities(ctx, tx, companyID); err != nil {
				return 0, err
			} else if wasThere = slices.Contains(cities, city); !wasThere {
				return 0, ErrNeverThere
			}
		}
		if err := lockMarket(ctx, tx, city); err != nil {
			return 0, err
		}
		place := &site
		if site == "" {
			var isTaken bool
			if place, isTaken, err = g.siteAtHome(ctx, tx, city); err != nil {
				return 0, err
			} else if isTaken {
				return 0, ErrNoLand
			}
		} else if err := freeSite(ctx, tx, city, site); err != nil {
			return 0, err
		}
		if price != g.yardPrices().price(sim.YardLand) {
			return 0, ErrOtherPrice
		}
		if err := tx.QueryRow(ctx, `INSERT INTO yard (company_id, city_id, since, paid, site_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`, companyID, city, g.now(), int64(price), place).Scan(&id); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "land", about{yard: &id, what: "Small yard"}, entry{"property", -price})
	})
}

// GrowYard makes a yard larger after some time. Until then, everything goes on.
func (g *Game) GrowYard(ctx context.Context, companyID, yardID int64, price sim.Money, key string) error {
	_, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "grow yard", "price": price}, func(tx pgx.Tx, y *yard) (int64, error) {
		grow := y.terms().Grow
		switch {
		case y.growsUntil != nil:
			return 0, ErrYardGrows
		case grow == nil:
			return 0, ErrLargestYard
		case price != g.yardPrices().price(grow.Price):
			return 0, ErrOtherPrice
		}
		until := g.inGameTime(grow.Takes)
		if err := g.spendOn(ctx, tx, companyID, "land", about{yard: &y.id, what: sizeNames[y.size.Next()]}, entry{"property", -price}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET paid = paid + $2, grows_since = $3, grows_until = $4 WHERE id = $1`, y.id, int64(price), g.now(), until); err != nil {
			return 0, err
		}
		if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "grows", size: y.size.Next()}); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, until, yardReady, yardReadyPayload{y.id, 0, until.UnixMilli()})
	})
	return err
}

var sizeNames = map[sim.YardSize]string{sim.SmallYard: "Small yard", sim.MediumYard: "Medium yard", sim.LargeYard: "Large yard"}

// LeaveYard gives up a yard in another city, with everything in it. It returns what the
// company gets back.
func (g *Game) LeaveYard(ctx context.Context, companyID, yardID int64, key string) (sim.Money, error) {
	back, err := g.closing(ctx, companyID, yardID, 0, key, map[string]any{"do": "leave yard"}, func(tx pgx.Tx, y *yard) (int64, error) {
		if y.isHome {
			return 0, ErrYardAtHome
		}
		sum := y.leaving(g.now())
		if _, err := tx.Exec(ctx, `DELETE FROM building WHERE yard_id = $1`, y.id); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET left_at = $2, grows_since = NULL, grows_until = NULL WHERE id = $1`, y.id, g.now()); err != nil {
			return 0, err
		}
		if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "left"}); err != nil {
			return 0, err
		}
		y.buildings = nil
		if err := g.closeWhatIsGone(ctx, tx, y); err != nil {
			return 0, err
		}
		return int64(sum), g.getBack(ctx, tx, companyID, "land", about{yard: &y.id, what: sizeNames[y.size]}, sum)
	})
	return sim.Money(back), err
}

// leaving is what comes back when a yard is given up at some moment, with everything in it.
func (y *yard) leaving(at time.Time) sim.Money {
	sum, stopped := y.paid, sim.Money(0)
	for _, b := range y.buildings {
		sum += b.Paid
		if b.isSite() {
			stopped += b.stopping(at)
		}
	}
	return sum*sim.PercentBack/100 + stopped
}

// tearing is the same for a building without its site.
func (b building) tearing() sim.Money { return b.Paid * sim.PercentBack / 100 }

// Back is what a player gets back until some moment. Lists of them are in the order of the
// time, and the first one counts that is not over yet, so the page needs no formula.
type Back struct {
	Amount sim.Money `json:"amount"`
	Until  *int64    `json:"until"` // null for the last one
}

// backs lists what comes back from now on, if the work on these buildings can still be
// stopped for free until some moment.
func backs(now time.Time, sites []building, at func(time.Time) sim.Money) (list []Back) {
	for _, b := range slices.SortedFunc(slices.Values(sites), func(a, b building) int { return a.Since.Compare(*b.Since) }) {
		if until := b.Since.Add(sim.StopFree); !until.Before(now) && (len(list) == 0 || *list[len(list)-1].Until < until.UnixMilli()) {
			list = append(list, Back{at(until), new(until.UnixMilli())})
		}
	}
	return append(list, Back{at(now.Add(sim.StopFree + time.Millisecond)), nil})
}

// getBack books a part of what was paid before.
func (g *Game) getBack(ctx context.Context, tx pgx.Tx, companyID int64, kind string, a about, sum sim.Money) error {
	if sum == 0 {
		return nil
	}
	return bookAll(ctx, tx, companyID, g.now(), kind, a, nil, entry{"property", sum})
}

// Build begins a new building, or the next level of the one that stands there.
func (g *Game) Build(ctx context.Context, companyID, yardID int64, plot int, kind sim.BuildingKind, price sim.Money, key string) error {
	if !slices.Contains(sim.BuildingKinds, kind) {
		return errWhatBuilding
	}
	_, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "build", "plot": plot, "kind": kind, "price": price}, func(tx pgx.Tx, y *yard) (int64, error) {
		terms := y.terms()
		if plot < 1 || plot > terms.Plots {
			return 0, errNoSuchPlot
		}
		b, level, sites, same := y.on(plot), 1, 0, 0
		for _, x := range y.buildings {
			if x.isSite() {
				sites++
			}
			if x.Kind == kind {
				same++
			}
		}
		if b != nil {
			level = b.Level + 1
		}
		switch {
		case b != nil && b.Kind != kind:
			return 0, ErrPlotTaken
		case b != nil && b.isSite():
			return 0, ErrSiteThere
		case level > len(kind.Levels()):
			return 0, ErrHighest
		case level > terms.Allows[kind].Level:
			return 0, ErrSmallYard
		case b == nil && same >= terms.Allows[kind].Count:
			return 0, ErrOnlySome
		case sites >= terms.Sites:
			return 0, ErrWorkersBusy
		}
		next := kind.Level(level)
		if price != g.yardPrices().price(next.Price) {
			return 0, ErrOtherPrice
		}
		until := g.inGameTime(next.Takes)
		if err := g.spendOn(ctx, tx, companyID, "building", about{yard: &y.id, what: levelName(kind, level)}, entry{"property", -price}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO building (yard_id, plot, kind, site_since, site_until, site_paid) VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (yard_id, plot) DO UPDATE SET site_since = excluded.site_since, site_until = excluded.site_until, site_paid = excluded.site_paid`,
			y.id, plot, kind, g.now(), until, int64(price)); err != nil {
			return 0, err
		}
		if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "site", plot: plot, kind: kind, level: level}); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, until, yardReady, yardReadyPayload{y.id, plot, until.UnixMilli()})
	})
	return err
}

// stopping is what comes back when the work on a building ends now.
func (b building) stopping(now time.Time) sim.Money {
	if now.Sub(*b.Since) <= sim.StopFree {
		return *b.SitePaid
	}
	return *b.SitePaid * sim.StopLater / 100
}

// StopBuilding ends the work on a plot. What was there before stays. It returns what the
// company gets back.
func (g *Game) StopBuilding(ctx context.Context, companyID, yardID int64, plot int, key string) (sim.Money, error) {
	back, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "stop building", "plot": plot}, func(tx pgx.Tx, y *yard) (int64, error) {
		b := y.on(plot)
		if b == nil || !b.isSite() || !b.Until.After(g.now()) {
			return 0, ErrNoSite
		}
		var err error
		if b.Level == 0 {
			_, err = tx.Exec(ctx, `DELETE FROM building WHERE yard_id = $1 AND plot = $2`, y.id, plot)
		} else {
			_, err = tx.Exec(ctx, `UPDATE building SET site_since = NULL, site_until = NULL, site_paid = NULL WHERE yard_id = $1 AND plot = $2`, y.id, plot)
		}
		if err != nil {
			return 0, err
		}
		if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "stopped", plot: plot, kind: b.Kind, level: b.Level + 1}); err != nil {
			return 0, err
		}
		sum := b.stopping(g.now())
		return int64(sum), g.getBack(ctx, tx, companyID, "building", about{yard: &y.id, what: levelName(b.Kind, b.Level+1)}, sum)
	})
	return sim.Money(back), err
}

// TearDown takes a building away. It returns what the company gets back.
func (g *Game) TearDown(ctx context.Context, companyID, yardID int64, plot int, key string) (sim.Money, error) {
	if plot < 1 || plot > sim.LargeYard.Terms().Plots {
		return 0, errNoSuchPlot
	}
	back, err := g.closing(ctx, companyID, yardID, plot, key, map[string]any{"do": "tear down", "plot": plot}, func(tx pgx.Tx, y *yard) (int64, error) {
		b := y.on(plot)
		if b == nil {
			return 0, ErrNoBuilding
		} else if b.isSite() {
			return 0, ErrStopFirst
		}
		if _, err := tx.Exec(ctx, `DELETE FROM building WHERE yard_id = $1 AND plot = $2`, y.id, plot); err != nil {
			return 0, err
		}
		sum := b.tearing()
		what := levelName(b.Kind, b.Level)
		if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "torn_down", plot: plot, kind: b.Kind, level: b.Level}); err != nil {
			return 0, err
		}
		y.buildings = slices.DeleteFunc(y.buildings, func(x building) bool { return x.Plot == plot })
		if err := g.closeWhatIsGone(ctx, tx, y); err != nil {
			return 0, err
		}
		return int64(sum), g.getBack(ctx, tx, companyID, "building", about{yard: &y.id, what: what}, sum)
	})
	return sim.Money(back), err
}

// closeWhatIsGone ends what only went on because of a building that is not there any more.
// The rest of the fuel is lost, but nobody has paid for it.
func (g *Game) closeWhatIsGone(ctx context.Context, tx pgx.Tx, y *yard) error {
	if y.best(sim.FuelStation).Tank == 0 && (y.tank.Ml > 0 || y.fuelComes != nil) {
		if _, err := tx.Exec(ctx, `UPDATE yard SET tank_ml = 0, tank_value = 0, ordered_ml = NULL, ordered_value = NULL, fuel_comes_at = NULL WHERE id = $1`, y.id); err != nil {
			return err
		}
	}
	if y.best(sim.Workshop).ServiceTrucks == 0 && y.callsAt != nil {
		if err := endCalls(ctx, tx, y.id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET calls_at = NULL WHERE id = $1`, y.id); err != nil {
			return err
		}
	}
	if y.ownLoads() == 0 && y.loadsAt != nil {
		return g.endOwnLoads(ctx, tx, y)
	}
	return nil
}

// finishInYard lets a building or new land be ready. It returns the company, or 0 if
// there is nothing to do any more.
func (g *Game) finishInYard(ctx context.Context, tx pgx.Tx, p yardReadyPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM yard WHERE id = $1`, p.YardID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("yard %d: %w", p.YardID, err)
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	yards, err := yardsOf(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == p.YardID })
	if i < 0 {
		return 0, nil // given up
	}
	y, at := yards[i], time.UnixMilli(p.At)
	if p.Plot == 0 {
		if y.growsUntil == nil || !y.growsUntil.Equal(at) {
			return 0, nil
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET size = $2, grows_since = NULL, grows_until = NULL WHERE id = $1`, y.id, y.size.Next()); err != nil {
			return 0, err
		}
		return companyID, remember(ctx, tx, y.id, at, yardChange{what: "grown", size: y.size.Next()})
	}
	b := y.on(p.Plot)
	if b == nil || !b.isSite() || !b.Until.Equal(at) {
		return 0, nil // the player has stopped it
	}
	if err := g.countYards(ctx, tx, companyID, yards, at); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE building SET level = level + 1, paid = paid + site_paid, site_since = NULL, site_until = NULL, site_paid = NULL WHERE yard_id = $1 AND plot = $2`, y.id, p.Plot); err != nil {
		return 0, err
	}
	if err := remember(ctx, tx, y.id, at, yardChange{what: "built", plot: p.Plot, kind: b.Kind, level: b.Level + 1}); err != nil {
		return 0, err
	}
	if err := g.openBooks(ctx, tx, companyID, at, *b.Since); err != nil {
		return 0, err
	}
	switch b.Kind {
	case sim.Depot:
		err = g.beginOwnLoads(ctx, tx, y, at)
	case sim.Workshop:
		if err = giveServiceTrucks(ctx, tx, y.id, sim.Workshop.Level(b.Level+1).ServiceTrucks); err == nil {
			err = g.givePlates(ctx, tx, companyID)
		}
		if err == nil {
			err = g.nextCalls(ctx, tx, y.id, at)
		}
		g.lookAround()
	}
	return companyID, err
}

// FinishedYard says what an admin has finished.
type FinishedYard struct {
	ID      int64    `json:"id"`
	City    string   `json:"city"`
	Company string   `json:"company"`
	What    []string `json:"what"` // such as "Workshop, level 2"
}

// FinishYard lets all work in a yard be ready now, for an admin. The also function runs in
// the same transaction.
func (g *Game) FinishYard(ctx context.Context, yardID int64, also func(tx pgx.Tx, f FinishedYard) error) error {
	var companyID int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		f := FinishedYard{ID: yardID}
		if err := tx.QueryRow(ctx, `SELECT c.id, c.name, y.city_id FROM yard y JOIN company c ON c.id = y.company_id WHERE y.id = $1 AND y.left_at IS NULL`, yardID).
			Scan(&companyID, &f.Company, &f.City); err != nil {
			return missing("yard", err)
		}
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		if err := lockYards(ctx, tx, companyID); err != nil {
			return err
		}
		yards, err := yardsOf(ctx, tx, companyID)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == yardID })
		if i < 0 {
			return fmt.Errorf("yard: %w", ErrNotFound)
		}
		y, now := yards[i], g.now()
		var plots []int
		if y.growsUntil != nil {
			f.What, plots = append(f.What, sizeNames[y.size.Next()]), append(plots, 0)
		}
		for _, b := range y.buildings {
			if b.isSite() {
				f.What, plots = append(f.What, levelName(b.Kind, b.Level+1)), append(plots, b.Plot)
			}
		}
		if len(plots) == 0 {
			return ErrNoSite
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET grows_until = $2 WHERE id = $1 AND grows_until IS NOT NULL`, yardID, now); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE building SET site_until = $2 WHERE yard_id = $1 AND site_until IS NOT NULL`, yardID, now); err != nil {
			return err
		}
		for _, plot := range plots { // the events for their real ends find nothing to do
			if _, err := g.finishInYard(ctx, tx, yardReadyPayload{yardID, plot, now.UnixMilli()}); err != nil {
				return err
			}
		}
		return also(tx, f)
	})
	if err == nil {
		g.yardsChanged(ctx, companyID)
		g.tellYardLoads(ctx, companyID)
	}
	return err
}

// YardView is a yard as its company sees it.
type YardView struct {
	ID         int64              `json:"id"`
	City       string             `json:"city"`
	Size       sim.YardSize       `json:"size"`
	IsHome     bool               `json:"isHome"`
	Site       *SiteView          `json:"site"`       // on the map. Null only in a city without any.
	MovePrice  sim.Money          `json:"movePrice"`  // for another place in the same city
	GrowsSince *int64             `json:"growsSince"` // both are null if it does not grow
	GrowsUntil *int64             `json:"growsUntil"`
	IsAsleep   bool               `json:"isAsleep"` // the money did not reach for the last bill
	Look       catalogue.YardLook `json:"look"`
	Owned      map[string]int     `json:"owned"` // everything that was bought for it, also what is put away
	Plots      []PlotView         `json:"plots"` // all of them
	Fuel       *YardFuel          `json:"fuel"`  // null without a fuel station
	Books      BooksView          `json:"books"`
	Back       []Back             `json:"back"` // for giving it up. Null for the one at home.
}

type PlotView struct {
	Plot  int               `json:"plot"` // from 1
	Kind  *sim.BuildingKind `json:"kind"` // null if it is free
	Level int               `json:"level"`
	Site  *BuildingSite     `json:"site"` // what is built there now, or null
	Back  []Back            `json:"back"` // for tearing it down. Null as long as nothing is finished.

	Guests []*GuestView `json:"guests"` // one for each stand of a museum, null for a free one. Null for other buildings.
}

type BuildingSite struct {
	Level     int    `json:"level"`
	StartedAt int64  `json:"startedAt"`
	EndsAt    int64  `json:"endsAt"`
	Back      []Back `json:"back"` // for stopping the work
}

func milli(t *time.Time) *int64 {
	if t == nil {
		return nil
	}
	return new(t.UnixMilli())
}

// Yards returns the yards of a company with everything that only the owner may know. The
// one at home is the first.
func (g *Game) Yards(ctx context.Context, companyID int64) ([]YardView, error) {
	list := []YardView{}
	yards, err := yardsOf(ctx, g.db, companyID)
	if err != nil {
		return nil, err
	}
	books, err := readBooks(ctx, g.db, companyID)
	if err != nil {
		return nil, err
	}
	now := g.now()
	for _, y := range yards {
		v := YardView{ID: y.id, City: y.city, Size: y.size, IsHome: y.isHome, Site: siteView(y.site), MovePrice: g.movePrice(y), GrowsSince: milli(y.growsSince), GrowsUntil: milli(y.growsUntil),
			Look: y.look, Owned: y.owned, Fuel: g.fuelIn(y), Books: g.booksOf(y, books)}
		v.IsAsleep = books != nil && books.isAsleep && y.isBuilt()
		if !y.isHome {
			v.Back = backs(now, slices.DeleteFunc(slices.Clone(y.buildings), func(b building) bool { return !b.isSite() }), y.leaving)
		}
		for i := range y.terms().Plots {
			p := PlotView{Plot: i + 1}
			if b := y.on(p.Plot); b != nil {
				p.Kind, p.Level, p.Guests = &b.Kind, b.Level, b.guestViews()
				if b.isSite() {
					p.Site = &BuildingSite{b.Level + 1, b.Since.UnixMilli(), b.Until.UnixMilli(), backs(now, []building{*b}, b.stopping)}
				}
				if b.Level > 0 {
					p.Back = []Back{{b.tearing(), nil}}
				}
			}
			v.Plots = append(v.Plots, p)
		}
		list = append(list, v)
	}
	return list, nil
}

// isBuilt reports whether at least one building is finished.
func (y *yard) isBuilt() bool {
	return slices.ContainsFunc(y.buildings, func(b building) bool { return b.Level > 0 })
}

// VisitedYards are those of a company as everybody sees them. No number that belongs to
// the owner is in them, not even when something will be finished.
type VisitedYards struct {
	Name  string       `json:"name"` // of the company
	Yards []PublicYard `json:"yards"`
}

type PublicYard struct {
	ID     int64              `json:"id"`
	City   string             `json:"city"`
	Size   sim.YardSize       `json:"size"`
	IsHome bool               `json:"isHome"`
	Site   *SiteView          `json:"site"`
	Look   catalogue.YardLook `json:"look"`
	Plots  []PublicPlot       `json:"plots"`
	Growth *int               `json:"growth"` // how far the new land is, from 1 to 3, or null
}

type PublicPlot struct {
	Plot  int               `json:"plot"`
	Kind  *sim.BuildingKind `json:"kind"`
	Level int               `json:"level"`
	Site  *PublicSite       `json:"site"`

	Guests []*GuestView `json:"guests"` // the same as for the owner
}

type PublicSite struct {
	Level int `json:"level"`
	Step  int `json:"step"` // how far it looks, from 1 to 3
}

// stepOf says how far some work looks. All three steps take the same time.
func stepOf(since, until, now time.Time) int {
	return min(1+int(3*now.Sub(since)/max(until.Sub(since), 1)), 3)
}

// VisitYards returns the yards of any company for a visitor.
func (g *Game) VisitYards(ctx context.Context, companyID int64) (VisitedYards, error) {
	v := VisitedYards{Yards: []PublicYard{}}
	if err := g.db.QueryRow(ctx, `SELECT name FROM company WHERE id = $1`, companyID).Scan(&v.Name); err != nil {
		return v, missing("company", err)
	}
	yards, err := yardsOf(ctx, g.db, companyID)
	if err != nil {
		return v, err
	}
	now := g.now()
	for _, y := range yards {
		p := PublicYard{ID: y.id, City: y.city, Size: y.size, IsHome: y.isHome, Site: siteView(y.site), Look: y.look}
		if y.growsUntil != nil {
			p.Growth = new(stepOf(*y.growsSince, *y.growsUntil, now))
		}
		for i := range y.terms().Plots {
			plot := PublicPlot{Plot: i + 1}
			if b := y.on(plot.Plot); b != nil {
				plot.Kind, plot.Level, plot.Guests = &b.Kind, b.Level, b.guestViews()
				if b.isSite() {
					plot.Site = &PublicSite{b.Level + 1, stepOf(*b.Since, *b.Until, now)}
				}
			}
			p.Plots = append(p.Plots, plot)
		}
		v.Yards = append(v.Yards, p)
	}
	return v, nil
}

// DressYard changes the look of a yard. The player has to know the price, or nothing
// happens. Whatever was bought once can be put away and taken out again for free.
func (g *Game) DressYard(ctx context.Context, companyID, yardID int64, look catalogue.YardLook, price sim.Money, key string) error {
	_, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "dress yard", "look": look, "price": price}, func(tx pgx.Tx, y *yard) (int64, error) {
		var sizes []string
		for _, s := range sim.YardSizes[:slices.Index(sim.YardSizes, y.size)+1] {
			sizes = append(sizes, string(s))
		}
		clean, err := catalogue.CleanYard(look, sizes, y.isHome)
		if err != nil {
			return 0, Invalid(err.Error())
		}
		costs, owned := clean.Buy(y.owned)
		if sim.Money(costs)*sim.Euro != price {
			return 0, ErrOtherPrice
		}
		if price > 0 {
			if err := g.spendOn(ctx, tx, companyID, "decoration", about{yard: &y.id}, entry{"decoration", -price}); err != nil {
				return 0, err
			}
			if err := remember(ctx, tx, y.id, g.now(), yardChange{what: "look", look: clean}); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE yard SET look = $2, owned = $3 WHERE id = $1`, y.id, clean, owned)
		return 0, err
	})
	return err
}
