package game

import (
	"context"
	"reflect"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What a vehicle looks like is only for the eyes. It changes neither costs nor
// speed, and the dealer pays nothing for it.

// paintPrice is for any change of the colours.
const paintPrice = 250 * sim.Euro

// partPrices has every part for trucks and vans. A test looks after that.
var partPrices = map[string]sim.Money{
	"cab-day": 900 * sim.Euro, "cab-sleeper": 1_800 * sim.Euro, "cab-high": 3_200 * sim.Euro,

	"scheme-plain": 200 * sim.Euro, "scheme-twotone": 350 * sim.Euro, "scheme-roof": 350 * sim.Euro,
	"scheme-band": 400 * sim.Euro, "scheme-slash": 450 * sim.Euro, "scheme-wave": 500 * sim.Euro,

	"roof-wing": 350 * sim.Euro, "roof-fairing": 700 * sim.Euro, "roof-rack": 180 * sim.Euro,
	"side-fins": 600 * sim.Euro, "skirts-truck": 900 * sim.Euro,

	"tank-standard": 400 * sim.Euro, "tank-long": 1_100 * sim.Euro, "tank-chrome": 1_600 * sim.Euro,
	"wheels-steel": 300 * sim.Euro, "wheels-caps": 450 * sim.Euro, "wheels-alloy": 1_200 * sim.Euro, "wheels-covers": 500 * sim.Euro,

	"lightbar-round": 420 * sim.Euro, "lightbar-led": 380 * sim.Euro, "lamps-fog": 120 * sim.Euro, "lamps-long": 220 * sim.Euro,
	"lamps-marker": 160 * sim.Euro, "beacons-twin": 260 * sim.Euro, "beacons-bar": 340 * sim.Euro,
	"horns-twin": 280 * sim.Euro, "horns-train": 750 * sim.Euro,

	"visor-dark": 150 * sim.Euro, "visor-painted": 220 * sim.Euro, "visor-chrome": 300 * sim.Euro,
	"mirrors-standard": 120 * sim.Euro, "mirrors-chrome": 260 * sim.Euro, "mirrors-cameras": 950 * sim.Euro,
	"bullbar-low": 380 * sim.Euro, "bullbar-full": 800 * sim.Euro,
	"exhaust-low": 250 * sim.Euro, "exhaust-side": 650 * sim.Euro, "exhaust-stack": 550 * sim.Euro, "exhaust-stacks": 950 * sim.Euro,
	"flaps-plain": 40 * sim.Euro, "flaps-sign": 90 * sim.Euro,

	"sticker-swallow": 30 * sim.Euro, "sticker-daisy": 30 * sim.Euro, "sticker-lightning": 30 * sim.Euro, "sticker-coffee": 30 * sim.Euro,
	"sticker-paw": 30 * sim.Euro, "sticker-sun": 30 * sim.Euro, "sticker-heart": 30 * sim.Euro, "sticker-flag": 30 * sim.Euro,
	"curtains-red": 90 * sim.Euro, "curtains-check": 60 * sim.Euro, "curtains-blue": 60 * sim.Euro,
	"plate-window": 110 * sim.Euro, "plate-front": 80 * sim.Euro,
	"mascot-dog": 25 * sim.Euro, "mascot-scarf": 20 * sim.Euro, "mascot-dice": 15 * sim.Euro, "mascot-cactus": 15 * sim.Euro, "mascot-duck": 15 * sim.Euro,
}

const longestSign = 24

// signText checks a text that other players read on a vehicle.
func signText(text, what string, shortest int) (string, error) {
	text, err := CleanText(text, what, shortest, longestSign)
	if err != nil {
		return "", err
	}
	marks := 0
	for _, r := range text {
		switch {
		case unicode.Is(unicode.M, r): // accents that are not a part of their letter
			marks++
			if marks > 2 {
				return "", Invalid("the " + what + " has too many accents on one letter")
			}
			continue
		case unicode.IsLetter(r), unicode.IsDigit(r), strings.ContainsRune(" .,-–'’\"!?&+/#():*", r):
		default:
			return "", Invalid("the " + what + " can have letters, digits, spaces and simple punctuation")
		}
		marks = 0
	}
	return text, nil
}

func vehicleName(name string) (string, error) { return signText(name, "name", 1) }

// NewLook is what a player wants to see on a vehicle.
type NewLook struct {
	Name string         `json:"name"`
	Look catalogue.Look `json:"look"`
}

func (n NewLook) clean(m catalogue.Model) (NewLook, error) {
	name, err := vehicleName(n.Name)
	if err != nil {
		return n, err
	}
	look, err := m.Clean(n.Look)
	if err != nil {
		return n, Invalid(err.Error())
	}
	if look.Sign, err = signText(look.Sign, "sign", 0); err != nil {
		return n, err
	}
	return NewLook{name, look}, nil
}

// priceOf says what it costs to change a look. Taking something away is free,
// also when the standard part returns. Texts cost nothing.
func priceOf(m catalogue.Model, before, after catalogue.Look) (sum sim.Money) {
	old := m.Fitted(before)
	for slot, part := range m.Fitted(after) {
		if part != old[slot] && part != m.Standard[slot] {
			sum += partPrices[part]
		}
	}
	colours := m.Colours(before)
	for where, colour := range m.Colours(after) {
		if colour != colours[where] {
			return sum + paintPrice
		}
	}
	return sum
}

func lookOf(ctx context.Context, q querier, companyID, truckID int64, lock string) (m catalogue.Model, before NewLook, err error) {
	var model string
	err = q.QueryRow(ctx, `SELECT model, name, look FROM truck WHERE id = $1 AND company_id = $2 AND gone_at IS NULL `+lock, truckID, companyID).
		Scan(&model, &before.Name, &before.Look)
	if err != nil {
		return m, before, missing("truck", err)
	}
	return catalogue.ModelByID(model), before, nil
}

// PriceLook says what a new look would cost, without changing anything.
func (g *Game) PriceLook(ctx context.Context, companyID, truckID int64, in NewLook) (sim.Money, error) {
	m, before, err := lookOf(ctx, g.db, companyID, truckID, "")
	if err != nil {
		return 0, err
	}
	after, err := in.clean(m)
	if err != nil {
		return 0, err
	}
	return priceOf(m, before.Look, after.Look), nil
}

// Decorate changes the name and the look of a vehicle, wherever it is.
func (g *Game) Decorate(ctx context.Context, companyID, truckID int64, in NewLook, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "look", "vehicle": truckID, "name": in.Name, "look": in.Look}, func(tx pgx.Tx) (int64, error) {
		m, before, err := lookOf(ctx, tx, companyID, truckID, "FOR NO KEY UPDATE")
		if err != nil {
			return 0, err
		}
		after, err := in.clean(m)
		if err != nil {
			return 0, err
		}
		if price := priceOf(m, before.Look, after.Look); price > 0 {
			if err := g.spend(ctx, tx, companyID, "decoration", &truckID, entry{"decoration", -price}); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE truck SET name = $2, look = $3 WHERE id = $1`, truckID, after.Name, after.Look)
		return 0, err
	})
	if err == nil {
		g.OnTruckChange(truckID)
	}
	return err
}

// ResetLook is for admins, if a name or a sign is not good for others to read.
type ResetLook struct {
	Name bool `json:"name"` // back to the one from the start, or to that of the model
	Sign bool `json:"sign"`
	Look bool `json:"look"` // everything back to standard, also the sign
}

// VehicleLook says whose vehicle an admin has changed.
type VehicleLook struct {
	Company Company
	Number  int
	Type    string
	Before  NewLook
	After   NewLook
}

// ResetVehicle takes the name or the look of a vehicle away. The also function
// runs in the same transaction, unless nothing changes.
func (g *Game) ResetVehicle(ctx context.Context, truckID int64, what ResetLook, also func(tx pgx.Tx, v VehicleLook) error) (companyID int64, err error) {
	if !what.Name && !what.Sign && !what.Look {
		return 0, Invalid("choose what to reset")
	}
	changed := false
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var v VehicleLook
		var model string
		var isInherited bool
		if err := tx.QueryRow(ctx, `SELECT c.id, c.name, c.home_city, k.number, k.type, k.model, k.is_inherited, k.name, k.look
			FROM truck k JOIN company c ON c.id = k.company_id WHERE k.id = $1 AND k.gone_at IS NULL FOR NO KEY UPDATE OF k`, truckID).
			Scan(&v.Company.ID, &v.Company.Name, &v.Company.HomeCity, &v.Number, &v.Type, &model, &isInherited, &v.Before.Name, &v.Before.Look); err != nil {
			return missing("truck", err)
		}
		companyID = v.Company.ID
		v.Before.Look = v.Before.Look.Whole()
		v.After = v.Before
		if what.Name {
			v.After.Name = catalogue.ModelByID(model).Name
			for _, i := range inheritance {
				if isInherited && i.model == model {
					v.After.Name = i.name
				}
			}
		}
		if what.Look {
			v.After.Look = catalogue.Look{}.Whole()
		}
		if what.Sign {
			v.After.Look.Sign = ""
		}
		if changed = !reflect.DeepEqual(v.Before, v.After); !changed {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE truck SET name = $2, look = $3 WHERE id = $1`, truckID, v.After.Name, v.After.Look); err != nil {
			return err
		}
		return also(tx, v)
	})
	if changed && err == nil {
		g.OnTruckChange(truckID)
	}
	return companyID, err
}
