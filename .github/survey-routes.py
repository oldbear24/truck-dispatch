"""Asks a routes image for the ways between all places where trucks load and unload, and
between towns and the places near them for vans. Writes every answer to a table and lists
the pairs without a way, with a very long way, with a ferry, and with a much longer way in
one direction. Started by hand, see mapdata.yml.
usage: survey-routes.py URL PART PARTS [LIMIT]"""
import csv, json, math, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

url, part, parts = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
limit = int(sys.argv[4]) if len(sys.argv) > 4 else None
sys.stdout.reconfigure(encoding="utf-8")

# The same as in server/internal/routing/valhalla.go.
vehicles = {
    "truck": {"costing": "truck", "costing_options": {"truck": {"height": 4.0, "width": 2.55, "length": 16.5, "weight": 40.0, "axle_load": 11.5, "axle_count": 5}}},
    "van": {"costing": "auto", "costing_options": {"auto": {"height": 2.6, "width": 2.1}}},
}
near_van = 150  # km in a straight line

with open("server/internal/places/places.csv", encoding="utf-8") as f:
    places = [r for r in csv.DictReader(l for l in f if not l.startswith("#"))]
if len(places) < 300:
    sys.exit("FAILED: list of places not found")
for p in places:
    p["at"] = float(p["lon"]), float(p["lat"])
    p["land"] = p["at"][1] > 58  # Finland lies behind the sea


def straight(a, b):
    (x, y), (u, v) = a["at"], b["at"]
    return math.hypot((u - x) * math.cos(math.radians((y + v) / 2)), v - y) * 111.2


def ask(pair):
    a, b, vehicle = pair
    where = [{"lon": p["at"][0], "lat": p["at"][1], "search_cutoff": 1000} for p in (a, b)]
    body = json.dumps({"locations": where, "directions_type": "none", **vehicles[vehicle]}).encode()
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url + "/route", body), timeout=120) as r:
                s = json.load(r)["trip"]["summary"]
            return a["id"], b["id"], vehicle, round(s["length"], 1), round(s["time"] / 60), round(straight(a, b), 1), int(bool(s.get("has_ferry"))), ""
        except urllib.error.HTTPError as e:
            why = e.read(200).decode(errors="replace")
            if e.code == 400:
                break
        except Exception as e:
            why = repr(e)
        time.sleep(2)
    return a["id"], b["id"], vehicle, None, None, round(straight(a, b), 1), 0, why


pairs = []
for i, a in enumerate(places):
    for b in places[i + 1:]:
        if a["land"] != b["land"]:
            continue
        is_town = "town" in (a["kind"], b["kind"])
        if is_town and ("customer" in (a["kind"], b["kind"]) or straight(a, b) > near_van):
            continue
        pairs.append((a, b, "van" if is_town else "truck"))
pairs = [q for a, b, v in pairs[part::parts] for q in ((a, b, v), (b, a, v))][:limit]

began = time.time()
with ThreadPoolExecutor(4) as pool:
    rows = list(pool.map(ask, pairs))
took = time.time() - began
with open(f"survey-{part}.csv", "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f)
    w.writerow("from to vehicle km minutes straight ferry why".split())
    w.writerows(rows)

found = {r[:3]: r for r in rows if r[3] is not None}


def show(title, lines, most=60):
    print(f"\n{title}: {len(lines)}")
    print("\n".join(lines[:most]) + ("\n..." if len(lines) > most else ""))


print(f"{len(rows)} ways in {took / 60:.1f} minutes, {len(rows) / took:.1f} each second")
show("No way", [f"{r[0]} to {r[1]}, {r[2]}: {r[7][:120]}" for r in rows if r[3] is None])
far = sorted((r for r in found.values() if r[3] > 1.9 * r[5] + 20), key=lambda r: r[5] / r[3])
show("More than 1.9 times as long as the straight line, and 20 km more", [f"{r[0]} to {r[1]}, {r[2]}: {r[3]:.0f} km, straight {r[5]:.0f}" for r in far])
show("With a ferry", [f"{r[0]} to {r[1]}, {r[2]}: {r[3]:.0f} km" for r in found.values() if r[6]])
apart = [(r, found.get((r[1], r[0], r[2]))) for r in found.values()]
apart = sorted(((r, back) for r, back in apart if back and r[3] > 1.25 * back[3] + 10), key=lambda q: q[1][3] - q[0][3])
show("Much longer than the way back", [f"{r[0]} to {r[1]}, {r[2]}: {r[3]:.0f} km, back {back[3]:.0f}" for r, back in apart])
