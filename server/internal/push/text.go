package push

import (
	"cmp"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// message is what a device gets. It is short on purpose, because it can stand on
// a locked screen: no money, no offers, no text of the admins, and nothing that
// says more about a city than its name.
type message struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Open  string `json:"open"` // address in the game, see web/src/address.ts
	Tag   string `json:"tag"`  // a new message replaces an older one with the same tag
}

func (m message) json() json.RawMessage {
	b, _ := json.Marshal(m) // texts always work
	return b
}

var testMessage = message{Title: "This is a test", Body: "Notifications work on this device.", Open: "/", Tag: "test"}

// compose writes one message about everything in a report, which is not empty.
// It is urgent if a truck stands still and earns nothing.
func compose(o Settings, r report) (m message, urgent bool) {
	waiting := 0
	for _, a := range r.arrivals {
		if a.isWaiting() && o.Waiting {
			waiting++
		}
	}
	switch {
	case len(r.arrivals) == 1 && len(r.news) == 0:
		return aboutArrival(o, r.arrivals[0]), waiting > 0
	case len(r.arrivals) == 0 && len(r.news) == 1:
		return aboutNews(r.news[0]), false
	}
	return summary(o, r), waiting > 0
}

func aboutArrival(o Settings, a arrival) message {
	tag := "truck-" + strconv.FormatInt(a.truck, 10)
	trouble := ""
	if a.isTrouble() && o.Trouble {
		switch {
		case a.late && a.hasLoss:
			trouble = "The delivery was late and lost money."
		case a.late:
			trouble = "The delivery was late."
		default:
			trouble = "The trip lost money."
		}
	}
	next := "It is on the road again."
	if a.goesTo != "" {
		next = "It goes on to " + a.goesTo + "."
	}
	if a.isGone {
		next = ""
	}
	report := "/trips/" + strconv.FormatInt(a.trip, 10)
	switch {
	case a.isWaiting() && o.Waiting:
		find := url.Values{"truck": {strconv.FormatInt(a.truck, 10)}, "from": {a.stands}}
		return message{a.name + " waits in " + a.where, join("It has no next load.", trouble), "/freight?" + find.Encode(), tag}
	case a.isWaiting():
		return message{a.name + " has arrived in " + a.to, trouble, report, tag}
	case trouble != "":
		return message{a.name + " has arrived in " + a.to, join(trouble, next), report, tag}
	}
	return message{a.name + " has arrived in " + a.to, next, "/trucks/" + strconv.FormatInt(a.truck, 10), tag}
}

var cheapOne = fmt.Sprintf("After %d minutes, the cheap one comes by itself.", sim.DecideWithin/time.Minute)

// aboutQuestion is for a driver who waits for an answer.
func aboutQuestion(kind string, truck int64, name, near string) message {
	tag := "question-" + strconv.FormatInt(truck, 10)
	switch kind {
	case "breakdown":
		return message{name + " has broken down", "Near " + near + ". Which service truck should come? " + cheapOne, "/?messages", tag}
	case "too_heavy":
		return message{name + " is too heavy", "The police has weighed it near " + near + ". Which truck should take the rest? " + cheapOne, "/?messages", tag}
	case "radio":
		return message{name + " has heard a warning", "The police was near " + near + " with a scale, and this truck is too heavy. Your driver knows another way. Without an answer, the truck drives on.", "/?messages", tag}
	}
	return message{name + " will have to wait", "There is trouble on the road near " + near + ". Your driver knows another way. Without an answer, the truck waits.", "/?messages", tag}
}

func aboutNews(n notice) message {
	if n.isPersonal {
		return message{"A message for your company", "Open the game to read it.", "/", "news"}
	}
	return message{"News in Truck Dispatch", "Open the game to read it.", "/", "news"}
}

// summary is one message instead of many: after quiet hours, after downtime, and
// when several things happen at once.
func summary(o Settings, r report) message {
	var waiting []string
	var city string
	var moving, late, losses int
	byVehicle := slices.SortedStableFunc(slices.Values(r.arrivals), func(a, b arrival) int { return cmp.Compare(a.truck, b.truck) })
	for _, a := range byVehicle {
		if a.isWaiting() && o.Waiting {
			waiting, city = append(waiting, a.name), a.where
		} else if a.isMoving() && o.Moving {
			moving++
		}
		if a.late && o.Trouble {
			late++
		}
		if a.hasLoss && o.Trouble {
			losses++
		}
	}
	var parts []string
	switch n := len(waiting); {
	case n == 1:
		parts = append(parts, waiting[0]+" waits in "+city+".")
	case n > 1 && n <= 4:
		parts = append(parts, strings.Join(waiting[:n-1], ", ")+" and "+waiting[n-1]+" wait for a load.")
	case n > 4:
		parts = append(parts, fmt.Sprintf("%d vehicles wait for a load.", n))
	}
	if moving > 0 {
		parts = append(parts, count(moving, "trip has ended and the next one has begun.", "trips have ended and the next ones have begun."))
	}
	if late > 0 {
		parts = append(parts, count(late, "delivery was late.", "deliveries were late."))
	}
	if losses > 0 {
		parts = append(parts, count(losses, "trip lost money.", "trips lost money."))
	}
	if len(r.news) > 0 {
		parts = append(parts, "There is news from the game.")
	}
	title := "News from the road"
	if len(r.arrivals) == 0 {
		title = "News in Truck Dispatch"
	}
	return message{title, strings.Join(parts, " "), "/", "summary"}
}

func count(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

func join(parts ...string) string {
	return strings.TrimSpace(strings.Join(parts, " "))
}
