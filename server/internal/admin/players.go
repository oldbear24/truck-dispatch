package admin

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Player is an account with its company.
type Player struct {
	ID              int64        `json:"id"` // of the account
	Username        string       `json:"username"`
	IsAdmin         bool         `json:"isAdmin"`
	SignedUpAt      int64        `json:"signedUpAt"`
	LastVisitAt     *int64       `json:"lastVisitAt"` // accurate to one hour, null if nobody knows
	HasRecoveryCode bool         `json:"hasRecoveryCode"`
	Lock            *Lock        `json:"lock"` // null if the player may sign in
	Company         game.Company `json:"company"`
	Balance         sim.Money    `json:"balance"`
	Trucks          []Truck      `json:"trucks"`
	Trailers        []Trailer    `json:"trailers"`

	Yards []game.PublicYard `json:"yards"` // as every visitor sees them
}

type Lock struct {
	Since  int64  `json:"since"`
	Reason string `json:"reason"`
}

type Truck struct {
	ID     int64   `json:"id"`
	Number int     `json:"number"`
	Type   string  `json:"type"` // "truck" or "van"
	Name   string  `json:"name"`
	City   *string `json:"city"` // null while on a trip, like the place
	Place  *string `json:"place"`
	Trip   *Trip   `json:"trip"`

	Stop    *game.StopRef `json:"stop"`    // where it stands on the road, null for most
	HasNext bool          `json:"hasNext"` // has booked a load after the trip
	Trouble *string       `json:"trouble"` // why it is stuck, null if all is well

	Model    string         `json:"model"`
	Look     catalogue.Look `json:"look"`
	Driver   *string        `json:"driver"` // name, null when nobody drives it
	IsLeased bool           `json:"isLeased"`

	Trailer *sim.TrailerKind `json:"trailer"` // behind it, null without one
}

type Trailer struct {
	ID       int64           `json:"id"`
	Number   int             `json:"number"`
	Kind     sim.TrailerKind `json:"kind"`
	City     *string         `json:"city"`  // where it stands, null behind a truck
	Truck    *int64          `json:"truck"` // that pulls it
	IsLeased bool            `json:"isLeased"`
}

type Trip struct {
	From      string  `json:"from"` // city
	To        string  `json:"to"`
	FromPlace *string `json:"fromPlace"` // null if it started before there were places
	ToPlace   *string `json:"toPlace"`
	Cargo     *string `json:"cargo"` // null when empty
	ArrivesAt int64   `json:"arrivesAt"`
}

type Players struct {
	Total   int      `json:"total"` // that match, also on other pages
	Players []Player `json:"players"`
}

const playersPage = 50

// Search finds players by a part of the username or of the company name.
func (a *Admin) Search(ctx context.Context, text string, offset int) (Players, error) {
	// Not LIKE, because names may contain an underscore.
	return a.players(ctx, `position(lower($1) IN lower(a.username)) > 0 OR position(lower($1) IN lower(c.name)) > 0`, text, offset)
}

func (a *Admin) player(ctx context.Context, where string, id int64) (Player, error) {
	found, err := a.players(ctx, where, id, 0)
	if err != nil {
		return Player{}, err
	}
	if len(found.Players) == 0 {
		return Player{}, fmt.Errorf("player: %w", game.ErrNotFound)
	}
	return found.Players[0], nil
}

func (a *Admin) byAccount(ctx context.Context, id int64) (Player, error) {
	return a.player(ctx, `a.id = $1`, id)
}

func (a *Admin) byCompany(ctx context.Context, id int64) (Player, error) {
	return a.player(ctx, `c.id = $1`, id)
}

