package game

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/houses"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// HomeView is everything about the home of a player. Nobody else ever sees it.
type HomeView struct {
	Kind      string             `json:"kind"`
	City      string             `json:"city"`
	Address   *houses.House      `json:"address"` // null only in a city without a list of houses
	Look      catalogue.HomeLook `json:"look"`
	Owned     map[string]int     `json:"owned"` // everything that was bought for it, also what is put away
	Money     sim.Money          `json:"money"`
	Wage      WageView           `json:"wage"`
	Statement []HomeMoney        `json:"statement"` // newest first
	Help      HomeHelpView       `json:"help"`
	Memories  Memories           `json:"memories"`
}

// WageView is what the company pays the player, and what stays in it.
type WageView struct {
	Amount     sim.Money `json:"amount"`
	Step       sim.Money `json:"step"`
	Most       sim.Money `json:"most"`
	BillsAYear int       `json:"billsAYear"`
	NextAt     *int64    `json:"nextAt"`
	Ready      sim.Money `json:"ready"` // since their bills, and paid as soon as the page tells that the player is there
	Waits      *string   `json:"waits"` // money or away: why the last one was not paid
	Keeps      sim.Money `json:"keeps"` // what has to be left after the wage
	Reserve    sim.Money `json:"reserve"`
	Due        HomeDue   `json:"due"`
	Days       int       `json:"days"` // game days, for which everything in due is
	Balance    sim.Money `json:"balance"`
	LastWeek   sim.Money `json:"lastWeek"`
}

// HomeMoney is a line in the statement of the private money.
type HomeMoney struct {
	ID      int64          `json:"id"`
	At      int64          `json:"at"`
	Kind    string         `json:"kind"` // wage or things
	Amount  sim.Money      `json:"amount"`
	Balance sim.Money      `json:"balance"`
	Things  map[string]int `json:"things"`
}

// HomeHelpView says what the three things do, with a number for each level.
type HomeHelpView struct {
	Bed     HelpMinutes `json:"bed"`
	Desk    HelpMinutes `json:"desk"`
	Kitchen HelpPercent `json:"kitchen"`
}

type HelpMinutes struct {
	Level   int   `json:"level"`
	Minutes []int `json:"minutes"`
}

type HelpPercent struct {
	Level   int       `json:"level"`
	Percent []float64 `json:"percent"`
}

func helpView(h sim.HomeHelp) HomeHelpView {
	minutes := func(list []time.Duration) (m []int) {
		for _, d := range list {
			m = append(m, int(d.Minutes()))
		}
		return m
	}
	var percent []float64
	for _, n := range sim.KitchenSaves {
		percent = append(percent, float64(n)/10)
	}
	return HomeHelpView{HelpMinutes{h.Bed, minutes(sim.BedRest[:])}, HelpMinutes{h.Desk, minutes(sim.DeskSaves[:])}, HelpPercent{h.Kitchen, percent}}
}

// Memories cost nothing. They only say what there is, because everything about them has its own place already.
type Memories struct {
	Letters   []Memory      `json:"letters"`
	Postcards []Memory      `json:"postcards"`
	Sights    []Memory      `json:"sights"` // that the player has seen with the small car
	Badges    []Memory      `json:"badges"` // of great roads
	Models    []ModelMemory `json:"models"`
}

type Memory struct {
	ID string `json:"id"`
	At int64  `json:"at"`
}

// ModelMemory is a model of which the company has ever had a vehicle.
type ModelMemory struct {
	Kind  string `json:"kind"` // truck, van, train, plane, boat or car
	Model string `json:"model"`
	At    int64  `json:"at"` // of the first one
}

// What a company buys and sells is not what it earns. So these do not count for how a week was.
const notEarned = `('capital', 'correction', 'vehicle', 'sale', 'deposit', 'decoration', 'advert', 'land', 'building', 'plate', 'barn', 'carrier', 'wagons', 'school', 'own_wage')`

