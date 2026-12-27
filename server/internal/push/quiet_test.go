package push

import (
	"testing"
	"time"
)

func at(t *testing.T, text string) time.Time {
	t.Helper()
	v, err := time.Parse("2006-01-02 15:04 -0700", text)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestQuietHours(t *testing.T) {
	for _, tc := range []struct {
		name, zone string
		from, to   int // hours
		now        string
		want       bool
		next       string
	}{
		{"evening", "Europe/Prague", 22, 7, "2027-01-04 21:59 +0100", false, "2027-01-04 22:00 +0100"},
		{"start", "Europe/Prague", 22, 7, "2027-01-04 22:00 +0100", true, "2027-01-05 22:00 +0100"},
		{"after midnight", "Europe/Prague", 22, 7, "2027-01-05 00:30 +0100", true, "2027-01-05 22:00 +0100"},
		{"last minute", "Europe/Prague", 22, 7, "2027-01-05 06:59 +0100", true, "2027-01-05 22:00 +0100"},
		{"morning", "Europe/Prague", 22, 7, "2027-01-05 07:00 +0100", false, "2027-01-05 22:00 +0100"},
		{"end of a year", "Europe/Prague", 22, 7, "2027-12-31 23:30 +0100", true, "2028-01-01 22:00 +0100"},
		{"the same moment in New York", "America/New_York", 22, 7, "2027-01-05 00:30 +0100", false, "2027-01-04 22:00 -0500"},
		{"the same moment in Tokyo", "Asia/Tokyo", 22, 7, "2027-01-05 00:30 +0100", false, "2027-01-05 22:00 +0900"},
		{"half an hour apart", "Asia/Kolkata", 22, 7, "2027-01-04 16:30 +0000", true, "2027-01-05 22:00 +0530"},
		{"at noon", "Europe/Prague", 12, 14, "2027-01-04 13:00 +0100", true, "2027-01-05 12:00 +0100"},
		{"not at noon", "Europe/Prague", 12, 14, "2027-01-04 14:00 +0100", false, "2027-01-05 12:00 +0100"},
		// On 28 March the clocks go from 2 to 3, on 31 October from 3 back to 2.
		{"short night", "Europe/Prague", 22, 7, "2027-03-28 07:00 +0200", false, "2027-03-28 22:00 +0200"},
		{"short night, a minute before", "Europe/Prague", 22, 7, "2027-03-28 06:59 +0200", true, "2027-03-28 22:00 +0200"},
		{"long night", "Europe/Prague", 22, 7, "2027-10-31 06:30 +0100", true, "2027-10-31 22:00 +0100"},
		{"second time half past two", "Europe/Prague", 22, 3, "2027-10-31 02:30 +0100", true, "2027-10-31 22:00 +0100"},
	} {
		zone, ok := zoneOf(tc.zone)
		if !ok {
			t.Fatalf("no time zone %q", tc.zone)
		}
		q := quietHours{tc.from * 60, tc.to * 60, zone}
		now := at(t, tc.now)
		if got := q.contains(now); got != tc.want {
			t.Errorf("%s: quiet = %v, want %v", tc.name, got, tc.want)
		}
		if got := q.next(now); !got.Equal(at(t, tc.next)) {
			t.Errorf("%s: next at %v, want %s", tc.name, got, tc.next)
		}
	}
	// 2:30 does not exist on 28 March. Any time next to the gap is right.
	prague, _ := zoneOf("Europe/Prague")
	gap := quietHours{2*60 + 30, 7 * 60, prague}.next(at(t, "2027-03-28 01:00 +0100"))
	if off := gap.Sub(at(t, "2027-03-28 03:00 +0200")).Abs(); off > 30*time.Minute {
		t.Errorf("in the gap: next at %v", gap)
	}
	for _, name := range []string{"", "Local", "Nowhere/City", "../../etc/passwd"} {
		if _, ok := zoneOf(name); ok {
			t.Errorf("%q counts as a time zone", name)
		}
	}
}
