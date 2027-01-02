package pgarchive

import (
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
)

func put(t *testing.T, dir, name string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// None of this needs the internet, and nothing asks it.
func TestNothingIsLoadedByItself(t *testing.T) {
	dir, here := t.TempDir(), runtime.GOOS+"-"+runtime.GOARCH
	for _, allowed := range []string{"", "no", "1", "true"} {
		t.Setenv(Allow, allowed)
		_, err := Config(dir)
		if err == nil {
			t.Fatalf("%q loads the archive", allowed)
		}
		for _, word := range []string{here, filepath.Base(dir), "TEST_POSTGRES", "test-db.sh start PORT", "server-tests.sh", "POSTGRES_DOWNLOAD=yes"} {
			if !strings.Contains(err.Error(), word) {
				t.Errorf("the error does not say %s: %v", word, err)
			}
		}
	}
	put(t, dir, "embedded-postgres-binaries-"+here+"-16.1.0.txz")
	put(t, dir, "embedded-postgres-binaries-plan9-"+runtime.GOARCH+"-"+string(version)+".txz")
	if _, err := Config(dir); err == nil {
		t.Error("the archive of another version or another system is enough")
	}
	archive := put(t, dir, "embedded-postgres-binaries-"+here+"-"+string(version)+".txz")
	c, err := Config(dir)
	if err != nil {
		t.Fatal(err)
	}
	// If the library looks for another name than we do, it still loads nothing.
	if err := os.Remove(archive); err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("tcp", "localhost:0") // a port that is free, and that everybody may use
	if err != nil {
		t.Fatal(err)
	}
	port := uint32(l.Addr().(*net.TCPAddr).Port)
	l.Close()
	if err := embeddedpostgres.NewDatabase(c.RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")).Port(port)).Start(); err == nil || !strings.Contains(err.Error(), nowhere) {
		t.Errorf("without the archive: %v", err)
	}
}

func TestSomebodyCanAllowIt(t *testing.T) {
	t.Setenv(Allow, "yes")
	if _, err := Config(t.TempDir()); err != nil {
		t.Error(err)
	}
}

// Every other way to such a database would load the archive without asking.
func TestNobodyElseLoadsPostgres(t *testing.T) {
	users := 0
	err := filepath.WalkDir("../..", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasPrefix(d.Name(), "pgarchive") {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil || !strings.Contains(string(data), "fergusstrange/embedded-postgres") {
			return err
		}
		users++
		if text := string(data); !strings.Contains(text, "pgarchive.Config(") || strings.Contains(text, ".DefaultConfig(") || strings.Contains(text, ".BinaryRepositoryURL(") {
			t.Errorf("%s does not begin with pgarchive.Config", path)
		}
		return nil
	})
	if err != nil || users != 3 {
		t.Errorf("%d programs start such a database, want 3: %v", users, err)
	}
}
