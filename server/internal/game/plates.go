package game

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"math/rand/v2"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Every truck, van, trailer and service truck has a number plate in the style of its
// country. No two of them in the world have the same letters and numbers. The city is that
// of the company, or of the yard for a service truck. A plate stays when the vehicle is
// sold, because its diary shows it.
//
// The usual one follows from the vehicle and the secret of the world, and not from the
// source of chance. So nobody has other luck because of it, and two servers agree.

// PlatePrice is what an own text costs.
const PlatePrice = 150 * sim.Euro

var (
	ErrPlateTaken = errors.New("another vehicle has this number plate already, choose another text")
	ErrBadPlate   = errors.New("this text is not allowed on a number plate, choose another one")
	errPlateText  = Invalid("a number plate needs 3 to 8 letters from A to Z and numbers")
)

// Plate is what stands on it. The groups of a usual one have a space between them, and the
// first group says where it comes from. An own text has no spaces.
type Plate struct {
	Country string `json:"country"` // "DE"
	Text    string `json:"text"`    // "HH TD 2041"
}

// registration is how the plates of a city begin. Those of Finland do not show where a vehicle is from.
var registration = map[string]string{
	"prague": "A", "brno": "B", "budejovice": "C", "hradec": "H", "jihlava": "J", "liberec": "L", "olomouc": "M", "plzen": "P", "ostrava": "T", "usti": "U",
	"berlin": "B", "hamburg": "HH", "bremen": "HB", "hanover": "H", "kiel": "KI", "luebeck": "HL", "rostock": "HRO", "stralsund": "HST", "braunschweig": "BS", "goettingen": "GÖ",
	"magdeburg": "MD", "cottbus": "CB", "frankfurtoder": "FF", "dresden": "DD", "leipzig": "L", "chemnitz": "C", "erfurt": "EF", "jena": "J", "gera": "G",
	"munich": "M", "nuremberg": "N", "regensburg": "R", "augsburg": "A", "wuerzburg": "WÜ", "passau": "PA",
	"szczecin": "ZS", "zielonagora": "FZ", "wroclaw": "DW", "opole": "OP", "katowice": "SK",
	"warsaw": "WA", "lodz": "EL", "poznan": "PO", "gdansk": "GD", "krakow": "KR", "bydgoszcz": "CB", "torun": "CT", "lublin": "LU", "rzeszow": "RZ", "bialystok": "BI", "olsztyn": "NO",
	"bratislava": "BA", "zilina": "ZA", "kosice": "KE", "banskabystrica": "BB", "poprad": "PP",
	"vienna": "W", "linz": "L", "salzburg": "S", "graz": "G", "innsbruck": "I", "klagenfurt": "K",
}

// Without letters that look like numbers.
const plateLetters = "ABCDEFGHJKLMNPRSTUVWXYZ"

// refusedPairs are not on any usual plate, also not where two groups meet. Some of them are
// forbidden in Germany, and nobody wants the others. The same goes for refusedNumbers.
var (
	refusedPairs   = []string{"HJ", "KZ", "NS", "SA", "SS", "SD", "AH", "HH", "IS", "FU", "SEX", "HIV", "KKK", "JUD", "NAZ"}
	refusedNumbers = []string{"18", "88", "14"}
)