func (a *Admin) players(ctx context.Context, where string, arg any, offset int) (Players, error) {
	list := Players{Players: []Player{}}
	from := ` FROM account a JOIN company c ON c.id = a.company_id WHERE ` + where
	if err := a.db.QueryRow(ctx, `SELECT count(*)`+from, arg).Scan(&list.Total); err != nil {
		return list, err
	}
	rows, err := a.db.Query(ctx, `SELECT a.id, a.username, a.created_at, a.last_visit_at, a.recovery_hash IS NOT NULL, a.locked_at, a.lock_reason,
			c.id, c.name, c.home_city, ARRAY(SELECT k.id FROM truck k WHERE k.company_id = c.id AND k.gone_at IS NULL ORDER BY k.id)`+from+`
		ORDER BY lower(a.username) LIMIT $2 OFFSET $3`, arg, playersPage, max(offset, 0))
	if err != nil {
		return list, err
	}
	var trucks []int64
	owner := map[int64]int{}
	found, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (p Player, err error) {
		var created time.Time
		var visited, locked *time.Time
		var reason *string
		var ids []int64
		err = row.Scan(&p.ID, &p.Username, &created, &visited, &p.HasRecoveryCode, &locked, &reason, &p.Company.ID, &p.Company.Name, &p.Company.HomeCity, &ids)
		p.IsAdmin, p.SignedUpAt, p.Trucks, p.Trailers = a.Is(p.ID), created.UnixMilli(), []Truck{}, []Trailer{}
		if visited != nil {
			p.LastVisitAt = new(visited.UnixMilli())
		}
		if locked != nil {
			p.Lock = &Lock{locked.UnixMilli(), *reason}
		}
		owner[p.Company.ID] = len(owner)
		trucks = append(trucks, ids...)
		return p, err
	})
	if err != nil || len(found) == 0 {
		return list, err
	}
	list.Players = found
	for i := range found {
		if found[i].Balance, err = a.game.Balance(ctx, found[i].Company.ID); err != nil {
			return list, err
		}
		trailers, err := a.game.Trailers(ctx, found[i].Company.ID)
		if err != nil {
			return list, err
		}
		yards, err := a.game.VisitYards(ctx, found[i].Company.ID)
		if err != nil {
			return list, err
		}
		found[i].Yards = yards.Yards
		for _, r := range trailers {
			found[i].Trailers = append(found[i].Trailers, Trailer{r.ID, r.Number, r.Kind, r.City, r.Truck, r.Lease != nil})
		}
	}
	if len(trucks) == 0 { // the game would return all of them
		return list, nil
	}
	// Seen as a stranger: what a load pays stays between customer and owner.
	views, err := a.game.Trucks(ctx, 0, trucks...)
	if err != nil {
		return list, err
	}
	booked, trouble, err := a.nextAndTrouble(ctx, trucks)
	if err != nil {
		return list, err
	}
	drivers, leased, err := a.driversAndLeases(ctx, trucks)
	if err != nil {
		return list, err
	}
	for _, v := range views {
		k := Truck{ID: v.ID, Number: v.Number, Type: v.Type, Name: v.Name, City: v.CityID, Place: v.PlaceID, HasNext: booked[v.ID],
			Model: v.Model, Look: v.Look, Driver: drivers[v.ID], IsLeased: leased[v.ID], Trailer: v.Trailer}
		switch {
		case v.Trip != nil:
			first, last := v.Trip.Legs[0], v.Trip.Legs[len(v.Trip.Legs)-1]
			k.Trip = &Trip{v.Trip.From, v.Trip.To, first.FromPlace, last.ToPlace, v.Trip.Cargo, v.Trip.ArrivesAt}
			if text, stuck := trouble[v.Trip.ID]; stuck {
				k.Trouble = &text
			} else if a.game.Now().Sub(time.UnixMilli(v.Trip.ArrivesAt)) > late {
				k.Trouble = new("the truck should have arrived already")
			}
		case v.At != nil:
			k.Stop = &v.At.Stop
		case v.CityID == nil:
			k.Trouble = new("the truck is neither in a city nor on a trip")
		}
		p := &found[owner[v.CompanyID]]
		p.Trucks = append(p.Trucks, k)
	}
	return list, nil
}

// late is how far the server may be behind before somebody should have a look.
const late = 5 * time.Minute

