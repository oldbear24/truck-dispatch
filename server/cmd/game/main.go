// Command game is the game server: web client, API and event worker.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/api"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/push"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "check a running server and exit")
	reset := flag.String("reset-password", "", "give the player with this `username` a new password and exit")
	flag.Parse()
	run := serve
	if *healthcheck {
		run = checkHealth
	} else if *reset != "" {
		run = func() error { return resetPassword(*reset) }
	}
	if err := run(); err != nil {
		slog.Error("stopped", "error", err)
		os.Exit(1)
	}
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func serve() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	speed, err := strconv.ParseFloat(env("GAME_SPEED", fmt.Sprint(sim.DefaultSpeed)), 64)
	if err != nil || speed <= 0 {
		return fmt.Errorf("GAME_SPEED must be a positive number, got %q", os.Getenv("GAME_SPEED"))
	}
	db, err := openDatabase(ctx)
	if err != nil {
		return err
	}
	defer db.Close()

	router := &routing.Valhalla{
		URL:    env("VALHALLA_URL", "http://localhost:8002"),
		Client: &http.Client{Timeout: time.Minute},
	}
	g, err := game.New(ctx, db, router, game.Config{Chances: true, Speed: speed, Lines: game.LinesMode(os.Getenv("OWN_LINES"))})
	if err != nil {
		return err
	}
	if g.Speed() != speed {
		slog.Warn("GAME_SPEED ignored: an existing world keeps its speed", "world", g.Speed(), "configured", speed)
	}
	accounts := account.New(db, g)
	panel, err := admin.New(ctx, db, g, accounts, admin.Config{Names: os.Getenv("ADMIN"), Version: knownVersion(), Router: router})
	if err != nil {
		return err
	}
	notifications, err := push.New(ctx, db, push.Config{Now: g.Now})
	if err != nil {
		return err
	}
	handler := api.New(g, accounts, api.Config{
		WebDir:     os.Getenv("WEB_DIR"),
		TilesDir:   env("TILES_DIR", "../data/tiles"),
		TrustProxy: os.Getenv("TRUST_PROXY") == "true",
		Admin:      panel,
		Push:       notifications,
	})

	var worker sync.WaitGroup
	worker.Go(func() { g.Run(ctx) })
	worker.Go(func() { notifications.Run(ctx) })

	srv := &http.Server{
		Addr:              env("ADDR", "localhost:8080"),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// Ends live connections on shutdown, which Shutdown does not do itself.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("server ready", "addr", srv.Addr, "speed", g.Speed())

	select {
	case err = <-failed:
		stop()
	case <-ctx.Done():
		grace, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		err = srv.Shutdown(grace)
	}
	worker.Wait()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func openDatabase(ctx context.Context) (*pgxpool.Pool, error) {
	return store.Open(ctx, env("DATABASE_URL", "postgres://game:game@localhost:5433/game"))
}

func resetPassword(username string) error {
	ctx := context.Background()
	db, err := openDatabase(ctx)
	if err != nil {
		return err
	}
	defer db.Close()
	password, err := account.ResetPassword(ctx, db, username)
	if err == nil {
		fmt.Printf("New password for %s: %s\n", username, password)
	}
	return err
}

// checkHealth lets the container image test itself without a shell or curl.
func checkHealth() error {
	_, port, err := net.SplitHostPort(env("ADDR", "localhost:8080"))
	if err != nil {
		return err
	}
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://localhost:" + port + "/healthz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("status %d", res.StatusCode)
	}
	return nil
}
