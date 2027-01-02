package game

// Where a company has been. That are the finished trips of its vehicles, and those of the small car of its owner. The
// road map and the great roads read both in the same way, so neither of them knows what a small car is.

// journeys are finished trips t of one kind, with the company x that has made them.
type journeys struct {
	table  string // of the trips
	from   string // the trips and their company
	parts  string // what they have really driven, see drivenParts
	column string // that points to one of them
}

// carParts are those of a small car. On its way back, it is on the same road again, and that is nothing new.
const carParts = `(SELECT coalesce(json_agg(json_build_object('road', t.route_id, 'from', (s->>'driveFrom')::bigint, 'to', (s->>'driveTo')::bigint) ORDER BY n), '[]')
	FROM jsonb_array_elements(t.segments) WITH ORDINALITY x (s, n) WHERE (s->>'driveTo')::bigint > (s->>'driveFrom')::bigint)`

var allJourneys = []journeys{
	{"trip", `trip t JOIN truck x ON x.id = t.truck_id`, drivenParts, "trip_id"},
	{"car_trip", `car_trip t JOIN owner_car x ON x.id = t.car_id`, carParts, "car_trip_id"},
}
