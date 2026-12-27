package push

import (
	"net/url"
	"slices"
	"strings"
)

// services are the hosts of the push services that browsers use. A dot at the
// start stands for any host below. Nothing else is ever called, or a player
// could make the server send requests into its own network.
var services = []string{
	"fcm.googleapis.com",         // Chrome, Edge on Android, Opera, Samsung Internet, Brave
	".push.services.mozilla.com", // Firefox
	".push.apple.com",            // Safari, and every browser on iPhones
	".notify.windows.com",        // Edge on Windows
}

const maxEndpoint = 2000

// serviceOf returns the origin of the push service that an endpoint belongs to,
// and false if the game does not know it.
func serviceOf(endpoint string) (string, bool) {
	u, err := url.Parse(endpoint)
	if err != nil || len(endpoint) > maxEndpoint || u.Scheme != "https" || u.User != nil || u.Fragment != "" {
		return "", false
	}
	host := strings.ToLower(u.Host) // with a port, which none of them has
	known := slices.ContainsFunc(services, func(s string) bool {
		return host == s || strings.HasPrefix(s, ".") && strings.HasSuffix(host, s)
	})
	if !known || strings.HasPrefix(host, ".") {
		return "", false
	}
	return "https://" + host, true
}

// siteOf keeps the address of the game if a push service can use it as a
// contact. During development there is none.
func siteOf(origin string) string {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || len(origin) > 200 {
		return ""
	}
	return "https://" + u.Host
}