// usualPlate invents one for a city. The rng is only for this vehicle.
func usualPlate(rng *rand.Rand, country, city string) Plate {
	begin := registration[city]
	some := func(from string, n int) string {
		b := make([]byte, n)
		for i := range b {
			b[i] = from[rng.IntN(len(from))]
		}
		return string(b)
	}
	const digits = "0123456789"
	number := func(n int) string { return some(digits[1:], 1) + some(digits, n-1) } // does not begin with 0
	for {
		letters, numbers, text := "", "", ""
		switch country {
		case "CZ":
			first, last := some(digits[1:], 1), some(digits, 1)
			numbers = some(digits, 4)
			text = first + begin + last + " " + numbers
		case "PL":
			numbers = some(digits, 5)
			if rng.IntN(2) == 0 {
				letters, numbers = some("ACEFGHJKLMNPRSTUVWXY", 1), numbers[1:]
			}
			text = begin + " " + numbers + letters
		case "SK":
			letters, numbers = some(plateLetters, 2), some(digits, 3)
			text = begin + " " + numbers + letters
		case "AT":
			letters = some(plateLetters, 1+rng.IntN(2))
			numbers = number(5 - len(letters))
			text = begin + " " + numbers + " " + letters
		case "FI": // the letters say nothing about the place
			letters, numbers = some(plateLetters, 3), number(3)
			text = letters + "-" + numbers
		default:
			letters = some(plateLetters, 1+rng.IntN(2))
			numbers = number(2 + rng.IntN(min(3, 7-len([]rune(begin))-len(letters))))
			text = begin + " " + letters + " " + numbers
		}
		// The numbers are looked at in the whole text, because "1A8 8123" has an 88, too.
		all := plain(text)
		if !containsAny(begin[max(len(begin)-1, 0):]+letters, refusedPairs) && !containsAny(all, refusedNumbers) && !containsAny(likeLetters.Replace(all), refusedWords) {
			return Plate{country, text}
		}
	}
}

func containsAny(text string, list []string) bool {
	for _, x := range list {
		if strings.Contains(text, x) {
			return true
		}
	}
	return false
}

var plateText = regexp.MustCompile(`^[A-Z0-9]{3,8}$`)

// refusedWords are not on an own plate either, in the languages of the map. An admin can
// take back what is missing here.
var refusedWords = []string{"HITLER", "ADOLF", "HEIL", "NAZI", "NAZIS", "GESTAPO", "SIEG", "KKK", "FUCK", "SHIT", "CUNT", "NIGG", "PORN", "RAPE", "KURV", "KURW", "KOKOT", "CHUJ", "PICA", "PICE", "MRDK", "MRDA",
	"CURAK", "KUNDA", "BUZER", "JEBA", "JEBE", "PIERD", "CIPA", "DUPA", "HURE", "FOTZE", "FICK", "ARSCH", "WICHS", "NUTTE", "SCHWUCH"}

var likeLetters = strings.NewReplacer("0", "O", "1", "I", "3", "E", "4", "A", "5", "S", "7", "T")

// ownPlate returns the text that a player wants, as it stands on the plate.
func ownPlate(text string) (string, error) {
	text = strings.ToUpper(strings.TrimSpace(text))
	if !plateText.MatchString(text) {
		return "", errPlateText
	}
	letters := strings.Trim(text, "0123456789")
	if containsAny(likeLetters.Replace(text), refusedWords) || containsAny(text, []string{"18", "88"}) {
		return "", ErrBadPlate
	}
	for _, x := range refusedPairs {
		if letters == x { // such as SS1, but a "Kiss" or a "Boss" is fine
			return "", ErrBadPlate
		}
	}
	return text, nil
}

// PlateOf is a kind of vehicle that has plates.
type PlateOf string

const (
	PlateOfTruck        PlateOf = "truck" // also of a van
	PlateOfTrailer      PlateOf = "trailer"
	PlateOfServiceTruck PlateOf = "service_truck"
	PlateOfCar          PlateOf = "owner_car"
)

// plateHome says for each kind whose vehicle x is and in which city it is at home.
var plateHome = map[PlateOf]string{
	PlateOfTruck:        `SELECT x.id, c.id AS company, c.home_city AS city FROM truck x JOIN company c ON c.id = x.company_id`,
	PlateOfTrailer:      `SELECT x.id, c.id AS company, c.home_city AS city FROM trailer x JOIN company c ON c.id = x.company_id`,
	PlateOfServiceTruck: `SELECT x.id, y.company_id AS company, y.city_id AS city FROM service_truck x JOIN yard y ON y.id = x.yard_id`,
	PlateOfCar:          `SELECT x.id, c.id AS company, c.home_city AS city FROM owner_car x JOIN company c ON c.id = x.company_id`,
}

// plateFor is a subquery for the plate of vehicle x, such as "k.id" for a truck.
func plateFor(kind PlateOf, id string) string {
	return `(SELECT json_build_object('country', p.country, 'text', p.text) FROM plate p WHERE p.` + string(kind) + `_id = ` + id + `)`
}

