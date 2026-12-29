package sim_test

import (
	"os"
	"strings"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func init() {
	if p := os.Getenv("ZZ_PORTS"); p != "" {
		game.RiverPorts = append(game.RiverPorts, strings.Split(p, ",")...)
	}
}
