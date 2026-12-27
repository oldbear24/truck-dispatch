package routing

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestStatus(t *testing.T) {
	status := http.StatusOK
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" {
			t.Errorf("asked %s %s", r.Method, r.URL)
		}
		w.WriteHeader(status)
	}))
	v := Valhalla{URL: engine.URL, Client: engine.Client()}
	if err := v.Status(t.Context()); err != nil {
		t.Errorf("it answers: %v", err)
	}
	status = http.StatusServiceUnavailable
	if err := v.Status(t.Context()); err == nil {
		t.Error("it answers only with an error")
	}
	engine.Close()
	if err := v.Status(t.Context()); err == nil {
		t.Error("it does not answer")
	}
}