// tries are the usual plates of a vehicle, one after the other, until nobody has it yet.
func (g *Game) plateTries(kind PlateOf, id int64, city string) func() Plate {
	try := 0
	return func() Plate {
		h := hmac.New(sha256.New, g.fuelSecret)
		h.Write([]byte("plate " + string(kind) + " " + strconv.FormatInt(id, 10) + " " + strconv.Itoa(try)))
		sum := h.Sum(nil)
		try++
		return usualPlate(rand.New(rand.NewPCG(binary.BigEndian.Uint64(sum), binary.BigEndian.Uint64(sum[8:]))), g.countryOf(city), city)
	}
}

func (g *Game) countryOf(city string) string {
	for _, c := range StartCities {
		if c.ID == city {
			return c.Country
		}
	}
	return ""
}

func plain(text string) string { return strings.NewReplacer(" ", "", "-", "").Replace(text) }

// givePlate gives a vehicle that has none its usual plate.
func (g *Game) givePlate(ctx context.Context, tx pgx.Tx, kind PlateOf, id int64, city string) error {
	for next := g.plateTries(kind, id, city); ; {
		p := next()
		tag, err := tx.Exec(ctx, `INSERT INTO plate (plain, country, text, `+string(kind)+`_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, plain(p.Text), p.Country, p.Text, id)
		if err != nil || tag.RowsAffected() == 1 {
			return err
		}
		var has bool // from another server, a moment ago
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM plate WHERE `+string(kind)+`_id = $1)`, id).Scan(&has); err != nil || has {
			return err
		}
	}
}

// givePlates gives one to all vehicles that have none: when the server starts, those from
// before there were any. With a company, only its own.
func (g *Game) givePlates(ctx context.Context, tx pgx.Tx, companyID int64) error {
	for _, kind := range []PlateOf{PlateOfTruck, PlateOfTrailer, PlateOfServiceTruck, PlateOfCar} {
		rows, err := tx.Query(ctx, `SELECT id, city FROM (`+plateHome[kind]+`) h WHERE NOT EXISTS (SELECT FROM plate p WHERE p.`+string(kind)+`_id = h.id) AND ($1 = 0 OR company = $1) ORDER BY id`, companyID)
		if err != nil {
			return err
		}
		type vehicle struct {
			ID   int64
			City string
		}
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[vehicle])
		if err != nil {
			return err
		}
		for _, v := range list {
			if err := g.givePlate(ctx, tx, kind, v.ID, v.City); err != nil {
				return err
			}
		}
	}
	return nil
}

// SetPlate puts an own text on the plate of a vehicle. The player has to know the price, or
// nothing happens. Without a text, it gets a usual one again, for free.
func (g *Game) SetPlate(ctx context.Context, companyID int64, kind PlateOf, id int64, text string, price sim.Money, key string) error {
	isOwn := text != ""
	if isOwn {
		var err error
		if text, err = ownPlate(text); err != nil {
			return err
		}
	}
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "plate", "of": kind, "id": id, "text": text, "price": price}, func(tx pgx.Tx) (int64, error) {
		var city, before string
		var yard *int64
		if err := tx.QueryRow(ctx, `SELECT h.city, p.text, (SELECT s.yard_id FROM service_truck s WHERE s.id = p.service_truck_id) FROM (`+plateHome[kind]+`) h JOIN plate p ON p.`+string(kind)+`_id = h.id
			WHERE h.id = $1 AND company = $2 AND NOT EXISTS (SELECT FROM truck k WHERE k.id = p.truck_id AND k.gone_at IS NOT NULL) AND NOT EXISTS (SELECT FROM trailer r WHERE r.id = p.trailer_id AND r.gone_at IS NOT NULL) AND NOT EXISTS (SELECT FROM owner_car o WHERE o.id = p.owner_car_id AND o.gone_at IS NOT NULL) FOR UPDATE OF p`,
			id, companyID).Scan(&city, &before, &yard); err != nil {
			return 0, missing("vehicle", err)
		}
		if text == before {
			return 0, nil // it is there already, and nobody pays twice
		}
		switch {
		case !isOwn && price != 0, isOwn && price != PlatePrice:
			return 0, ErrOtherPrice
		case !isOwn:
			return 0, g.usualAgain(ctx, tx, kind, id, city)
		}
		if err := changePlate(ctx, tx, kind, id, text, true); err != nil {
			return 0, err
		}
		a := about{yard: yard, what: text}
		switch kind {
		case PlateOfTruck:
			a.truck = &id
		case PlateOfTrailer:
			a.trailer = &id
		}
		return 0, g.spendOn(ctx, tx, companyID, "plate", a, entry{"decoration", -price})
	})
	if err == nil {
		g.plateChanged(ctx, companyID, kind, id)
	}
	return err
}

