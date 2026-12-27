package game

import (
	"context"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var ErrCompanyNameTaken = errors.New("another company has this name, choose a different one")

// Invalid is an input that the player can correct. Its text says how.
type Invalid string

func (e Invalid) Error() string { return string(e) }

type Company struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	HomeCity string `json:"homeCity"`
}

// FoundCompany creates a company with its start capital and first truck,
// parked in the home city. The also function runs in the same transaction.
func (g *Game) FoundCompany(ctx context.Context, name, homeCity string, also func(tx pgx.Tx, companyID int64) error) error {
	name = strings.Join(strings.Fields(name), " ")
	if n := utf8.RuneCountInString(name); n < 3 || n > 40 {
		return Invalid("the company name needs 3 to 40 characters")
	}
	if strings.ContainsFunc(name, func(r rune) bool { return !unicode.IsPrint(r) }) {
		return Invalid("the company name contains characters that cannot be shown")
	}
	var truckID int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		now := g.now()
		var id int64
		err := tx.QueryRow(ctx, `INSERT INTO company (name, home_city, created_at) VALUES ($1, $2, $3) RETURNING id`,
			name, homeCity, now).Scan(&id)
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok {
			switch pg.ConstraintName {
			case "company_name":
				return ErrCompanyNameTaken
			case "company_home_city_fkey":
				return Invalid("choose a home city from the list")
			}
		}
		if err != nil {
			return err
		}
		rested := sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}
		if err := tx.QueryRow(ctx, `INSERT INTO truck (company_id, number, city_id, hours, hours_at)
			VALUES ($1, 1, $2, $3, $4) RETURNING id`, id, homeCity, rested, now).Scan(&truckID); err != nil {
			return err
		}
		if err := book(ctx, tx, id, now, "capital", nil, entry{"capital", sim.StartCapital}); err != nil {
			return err
		}
		return also(tx, id)
	})
	if err == nil {
		g.OnTruckChange(truckID)
	}
	return err
}
