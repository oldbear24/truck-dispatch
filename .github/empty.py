"""Prints each trip that ends with an empty tank. Only for the branch poland-balance."""
p = "internal/sim/fleet_test.go"; s = open(p, encoding="utf-8", newline="").read(); old = "\t\tl.emergencies++\n"
assert s.count(old) == 1
new = """\t\tfill := "none"
\t\tif j.fuel.fill != nil {
\t\t\tfill = fmt.Sprintf("%+v at %+v", *j.fuel.fill, j.fuel.station)
\t\t}
\t\treal := "none"
\t\tif j.real != nil {
\t\t\treal = fmt.Sprintf("tank %d ends %d fill %v", j.real.tour.tank.Ml, j.real.ends.tank.Ml, j.real.fuel.fill != nil)
\t\t}
\t\tfmt.Printf("EMPTY from %s to %s, meters %v, tank %d, burns %d, wish %+v, decided %v, fill %s, needed %v, isElsewhere %v, real %s, breaks %v waits %v warned %v, reward %d\\n", j.at, j.end, j.tour.meters, j.tour.tank.Ml, j.tour.Burns(sim.StandardRates, j.Meters), j.tour.wish, j.tour.decided != nil, fill, j.fuel.needed, j.isElsewhere, real, j.breaks, j.waits, j.isWarned, j.Reward)
"""
s = s.replace(old, old + new)
if '\t"fmt"\n' not in s: s = s.replace('import (\n', 'import (\n\t"fmt"\n', 1)
open(p, "w", encoding="utf-8", newline="").write(s)
