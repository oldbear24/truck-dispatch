"""Extreme goods of the 11 new cities, to see whether they matter for looking around. Only for the branch poland-balance."""
import re, sys
p = "server/internal/game/world.go"; s = open(p, encoding="utf-8", newline="").read(); v = sys.argv[1]
new = "warsaw lodz poznan gdansk krakow bydgoszcz torun lublin rzeszow bialystok olsztyn".split()
q = lambda l: ", ".join(f'"{x}"' for x in l)
every = "parcels food machinery pallets beverages furniture paper car_parts steel timber".split()
for i, c in enumerate(new):
    a = s.index('{City{"%s"' % c); b = s.index("}},", a) + 3; t = s[a:b]
    m = re.search(r"Sends: \[\]string\{(.*?)\}, Needs: \[\]string\{(.*?)\}", t)
    sends, needs = (re.findall(r'"(\w+)"', x) for x in m.groups())
    rest = [x for x in every if x not in sends + needs]
    if v == "one-need": needs = needs[:1]
    elif v == "all-needs": needs = [x for x in every if x not in sends]
    elif v == "one-kind": sends = sends[:1]
    elif v == "many-kinds": sends += rest
    elif v == "alike": sends, needs = ["machinery", "food"], ["steel", "parcels"]
    else: sys.exit("unknown")
    t = t.replace(m.group(0), "Sends: []string{%s}, Needs: []string{%s}" % (q(sends), q(needs))); s = s[:a] + t + s[b:]
open(p, "w", encoding="utf-8", newline="").write(s)
