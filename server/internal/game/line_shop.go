package game

import (
	"context"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// shop is who works on a carrier: the own works at its stop, or for most of them somebody else, which is the zero
// value. The own ones are cheaper and quicker, as long as there is room in them.
type shop struct {
	sim.LandLevel
	stop string
}

func (s shop) isOwn() bool { return s.Carriers > 0 }

// price is for a part or a check, in whole euros.
func (s shop) price(usual sim.Money) sim.Money {
	if s.PartsOff == 0 {
		return usual
	}
	return usual * (100 - s.PartsOff) / 100 / sim.Euro * sim.Euro
}

func (s shop) lasts(usual time.Duration) time.Duration {
	return usual * time.Duration(100-s.WorkQuicker) / 100
}

func (s shop) repair(d *defect, m sim.Machine, p sim.CarrierPart, isCheap bool) (sim.Money, time.Duration) {
	price, takes := d.repair(m, p, isCheap)
	return s.price(price), s.lasts(takes)
}

// shopFor finds out who can work on a carrier where it stands now.
func (g *Game) shopFor(ctx context.Context, q querier, c carrier) (s shop, err error) {
	if c.Stop == nil {
		return s, nil
	}
	level, err := g.worksAt(ctx, q, c.CompanyID, c.Line, *c.Stop, sim.Works)
	if err != nil || level == 0 {
		return s, err
	}
	own := shop{sim.Works.Level(level), *c.Stop}
	inside, err := g.inWorks(ctx, q, c.CompanyID, c.Line, *c.Stop)
	if err != nil {
		return s, err
	}
	if others := slices.DeleteFunc(inside, func(id int64) bool { return id == c.ID }); len(others) >= own.Carriers {
		return s, nil
	}
	return own, nil
}

// inWorks are the carriers that stand in the own works at a stop now.
func (g *Game) inWorks(ctx context.Context, q querier, companyID int64, lineID, stop string) (ids []int64, err error) {
	err = q.QueryRow(ctx, `SELECT coalesce(array_agg(id), '{}') FROM carrier WHERE company_id = $1 AND line = $2 AND stop = $3 AND in_works AND busy_until > $4 AND gone_at IS NULL`, companyID, lineID, stop, g.now()).Scan(&ids)
	return ids, err
}

// WorksHere is what the own works do for a carrier that stands beside them.
type WorksHere struct {
	Stop     string `json:"stop"`
	PartsOff int    `json:"partsPercentOff"`
	Less     int    `json:"percentLess"` // time for the work
}

func (s shop) view() *WorksHere {
	if !s.isOwn() {
		return nil
	}
	return &WorksHere{s.stop, int(s.PartsOff), s.WorkQuicker}
}
