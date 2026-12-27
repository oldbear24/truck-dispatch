package account

import (
	"strings"
	"testing"
	"time"
)

func TestPassword(t *testing.T) {
	hash := hashPassword("correct horse")
	if !checkPassword(hash, "correct horse") || checkPassword(hash, "Correct horse") {
		t.Error("only the exact password may match")
	}
	if hash == hashPassword("correct horse") {
		t.Error("equal passwords must not have equal hashes")
	}
	for _, broken := range []string{"", "$argon2id$", strings.Replace(hash, "t=2", "t=0", 1), strings.TrimSuffix(hash, hash[len(hash)-43:])} {
		if checkPassword(broken, "correct horse") || checkPassword(broken, "") {
			t.Errorf("broken hash %q must not match", broken)
		}
	}
}

func TestLimiter(t *testing.T) {
	now := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	l := newLimiter(3, time.Minute, func() time.Time { return now })
	allowed := func(key string, tries int) (n int) {
		for range tries {
			if l.allow(key) {
				n++
			}
		}
		return n
	}
	if n := allowed("a", 10); n != 3 {
		t.Errorf("%d attempts at once, want 3", n)
	}
	if n := allowed("b", 1); n != 1 {
		t.Error("keys must not affect each other")
	}
	now = now.Add(2 * time.Minute)
	if n := allowed("a", 10); n != 2 {
		t.Errorf("%d attempts after two intervals, want 2", n)
	}
	l.reset("a")
	if n := allowed("a", 10); n != 3 {
		t.Errorf("%d attempts after a reset, want 3", n)
	}
	now = now.Add(24 * time.Hour)
	if n := allowed("a", 10); n != 3 {
		t.Errorf("%d attempts after a day, want no more than the burst", n)
	}
}
