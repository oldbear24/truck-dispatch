// Package admin is the panel of the server's owner: who may use it, what it can
// do, and the log of everything that somebody did with it.
//
// The owner plays too. So nothing here may show the character of a city, and
// what could tell something about one is marked as a spoiler.
package admin

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

type Config struct {
	Names   string // usernames, separated by commas
	Version string // of the server, empty if nobody knows
	Router  Router // nil if there is none
}

// Router is the routing engine, as far as the panel is interested in it.
type Router interface {
	Status(ctx context.Context) error
}

type Admin struct {
	db       *pgxpool.Pool
	game     *game.Game
	accounts *account.Accounts
	cfg      Config
	started  time.Time
	ids      map[int64]bool // accounts of the admins
}

// New decides who is an admin until the server stops: the accounts that exist
// now and have one of the names. Nobody can take the others at sign-up.
func New(ctx context.Context, db *pgxpool.Pool, g *game.Game, accounts *account.Accounts, cfg Config) (*Admin, error) {
	a := &Admin{db: db, game: g, accounts: accounts, cfg: cfg, started: g.Now(), ids: map[int64]bool{}}
	var names []string
	for name := range strings.SplitSeq(cfg.Names, ",") {
		if name = strings.ToLower(strings.TrimSpace(name)); name != "" && !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	accounts.Reserve(names)
	if len(names) == 0 {
		slog.Info("no admins, because ADMIN is empty")
		return a, nil
	}
	rows, err := db.Query(ctx, `SELECT id, username, locked_at IS NOT NULL FROM account WHERE lower(username) = ANY ($1) ORDER BY id`, names)
	if err != nil {
		return nil, err
	}
	var id int64
	var username string
	var locked bool
	_, err = pgx.ForEachRow(rows, []any{&id, &username, &locked}, func() error {
		a.ids[id] = true
		names = slices.DeleteFunc(names, func(n string) bool { return n == strings.ToLower(username) })
		if locked {
			slog.Warn("this admin is locked and cannot sign in", "username", username)
		} else {
			slog.Info("this player is an admin", "username", username)
		}
		return nil
	})
	for _, name := range names {
		slog.Warn("this name in ADMIN has no account, so nobody is an admin with it, and nobody can sign up with it. "+
			"To use it, take it out of ADMIN, sign up, put it back and restart the server", "username", name)
	}
	return a, err
}

// Is reports whether an account belongs to an admin.
func (a *Admin) Is(accountID int64) bool { return a != nil && a.ids[accountID] }

// errNotAnAdmin keeps admins from locking themselves or each other out.
const errNotAnAdmin = game.Invalid("this is not possible for an admin, take the name out of ADMIN first")
