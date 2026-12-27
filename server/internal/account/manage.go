package account

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// What only the admin panel does with accounts. Each command runs an also
// function in the same transaction, which writes the log.

// Locked is the answer to a player with the right password or recovery code.
type Locked struct{ Reason string }

func (e Locked) Error() string { return "this account is locked: " + strings.TrimRight(e.Reason, ".") }

// Reserve keeps usernames from being taken at sign-up. Call it before the
// server answers requests.
func (a *Accounts) Reserve(usernames []string) {
	a.reserved = map[string]bool{}
	for _, name := range usernames {
		a.reserved[strings.ToLower(name)] = true
	}
}

// Confirm checks the password of somebody who is signed in.
func (a *Accounts) Confirm(ctx context.Context, accountID int64, password string) error {
	_, err := a.confirm(ctx, accountID, password)
	return err
}

// lockRow reads an account and keeps others from changing it.
func lockRow(ctx context.Context, tx pgx.Tx, id int64) (username string, locked *string, err error) {
	err = tx.QueryRow(ctx, `SELECT username, lock_reason FROM account WHERE id = $1 FOR NO KEY UPDATE`, id).Scan(&username, &locked)
	if errors.Is(err, pgx.ErrNoRows) {
		err = fmt.Errorf("account: %w", game.ErrNotFound)
	}
	return username, locked, err
}

// GivePassword is ResetPassword for the admin panel.
func (a *Accounts) GivePassword(ctx context.Context, id int64, also func(tx pgx.Tx, username string) error) (string, error) {
	password := randomPassword()
	hash := hashPassword(password) // before the transaction, because it is slow
	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		username, _, err := lockRow(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := setPassword(ctx, tx, id, hash); err != nil {
			return err
		}
		return also(tx, username)
	})
	if err != nil {
		return "", err
	}
	return password, nil
}

// Lock keeps a player out, who reads the reason at sign-in, and ends all
// sessions. For a locked account it only changes the reason. The company goes
// on: its trucks finish their trips. Before is the old reason, if there is one.
func (a *Accounts) Lock(ctx context.Context, id int64, reason string, also func(tx pgx.Tx, username string, before *string, after string) error) error {
	reason, err := game.CleanText(reason, "reason", 3, 200)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		username, before, err := lockRow(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE account SET locked_at = coalesce(locked_at, $2), lock_reason = $3 WHERE id = $1`, id, a.now(), reason); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM session WHERE account_id = $1`, id); err != nil {
			return err
		}
		return also(tx, username, before, reason)
	})
}

// Unlock lets a player in again. If the account is not locked, nothing happens
// and also does not run.
func (a *Accounts) Unlock(ctx context.Context, id int64, also func(tx pgx.Tx, username, before string) error) error {
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		username, before, err := lockRow(ctx, tx, id)
		if err != nil || before == nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE account SET locked_at = NULL, lock_reason = NULL WHERE id = $1`, id); err != nil {
			return err
		}
		return also(tx, username, *before)
	})
}