func changePlate(ctx context.Context, tx pgx.Tx, kind PlateOf, id int64, text string, isOwn bool) error {
	_, err := tx.Exec(ctx, `UPDATE plate SET plain = $2, text = $3, is_own = $4 WHERE `+string(kind)+`_id = $1`, id, plain(text), text, isOwn)
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "plate_pkey" {
		return ErrPlateTaken
	}
	return err
}

// usualAgain gives a vehicle the first of its usual plates that nobody else has.
func (g *Game) usualAgain(ctx context.Context, tx pgx.Tx, kind PlateOf, id int64, city string) error {
	for next := g.plateTries(kind, id, city); ; {
		p := next()
		var isTaken bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM plate WHERE plain = $1 AND `+string(kind)+`_id IS DISTINCT FROM $2)`, plain(p.Text), id).Scan(&isTaken); err != nil {
			return err
		}
		if !isTaken {
			return changePlate(ctx, tx, kind, id, p.Text, false)
		}
	}
}

// plateChanged tells everybody who can see the vehicle.
func (g *Game) plateChanged(ctx context.Context, companyID int64, kind PlateOf, id int64) {
	truck := id
	if kind == PlateOfTrailer {
		if err := g.db.QueryRow(ctx, `SELECT coalesce(truck_id, 0) FROM trailer WHERE id = $1`, id).Scan(&truck); err != nil || truck == 0 {
			g.OnNextChange(companyID, 0) // it stands alone, where nobody else sees it
			return
		}
	}
	if kind == PlateOfCar {
		g.tellCar(companyID)
		return
	}
	if kind == PlateOfServiceTruck {
		truck = 0
	}
	g.OnTruckChange(truck)
}

// PlateReset says whose own text an admin has taken back.
type PlateReset struct {
	CompanyID int64   `json:"-"`
	Company   string  `json:"-"`
	Of        PlateOf `json:"of"`
	ID        int64   `json:"id"`
	Before    string  `json:"-"`
	After     string  `json:"-"`
}

// ResetPlate gives a vehicle a usual plate again, for an admin who has seen one that is not
// good for others to read. The also function runs in the same transaction.
func (g *Game) ResetPlate(ctx context.Context, text string, also func(tx pgx.Tx, r PlateReset) error) (companyID int64, err error) {
	var r PlateReset
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var truck, trailer, service, car *int64
		var isOwn bool
		if err := tx.QueryRow(ctx, `SELECT text, is_own, truck_id, trailer_id, service_truck_id, owner_car_id FROM plate WHERE plain = $1 FOR UPDATE`, plain(strings.ToUpper(text))).Scan(&r.Before, &isOwn, &truck, &trailer, &service, &car); err != nil {
			return missing("number plate", err)
		}
		if !isOwn {
			return Invalid("nobody has chosen this text, it is a usual number plate")
		}
		for kind, id := range map[PlateOf]*int64{PlateOfTruck: truck, PlateOfTrailer: trailer, PlateOfServiceTruck: service, PlateOfCar: car} {
			if id != nil {
				r.Of, r.ID = kind, *id
			}
		}
		var city string
		if err := tx.QueryRow(ctx, `SELECT c.id, c.name, h.city FROM (`+plateHome[r.Of]+`) h JOIN company c ON c.id = h.company WHERE h.id = $1`, r.ID).Scan(&r.CompanyID, &r.Company, &city); err != nil {
			return err
		}
		if err := g.usualAgain(ctx, tx, r.Of, r.ID, city); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT text FROM plate WHERE `+string(r.Of)+`_id = $1`, r.ID).Scan(&r.After); err != nil {
			return err
		}
		return also(tx, r)
	})
	if err == nil {
		g.plateChanged(ctx, r.CompanyID, r.Of, r.ID)
	}
	return r.CompanyID, err
}
