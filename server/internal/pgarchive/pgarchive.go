// Package pgarchive finds the PostgreSQL that runs without Docker, for tests and for local development. The library for
// it loads its archive from the internet when it is missing, without asking. Here, that only happens if somebody allows it.
package pgarchive

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
)

const (
	// Allow is the setting with which the archive may be loaded from the internet. It has to be "yes".
	Allow = "POSTGRES_DOWNLOAD"

	version = embeddedpostgres.V17
	// nowhere is where the library would look for a missing archive. Nobody answers there.
	nowhere = "http://127.0.0.1:0"
)

// Config is for a database whose archive is in a folder. Without it there, the error says what to do, and nothing is
// loaded. Everybody who starts such a database begins with this, see TestNobodyElseLoadsPostgres.
func Config(dir string) (embeddedpostgres.Config, error) {
	c := embeddedpostgres.DefaultConfig().Version(version).CachePath(dir)
	if os.Getenv(Allow) == "yes" {
		return c, nil
	}
	// The name has more behind the processor on some computers, such as amd64-alpine or arm64v8.
	name := fmt.Sprintf("embedded-postgres-binaries-%s-%s*-%s.txz", runtime.GOOS, runtime.GOARCH, version)
	if found, err := filepath.Glob(filepath.Join(dir, name)); err != nil || len(found) == 0 {
		return c, fmt.Errorf("the PostgreSQL archive %s is missing in %s, and nothing is loaded from the internet by itself: set TEST_POSTGRES to a database for tests that is running (test-db.sh start PORT, or let server-tests.sh do it), or allow the download with %s=yes", name, dir, Allow)
	}
	return c.BinaryRepositoryURL(nowhere), nil
}
