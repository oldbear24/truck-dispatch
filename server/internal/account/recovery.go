package account

import (
	"context"
	"crypto/rand"
	"errors"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

var (
	ErrRecovery = errors.New("the username or recovery code is wrong")
	ErrPassword = errors.New("the password is wrong")
)

// Recovery is the request of a player who forgot the password.
type Recovery struct {
	Username string `json:"username"`
	Code     string `json:"code"`
	Password string `json:"password"` // the new one
}

// newCode returns a recovery code in the form in which players see it. Its 20
// characters hold 100 random bits. Nobody can try that many, so it needs no slow
// hash like a password.
func newCode() string {
	t := rand.Text()
	return t[:5] + "-" + t[5:10] + "-" + t[10:15] + "-" + t[15:20]
}

// asWritten forgives how people copy a code by hand. There are no digits 0 and 1
// in a code.
var asWritten = strings.NewReplacer(" ", "", "-", "", "0", "O", "1", "I")

func codeHash(code string) []byte { return tokenHash(asWritten.Replace(strings.ToUpper(code))) }

// Recover sets a new password with a recovery code. That ends all sessions,
// uses up the code, and starts a session with a new code. Every failure looks
// the same, so that nobody learns which usernames exist.
func (a *Accounts) Recover(ctx context.Context, in Recovery, ip string) (token, code string, err error) {
	if err := checkNewPassword(in.Username, in.Password); err != nil {
		return "", "", err
	}
	name := strings.ToLower(in.Username)
	if len(name) > 100 || len(in.Code) > 100 {
		return "", "", ErrRecovery
	}
	if !a.loginsByIP.allow(ip) || !a.recoveriesByName.allow(name) {
		return "", "", ErrTooMany
	}
	var id int64
	var locked *string
	used := codeHash(in.Code)
	err = a.db.QueryRow(ctx, `SELECT id, lock_reason FROM account WHERE lower(username) = $1 AND recovery_hash = $2`, name, used).Scan(&id, &locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", ErrRecovery
	} else if err != nil {
		return "", "", err
	}
	if locked != nil {
		return "", "", Locked{*locked} // the code still works when the lock is gone
	}
	hash := hashPassword(in.Password) // before the transaction, because it is slow
	code = newCode()
	err = pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		// Checked again, because another request may have used the code.
		tag, err := tx.Exec(ctx, `UPDATE account SET password_hash = $3, recovery_hash = $4
			WHERE id = $1 AND recovery_hash = $2 AND locked_at IS NULL`, id, used, hash, codeHash(code))
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrRecovery
		}
		if _, err := tx.Exec(ctx, `DELETE FROM session WHERE account_id = $1`, id); err != nil {
			return err
		}
		token, err = a.startSession(ctx, tx, id)
		return err
	})
	if err != nil {
		return "", "", err
	}
	a.recoveriesByName.reset(name)
	a.loginsByName.reset(name) // full of failures, if the player tried to remember the password
	return token, code, nil
}

// RenewCode gives a signed-in player a new recovery code. The old one stops
// working.
func (a *Accounts) RenewCode(ctx context.Context, accountID int64, password string) (string, error) {
	hash, err := a.confirm(ctx, accountID, password)
	if err != nil {
		return "", err
	}
	code := newCode()
	// Not if the password has just changed: then this session has ended.
	tag, err := a.db.Exec(ctx, `UPDATE account SET recovery_hash = $3 WHERE id = $1 AND password_hash = $2`, accountID, hash, codeHash(code))
	if err == nil && tag.RowsAffected() == 0 {
		err = ErrPassword
	}
	if err != nil {
		return "", err
	}
	return code, nil
}

// confirm asks a signed-in player for the password again. A session alone, for
// example on a computer that somebody left open, is not enough for everything.
// It returns the hash that the password fits.
func (a *Accounts) confirm(ctx context.Context, accountID int64, password string) (hash string, err error) {
	if len(password) > 4*maxPassword {
		return "", ErrPassword
	}
	key := strconv.FormatInt(accountID, 10)
	if !a.confirmations.allow(key) {
		return "", ErrTooMany
	}
	if err := a.db.QueryRow(ctx, `SELECT password_hash FROM account WHERE id = $1`, accountID).Scan(&hash); err != nil {
		return "", err
	}
	if !checkPassword(hash, password) {
		return "", ErrPassword
	}
	a.confirmations.reset(key)
	return hash, nil
}
