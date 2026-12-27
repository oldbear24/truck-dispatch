// Package account handles sign-up, sign-in and sessions. Every account runs
// exactly one company.
package account

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

var (
	ErrLogin         = errors.New("the username or password is wrong")
	ErrUsernameTaken = errors.New("this username is taken, choose another one")
	ErrTooMany       = errors.New("too many attempts, wait a few minutes and try again")
	ErrNoSession     = errors.New("sign in first")
)

const (
	SessionLength = 30 * 24 * time.Hour // counted from the last visit
	renewAfter    = time.Hour           // saves a write on every request
	minPassword   = 8
	maxPassword   = 200
)

type Accounts struct {
	db   *pgxpool.Pool
	game *game.Game
	now  func() time.Time

	loginsByName, loginsByIP, signupsByIP *limiter
}

func New(db *pgxpool.Pool, g *game.Game) *Accounts {
	return &Accounts{
		db: db, game: g, now: g.Now,
		loginsByName: newLimiter(10, 30*time.Second, g.Now),
		loginsByIP:   newLimiter(30, 10*time.Second, g.Now),
		signupsByIP:  newLimiter(5, 10*time.Minute, g.Now),
	}
}

// Me is what a signed-in player knows about themselves.
type Me struct {
	Username string       `json:"username"`
	Company  game.Company `json:"company"`
}

type SignUp struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Company  string `json:"company"`
	HomeCity string `json:"homeCity"`
}

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{3,20}$`)

// SignUp creates an account with its company and returns a session token.
func (a *Accounts) SignUp(ctx context.Context, in SignUp, ip string) (string, error) {
	if !usernamePattern.MatchString(in.Username) {
		return "", game.Invalid("the username needs 3 to 20 letters, digits, hyphens or underscores")
	}
	if n := utf8.RuneCountInString(in.Password); n < minPassword || n > maxPassword {
		return "", game.Invalid(fmt.Sprintf("the password needs at least %d characters", minPassword))
	}
	if strings.EqualFold(in.Password, in.Username) {
		return "", game.Invalid("the password must differ from the username")
	}
	if !a.signupsByIP.allow(ip) {
		return "", ErrTooMany
	}
	hash := hashPassword(in.Password) // before the transaction, because it is slow
	var token string
	err := a.game.FoundCompany(ctx, in.Company, in.HomeCity, func(tx pgx.Tx, companyID int64) error {
		var id int64
		err := tx.QueryRow(ctx, `INSERT INTO account (username, password_hash, company_id, created_at)
			VALUES ($1, $2, $3, $4) RETURNING id`, in.Username, hash, companyID, a.now()).Scan(&id)
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "account_username" {
			return ErrUsernameTaken
		} else if err != nil {
			return err
		}
		token, err = a.startSession(ctx, tx, id)
		return err
	})
	return token, err
}

// SignIn returns a session token.
func (a *Accounts) SignIn(ctx context.Context, username, password, ip string) (string, error) {
	name := strings.ToLower(username)
	if len(name) > 100 || len(password) > 4*maxPassword {
		return "", ErrLogin
	}
	if !a.loginsByIP.allow(ip) || !a.loginsByName.allow(name) {
		return "", ErrTooMany
	}
	var id int64
	hash := unknownUser
	err := a.db.QueryRow(ctx, `SELECT id, password_hash FROM account WHERE lower(username) = $1`, name).Scan(&id, &hash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	if !checkPassword(hash, password) || id == 0 {
		return "", ErrLogin
	}
	a.loginsByName.reset(name)
	var token string
	err = pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM session WHERE expires_at < $1`, a.now()); err != nil {
			return err
		}
		token, err = a.startSession(ctx, tx, id)
		return err
	})
	return token, err
}

// Only a hash of the token is stored, so a leaked database opens no session.
func tokenHash(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func (a *Accounts) startSession(ctx context.Context, tx pgx.Tx, accountID int64) (string, error) {
	b := make([]byte, 32)
	rand.Read(b)
	token := base64.RawURLEncoding.EncodeToString(b)
	_, err := tx.Exec(ctx, `INSERT INTO session (token_hash, account_id, expires_at) VALUES ($1, $2, $3)`,
		tokenHash(token), accountID, a.now().Add(SessionLength))
	return token, err
}

// Session returns the player a token belongs to. Renewed reports that the
// session was extended and the browser should keep its cookie longer too.
func (a *Accounts) Session(ctx context.Context, token string) (me Me, renewed bool, err error) {
	var expires time.Time
	err = a.db.QueryRow(ctx, `SELECT a.username, c.id, c.name, c.home_city, s.expires_at
		FROM session s JOIN account a ON a.id = s.account_id JOIN company c ON c.id = a.company_id
		WHERE s.token_hash = $1 AND s.expires_at > $2`, tokenHash(token), a.now()).
		Scan(&me.Username, &me.Company.ID, &me.Company.Name, &me.Company.HomeCity, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return Me{}, false, ErrNoSession
	} else if err != nil {
		return Me{}, false, err
	}
	if extended := a.now().Add(SessionLength); extended.Sub(expires) > renewAfter {
		_, err = a.db.Exec(ctx, `UPDATE session SET expires_at = $2 WHERE token_hash = $1`, tokenHash(token), extended)
		renewed = err == nil
	}
	return me, renewed, err
}

func (a *Accounts) SignOut(ctx context.Context, token string) error {
	_, err := a.db.Exec(ctx, `DELETE FROM session WHERE token_hash = $1`, tokenHash(token))
	return err
}

// ResetPassword sets a random password and ends all sessions. The server's
// owner runs it for players who forgot theirs.
func ResetPassword(ctx context.Context, db *pgxpool.Pool, username string) (string, error) {
	password := rand.Text()[:16]
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var id int64
		err := tx.QueryRow(ctx, `UPDATE account SET password_hash = $2 WHERE lower(username) = lower($1) RETURNING id`,
			username, hashPassword(password)).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("no account is called %q", username)
		} else if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM session WHERE account_id = $1`, id)
		return err
	})
	return password, err
}