// nextAndTrouble returns which trucks have a next load, and the errors of the
// trips that cannot go on.
func (a *Admin) nextAndTrouble(ctx context.Context, trucks []int64) (booked map[int64]bool, trouble map[int64]string, err error) {
	booked, trouble = map[int64]bool{}, map[int64]string{}
	rows, err := a.db.Query(ctx, `SELECT truck_id FROM booking WHERE state = 'waiting' AND truck_id = ANY ($1)`, trucks)
	if err != nil {
		return nil, nil, err
	}
	var id int64
	if _, err := pgx.ForEachRow(rows, []any{&id}, func() error { booked[id] = true; return nil }); err != nil {
		return nil, nil, err
	}
	rows, err = a.db.Query(ctx, `SELECT (payload->>'tripId')::bigint, coalesce(last_error, '') FROM game_event
		WHERE done_at IS NULL AND kind = 'segment_end' AND attempts > 0`)
	if err != nil {
		return nil, nil, err
	}
	var text string
	_, err = pgx.ForEachRow(rows, []any{&id, &text}, func() error { trouble[id] = text; return nil })
	return booked, trouble, err
}

// Order is what every action has in common. Whatever touches a player's money
// or access to the account needs the password of the admin.
type Order struct {
	AdminPassword string `json:"adminPassword"`
	Reason        string `json:"reason"`
}

func (a *Admin) confirm(ctx context.Context, me account.Me, o Order) error {
	return a.accounts.Confirm(ctx, me.AccountID, o.AdminPassword)
}

// GivePassword gives a player a new password, which is not stored anywhere.
func (a *Admin) GivePassword(ctx context.Context, me account.Me, id int64, o Order) (Player, string, error) {
	reason, err := optional(o.Reason)
	if err != nil {
		return Player{}, "", err
	}
	if err := a.confirm(ctx, me, o); err != nil {
		return Player{}, "", err
	}
	if a.Is(id) {
		return Player{}, "", errNotAnAdmin
	}
	password, err := a.accounts.GivePassword(ctx, id, func(tx pgx.Tx, username string) error {
		return a.record(ctx, tx, me, Entry{Action: "password", Subject: username, Reason: reason})
	})
	if err != nil {
		return Player{}, "", err
	}
	p, err := a.byAccount(ctx, id)
	return p, password, err
}

type lockState struct {
	Locked bool   `json:"locked"`
	Reason string `json:"reason,omitempty"`
}

// Lock keeps a player out, who reads the reason at sign-in.
func (a *Admin) Lock(ctx context.Context, me account.Me, id int64, o Order) (Player, error) {
	if err := a.confirm(ctx, me, o); err != nil {
		return Player{}, err
	}
	if a.Is(id) {
		return Player{}, errNotAnAdmin
	}
	if err := a.accounts.Lock(ctx, id, o.Reason, func(tx pgx.Tx, username string, before *string, after string) error {
		var was lockState
		if before != nil {
			was = lockState{true, *before}
		}
		return a.record(ctx, tx, me, Entry{Action: "lock", Subject: username, Before: was, After: lockState{true, after}, Reason: after})
	}); err != nil {
		return Player{}, err
	}
	return a.byAccount(ctx, id)
}

func (a *Admin) Unlock(ctx context.Context, me account.Me, id int64, o Order) (Player, error) {
	reason, err := optional(o.Reason)
	if err != nil {
		return Player{}, err
	}
	if err := a.confirm(ctx, me, o); err != nil {
		return Player{}, err
	}
	if err := a.accounts.Unlock(ctx, id, func(tx pgx.Tx, username, before string) error {
		return a.record(ctx, tx, me, Entry{Action: "unlock", Subject: username, Before: lockState{true, before}, After: lockState{}, Reason: reason})
	}); err != nil {
		return Player{}, err
	}
	return a.byAccount(ctx, id)
}

// because adds the reason to a message for a player, if there is one.
func because(text, reason string) string {
	if reason != "" {
		text += " Reason: " + reason
	}
	return text
}

