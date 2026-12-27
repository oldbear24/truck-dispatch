package api

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/push"
)

type pushServices struct {
	status int
	calls  atomic.Int64
}

func (p *pushServices) RoundTrip(r *http.Request) (*http.Response, error) {
	p.calls.Add(1)
	return &http.Response{StatusCode: p.status, Body: http.NoBody, Request: r}, nil
}

func TestNotifications(t *testing.T) {
	plain, db, g := newSiteAt(t, nil)
	services := &pushServices{status: http.StatusCreated}
	notifications, err := push.New(t.Context(), db, push.Config{Now: g.Now, Client: &http.Client{Transport: services}})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true, Push: notifications}))
	t.Cleanup(site.Close)
	anna, visitor := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))

	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	const secretPath = "a-secret-address-of-this-phone"
	device := map[string]any{"endpoint": "https://fcm.googleapis.com/fcm/send/" + secretPath, "timeZone": "Europe/Prague", "keys": map[string]string{
		"p256dh": base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()), "auth": "AAAAAAAAAAAAAAAAAAAAAA"}}
	inside := map[string]any{"endpoint": "https://valhalla:8002/", "timeZone": "Europe/Prague", "keys": device["keys"]}

	for _, r := range [][2]string{{"GET", "/api/push"}, {"PUT", "/api/push"}, {"POST", "/api/push/device"}, {"DELETE", "/api/push/device"}, {"POST", "/api/push/test"}} {
		visitor.want(401, "sign in first", r[0], r[1], struct{}{})
	}
	anna.want(200, `"isOn":false,"others":0`, "GET", "/api/push", nil)
	anna.want(422, "does not know the push service", "POST", "/api/push/device", inside)
	anna.want(403, "", "POST", "/api/push/device", device, "Origin", "https://evil.example", "Sec-Fetch-Site", "cross-site")
	anna.want(200, "", "POST", "/api/push/device", device)
	anna.want(200, `"isOn":true`, "GET", "/api/push", nil)
	if _, text, _ := anna.call("GET", "/api/push", nil); strings.Contains(text, secretPath) {
		t.Errorf("the page learns the address again: %s", text)
	}

	anna.want(200, "", "POST", "/api/push/test", struct{}{})
	anna.want(422, "wait a few seconds", "POST", "/api/push/test", struct{}{})
	if n := services.calls.Load(); n != 1 {
		t.Errorf("%d calls, want 1", n)
	}

	var state push.State
	_, text, _ := anna.call("GET", "/api/push", nil)
	if err := json.Unmarshal([]byte(text), &state); err != nil {
		t.Fatal(err)
	}
	state.Settings.Moving, state.Settings.QuietFrom = true, 23*60
	anna.want(200, "", "PUT", "/api/push", state.Settings)
	anna.want(200, `"moving":true,"trouble":true,"news":true,"quiet":true,"quietFrom":1380,"quietTo":420`, "GET", "/api/push", nil)
	state.Settings.QuietTo = 5000
	anna.want(422, "times of the day", "PUT", "/api/push", state.Settings)

	// A refusal is in the log, but not the address.
	services.status = http.StatusForbidden
	if _, err := db.Exec(t.Context(), `UPDATE push_device SET tested_at = NULL`); err != nil {
		t.Fatal(err)
	}
	anna.want(422, "did not take the message", "POST", "/api/push/test", struct{}{})
	if text := logged.String(); !strings.Contains(text, "push service refused") || strings.Contains(text, secretPath) {
		t.Error("the log should name the push service and not the address of the phone")
	}

	anna.want(200, "", "POST", "/api/signout", struct{}{})
	var left int
	if err := db.QueryRow(t.Context(), `SELECT count(*) FROM push_device`).Scan(&left); err != nil || left != 0 {
		t.Errorf("%d devices after signing out, %v", left, err)
	}
	newBrowser(t, plain, "10.0.0.3").want(404, "not found", "GET", "/api/push", nil)
}
