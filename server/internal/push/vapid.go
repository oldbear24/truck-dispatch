package push

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// loadKey returns the key that tells push services who sends. The first start
// makes it. If two servers start at once, both use the one that came first.
func loadKey(ctx context.Context, db *pgxpool.Pool) (*ecdsa.PrivateKey, error) {
	fresh, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	secret, err := fresh.Bytes()
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(ctx, `INSERT INTO push_key (private_key) VALUES ($1) ON CONFLICT DO NOTHING`, secret); err != nil {
		return nil, err
	}
	if err := db.QueryRow(ctx, `SELECT private_key FROM push_key`).Scan(&secret); err != nil {
		return nil, err
	}
	return ecdsa.ParseRawPrivateKey(elliptic.P256(), secret)
}

// publicKey is the form that browsers need to subscribe.
func publicKey(key *ecdsa.PrivateKey) string {
	b, err := key.PublicKey.Bytes()
	if err != nil {
		panic(err) // only for a key on another curve
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// tokenLength is well below the 24 hours that the standard allows, because the
// clocks of others can differ.
const tokenLength = 12 * time.Hour

// authorization signs a request to a push service, as RFC 8292 describes. The
// subject tells it whom to ask about trouble. Apple insists on one.
func authorization(key *ecdsa.PrivateKey, service, subject string, now time.Time) (string, error) {
	claims, err := json.Marshal(struct {
		Audience string `json:"aud"`
		Expires  int64  `json:"exp"`
		Subject  string `json:"sub,omitempty"`
	}{service, now.Add(tokenLength).Unix(), subject})
	if err != nil {
		return "", err
	}
	text := base64.RawURLEncoding.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + base64.RawURLEncoding.EncodeToString(claims)
	hash := sha256.Sum256([]byte(text))
	r, s, err := ecdsa.Sign(rand.Reader, key, hash[:])
	if err != nil {
		return "", err
	}
	signature := make([]byte, 64)
	r.FillBytes(signature[:32])
	s.FillBytes(signature[32:])
	return "vapid t=" + text + "." + base64.RawURLEncoding.EncodeToString(signature) + ", k=" + publicKey(key), nil
}