// Rename gives a company another name. The player gets a message with the
// reason.
func (a *Admin) Rename(ctx context.Context, me account.Me, companyID int64, name, reason string) (Player, error) {
	reason, err := optional(reason)
	if err != nil {
		return Player{}, err
	}
	type named struct {
		Name string `json:"name"`
	}
	if err := a.game.Rename(ctx, companyID, name, func(tx pgx.Tx, before, after game.Company) error {
		text := fmt.Sprintf("An admin has renamed your company from %s to %s.", before.Name, after.Name)
		if err := a.game.Tell(ctx, tx, companyID, because(text, reason)); err != nil {
			return err
		}
		return a.record(ctx, tx, me, Entry{Action: "rename", Subject: before.Name, Before: named{before.Name}, After: named{after.Name}, Reason: reason})
	}); err != nil {
		return Player{}, err
	}
	return a.byCompany(ctx, companyID)
}

// Correct gives money to a company or takes some. A repeated key changes
// nothing.
func (a *Admin) Correct(ctx context.Context, me account.Me, companyID int64, amount sim.Money, key string, o Order) (Player, error) {
	reason, err := game.CleanText(o.Reason, "reason", 3, 200)
	if err != nil {
		return Player{}, err
	}
	if err := a.confirm(ctx, me, o); err != nil {
		return Player{}, err
	}
	p, err := a.byCompany(ctx, companyID)
	if err != nil {
		return Player{}, err
	}
	e := Entry{Action: "money", Subject: p.Company.Name, After: map[string]sim.Money{"amount": amount}, Reason: reason, key: &key}
	if err := a.once(ctx, me, e, func() error {
		return a.game.Correct(ctx, companyID, amount, reason, func(tx pgx.Tx, c game.Company, before, after sim.Money) error {
			e.Subject = c.Name
			e.Before, e.After = map[string]sim.Money{"balance": before}, map[string]sim.Money{"amount": amount, "balance": after}
			return a.record(ctx, tx, me, e)
		})
	}); err != nil {
		return Player{}, err
	}
	return a.byCompany(ctx, companyID)
}

// Spot is where a truck should stand. Without a place, it is the main one of the
// city.
type Spot struct {
	City  string `json:"city"`
	Place string `json:"place"`
}

func movedText(ctx context.Context, tx pgx.Tx, was game.TruckMove, place string) (string, error) {
	var city, name string
	if err := tx.QueryRow(ctx, `SELECT c.name, p.name FROM place p JOIN city c ON c.id = p.city_id WHERE p.id = $1`, place).Scan(&city, &name); err != nil {
		return "", err
	}
	text := fmt.Sprintf("An admin has moved %s to %s, %s.", was.Name, city, name)
	if was.Trip != nil {
		var to string
		if err := tx.QueryRow(ctx, `SELECT name FROM city WHERE id = $1`, was.Trip.To).Scan(&to); err != nil {
			return "", err
		}
		text += fmt.Sprintf(" Its trip to %s is over. You neither get nor pay anything for it.", to)
	}
	if was.Next != nil {
		text += " Its next load is cancelled."
	}
	if was.AfterNext != nil {
		text += " The one after it, too."
	}
	return text, nil
}

// MoveTruck puts a truck somewhere and ends whatever it was doing. The player
// gets a message with the reason.
func (a *Admin) MoveTruck(ctx context.Context, me account.Me, truckID int64, to Spot, reason string) (Player, error) {
	reason, err := optional(reason)
	if err != nil {
		return Player{}, err
	}
	var companyID int64
	err = a.game.MoveTruck(ctx, truckID, to.City, to.Place, func(tx pgx.Tx, was game.TruckMove, place string) error {
		companyID = was.Company.ID
		text, err := movedText(ctx, tx, was, place)
		if err != nil {
			return err
		}
		if err := a.game.Tell(ctx, tx, companyID, because(text, reason)); err != nil {
			return err
		}
		return a.record(ctx, tx, me, Entry{Action: "move_truck", Subject: fmt.Sprintf("%s %d of %s", was.Type, was.Number, was.Company.Name),
			Before: was, After: Spot{to.City, place}, Reason: reason,
			Spoiler: was.Next != nil || was.Trip != nil && was.Trip.Load != nil}) // with the pay of a load
	})
	if err != nil {
		return Player{}, err
	}
	return a.byCompany(ctx, companyID)
}
