package api

import (
	"net"
	"net/http"
	"net/netip"
	"strings"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

const sessionCookie = "session"

func (s *server) setSession(w http.ResponseWriter, r *http.Request, token string, maxAge int) {
	https := r.TLS != nil || s.cfg.TrustProxy && r.Header.Get("X-Forwarded-Proto") == "https"
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/", MaxAge: maxAge,
		HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: https,
	})
}

var sessionAge = int(account.SessionLength.Seconds())

// clientIP identifies a visitor for attempt limits. Only the entry added by
// our own proxy, the last one, can be trusted. An IPv6 visitor usually owns a
// whole /64 network, so that counts as one.
func (s *server) clientIP(r *http.Request) string {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	if forwarded := r.Header.Values("X-Forwarded-For"); s.cfg.TrustProxy && len(forwarded) > 0 {
		list := strings.Split(forwarded[len(forwarded)-1], ",")
		ip = strings.TrimSpace(list[len(list)-1])
	}
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	if addr = addr.Unmap(); addr.Is6() {
		return netip.PrefixFrom(addr.WithZone(""), 64).Masked().String()
	}
	return addr.String()
}

func (s *server) session(r *http.Request) (me account.Me, token string, renewed bool, err error) {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return account.Me{}, "", false, account.ErrNoSession
	}
	me, renewed, err = s.accounts.Session(r.Context(), cookie.Value)
	me.Admin = s.cfg.Admin.Is(me.AccountID)
	return me, cookie.Value, renewed, err
}

// signedIn lets only players with a session through.
func (s *server) signedIn(handler func(http.ResponseWriter, *http.Request, account.Me)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		me, token, renewed, err := s.session(r)
		if err != nil {
			reply(w, r, nil, err)
			return
		}
		if renewed {
			s.setSession(w, r, token, sessionAge)
		}
		handler(w, r, me)
	}
}

func (s *server) me(w http.ResponseWriter, r *http.Request, me account.Me) { reply(w, r, me, nil) }

func (s *server) signUp(w http.ResponseWriter, r *http.Request) {
	var in account.SignUp
	if !read(w, r, &in) {
		return
	}
	token, code, err := s.accounts.SignUp(r.Context(), in, s.clientIP(r))
	s.welcome(w, r, token, code, err)
}

func (s *server) signIn(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !read(w, r, &in) {
		return
	}
	token, err := s.accounts.SignIn(r.Context(), in.Username, in.Password, s.clientIP(r))
	s.welcome(w, r, token, "", err)
}

// welcome signs a player in. The recovery code is empty unless it is new.
func (s *server) welcome(w http.ResponseWriter, r *http.Request, token, code string, err error) {
	if err != nil {
		reply(w, r, nil, err)
		return
	}
	me, _, err := s.accounts.Session(r.Context(), token)
	me.Admin = s.cfg.Admin.Is(me.AccountID)
	if err == nil {
		s.setSession(w, r, token, sessionAge)
	}
	reply(w, r, struct {
		account.Me
		RecoveryCode string `json:"recoveryCode,omitempty"`
	}{me, code}, err)
}

func (s *server) signOut(w http.ResponseWriter, r *http.Request) {
	var err error
	if cookie, missing := r.Cookie(sessionCookie); missing == nil {
		err = s.accounts.SignOut(r.Context(), cookie.Value)
	}
	if err == nil {
		s.setSession(w, r, "", -1)
	}
	reply(w, r, struct{}{}, err)
}
