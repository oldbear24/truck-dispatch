"""Real roads for tests of "Ride along": the same questions as the game server, and the same shorter lines. Writes routes.json."""
import csv, json, math, os, random, sys  # RIDE_PAIRS="passau-pocking passau-vilshofen,..." chooses roads, points are written as 11.39/47.27
os.environ.setdefault('PYTHONDONTWRITEBYTECODE', '1')
import valhalla
G = 'D:/developement/truck-dispatch-thuringia/data/valhalla'
actor = valhalla.Actor(os.environ.get('RIDE_NETWORK', G + '/config15.json'))
PLACES = os.environ.get('RIDE_PLACES', 'D:/developement/truck-dispatch-ride-roads/server/internal/places/places.csv')
rows = list(csv.reader(l for l in open(PLACES, encoding='utf8') if not l.startswith('#')))
places = {r[0]: (float(r[4]), float(r[5]), r[1]) for r in rows if r[4].replace('.', '').replace('-', '').isdigit()}
inside = {k: v for k, v in places.items() if 8.6 < v[0] < 16.4 and 49.4 < v[1] < 54.5}
def decode(s):
    out, i, lat, lon = [], 0, 0, 0
    while i < len(s):
        for k in range(2):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63; i += 1; result |= (b & 31) << shift; shift += 5
                if b < 32: break
            d = ~(result >> 1) if result & 1 else result >> 1
            if k == 0: lat += d
            else: lon += d
        out.append((lon / 1e6, lat / 1e6))
    return out
def simplify(p, tol=10):
    keep = {0, len(p) - 1}; stack = [(0, len(p) - 1)]
    c = math.cos(math.radians(p[0][1])); m = 111320
    xy = [(q[0] * m * c, q[1] * m) for q in p]
    while stack:
        a, b = stack.pop(); (ax, ay), (bx, by) = xy[a], xy[b]; dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy; far, at = tol, -1
        for i in range(a + 1, b):
            t = max(0, min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / L)) if L else 0
            d = math.hypot(xy[i][0] - ax - t * dx, xy[i][1] - ay - t * dy)
            if d > far: far, at = d, i
        if at >= 0: keep.add(at); stack += [(a, at), (at, b)]
    return [p[i] for i in sorted(keep)]
def timed_part(shape, i, j): return simplify(shape[i:j + 1]) if j > i else []
def route(a, b):
    q = {'locations': [{'lon': x[0], 'lat': x[1], 'search_cutoff': 1000} for x in (a, b)], 'costing': 'truck', 'units': 'kilometers',
         'costing_options': {'truck': {'height': 4.0, 'width': 2.55, 'length': 16.5, 'weight': 40.0, 'axle_load': 11.5, 'axle_count': 5, 'hazmat': False, 'use_tolls': 0.5}}}
    r = actor.route(json.dumps(q)); r = json.loads(r) if isinstance(r, str) else r
    pts, drive, km, rounds = [], 0, 0, []
    for leg in r['trip']['legs']:
        shape = decode(leg['shape'])
        for m in leg['maneuvers']:
            i, j = m['begin_shape_index'], m['end_shape_index']
            if m['type'] == 26: rounds.append([round(sum(p[0] for p in shape[i:j + 1][:12]) / len(shape[i:j + 1][:12]), 6), round(sum(p[1] for p in shape[i:j + 1][:12]) / len(shape[i:j + 1][:12]), 6), m.get('roundabout_exit_count', 0), len([1 for _ in timed_part(shape, i, j)])])
            if i == j: continue
            took = max(m['time'], m['length'] / 85 * 3600); part = shape[i:j + 1]
            along = [0]
            for u, v in zip(part, part[1:]): along.append(along[-1] + math.hypot((v[0] - u[0]) * math.cos(math.radians(u[1])), v[1] - u[1]))
            timed = [(x, y, (drive + took * d / (along[-1] or 1)) * 1000) for (x, y), d in zip(part, along)]
            timed = simplify(timed); pts += timed[1:] if pts else timed; drive += took; km += m['length']
    return pts, km, rounds
random.seed(4); names = sorted(inside); out = []; cities = {}
for n in names: cities.setdefault(inside[n][2], []).append(n)
pairs = []
short = [(a, b) for c in cities.values() for a in c for b in c if a < b]; random.shuffle(short); pairs += short[:8]
near = [(a, b) for a in names for b in names if inside[a][2] != inside[b][2] and math.hypot((inside[a][0] - inside[b][0]) * 71, (inside[a][1] - inside[b][1]) * 111) < 110]; random.shuffle(near); pairs += near[:34]
if os.environ.get('RIDE_PAIRS'): pairs = [tuple(p.split()) for p in os.environ['RIDE_PAIRS'].split(',')]
spot = lambda n: places[n] if n in places else tuple(map(float, n.split('/')))
for a, b in pairs:
    try: pts, km, rounds = route(spot(a), spot(b))
    except Exception as e: print(a, b, e); continue
    if not os.environ.get('RIDE_PAIRS') and (min(p[0] for p in pts) < 8.55 or max(p[0] for p in pts) > 16.45 or min(p[1] for p in pts) < 49.35): continue
    out.append({'name': f'{a} {b}', 'km': round(km, 1), 'roundabouts': rounds, 'points': [[round(x, 6), round(y, 6), round(t)] for x, y, t in pts]})
json.dump(out, open(os.environ.get('RIDE_ROUTES', 'routes.json'), 'w')); print(len(out), 'roads', sum(o['km'] for o in out), 'km', sum(len(o['roundabouts']) for o in out), 'roundabouts'); 