// Home returns that of a company.
func (g *Game) Home(ctx context.Context, companyID int64) (v HomeView, err error) {
	h, err := readHome(ctx, g.db, companyID)
	if err != nil {
		return v, err
	}
	now := g.now()
	v = HomeView{Kind: h.kind, City: h.city, Look: h.look, Owned: h.owned, Money: h.private, Help: helpView(h.look.Help())}
	if h.house != nil {
		if house, ok := houses.ByID(*h.house); ok {
			v.Address = &house
		}
	}
	v.Wage = WageView{Amount: h.wage, Step: sim.WageStep, Most: sim.MostWage, BillsAYear: int(sim.GameYear / (sim.YardBillDays * 24 * time.Hour)), NextAt: milli(h.next), Ready: h.ready, Waits: h.waits, Reserve: sim.WageReserve,
		Days: int(g.gameTime(sim.DispatcherWaits).Hours() / 24), Balance: h.cash}
	if v.Wage.Due, err = g.dueUntil(ctx, g.db, companyID, now.Add(sim.DispatcherWaits)); err != nil {
		return v, err
	}
	v.Wage.Keeps = v.Wage.Due.sum() + sim.WageReserve
	if err := g.db.QueryRow(ctx, `SELECT coalesce(sum(e.amount), 0)::bigint FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'cash'
		WHERE t.company_id = $1 AND t.at > $2 AND t.kind NOT IN `+notEarned, companyID, now.Add(-g.clock.Real(sim.YardBillDays*24*time.Hour))).Scan(&v.Wage.LastWeek); err != nil {
		return v, err
	}
	if v.Statement, err = g.privateMoney(ctx, companyID); err != nil {
		return v, err
	}
	v.Memories, err = g.memories(ctx, companyID)
	return v, err
}

func (g *Game) privateMoney(ctx context.Context, companyID int64) ([]HomeMoney, error) {
	rows, err := g.db.Query(ctx, `SELECT * FROM (SELECT t.id, t.at, t.kind, e.amount, (sum(e.amount) OVER (ORDER BY t.id))::bigint, t.what
			FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'private' WHERE t.company_id = $1) ORDER BY id DESC LIMIT $2`, companyID, homeList)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (m HomeMoney, err error) {
		var at time.Time
		var kind string
		var what *string
		if err := row.Scan(&m.ID, &at, &kind, &m.Amount, &m.Balance, &what); err != nil {
			return m, err
		}
		m.At, m.Kind, m.Things = at.UnixMilli(), "wage", map[string]int{}
		if kind == "home" && what != nil {
			m.Kind = "things"
			return m, json.Unmarshal([]byte(*what), &m.Things)
		}
		return m, nil
	})
	return listed(list), err
}

// memories reads what the company has anyway, the oldest first.
func (g *Game) memories(ctx context.Context, companyID int64) (m Memories, err error) {
	read := func(query string) []Memory {
		if err != nil {
			return nil
		}
		var rows pgx.Rows
		if rows, err = g.db.Query(ctx, query+` WHERE company_id = $1 ORDER BY 2, 1`, companyID); err != nil {
			return nil
		}
		var list []Memory
		list, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (m Memory, err error) {
			var at time.Time
			err = row.Scan(&m.ID, &at)
			m.At = at.UnixMilli()
			return m, err
		})
		return listed(list)
	}
	m = Memories{Letters: read(`SELECT id, at FROM letter`), Postcards: read(`SELECT place_id, at FROM postcard`), Sights: read(`SELECT sight, at FROM car_seen`), Badges: read(`SELECT road, at FROM great_road`)}
	if err != nil {
		return m, err
	}
	rows, err := g.db.Query(ctx, `SELECT type AS kind, model, min(since) AS at FROM truck WHERE company_id = $1 GROUP BY type, model
		UNION ALL SELECT '', model, min(bought_at) FROM carrier WHERE company_id = $1 GROUP BY model
		UNION ALL SELECT 'car', model, min(since) FROM owner_car WHERE company_id = $1 GROUP BY model ORDER BY at, model`, companyID)
	if err != nil {
		return m, err
	}
	m.Models, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (x ModelMemory, err error) {
		var at time.Time
		err = row.Scan(&x.Kind, &x.Model, &at)
		if x.At = at.UnixMilli(); x.Kind == "" {
			x.Kind = kindOfCarrier(x.Model)
		}
		return x, err
	})
	m.Models = listed(m.Models)
	return m, err
}

// kindOfCarrier says whether a model is a train, a plane or a boat.
func kindOfCarrier(model string) string {
	for _, k := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat} {
		if _, ok := k.Model(model); ok {
			return k.ID
		}
	}
	return ""
}
