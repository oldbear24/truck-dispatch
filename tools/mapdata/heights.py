"""usage: python -I heights.py RAW OUT
Makes small height files for the page from the Copernicus DEM GLO-90: one for each square degree, with a point about
every 500 metres. OUT/N50E014.bin has 201 rows from north to south with 131 points from west to east, in metres, as
16-bit whole numbers, little endian. The outer points are on the edge, so neighbours share them.
"""
import math, os, re, struct, sys, zlib
import numpy as np

ROWS, COLUMNS = 201, 131
# These squares are nothing but sea, so there is no file for them. Any other missing one is land that nobody has asked for.
SEA = {(55, 16), (55, 17), (55, 18), (55, 19)}

def read(path):
    """One float32 TIFF with tiles, deflate and predictor 3 (or none)."""
    d = open(path, "rb").read()
    e = "<" if d[:2] == b"II" else ">"
    assert struct.unpack(e + "H", d[2:4])[0] == 42, path
    at = struct.unpack(e + "I", d[4:8])[0]
    n, tags = struct.unpack(e + "H", d[at:at + 2])[0], {}
    size = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8}
    code = {1: "B", 3: "H", 4: "I", 11: "f", 12: "d"}
    for i in range(n):
        tag, kind, count = struct.unpack(e + "HHI", d[at + 2 + 12 * i:at + 10 + 12 * i])
        raw = d[at + 10 + 12 * i:at + 14 + 12 * i]
        if size[kind] * count > 4: o = struct.unpack(e + "I", raw)[0]; raw = d[o:o + size[kind] * count]
        tags[tag] = raw[:count] if kind == 2 else struct.unpack(e + f"{count}{code[kind]}", raw[:size[kind] * count]) if kind in code else None
    w, h, tw, th = tags[256][0], tags[257][0], tags[322][0], tags[323][0]
    assert tags[258][0] == 32 and tags[339][0] == 3 and tags[259][0] in (8, 32946), (path, tags[258], tags[339], tags[259])
    predictor, across = tags.get(317, (1,))[0], math.ceil(w / tw)
    out = np.empty((h, w), np.float32)
    for i, (o, c) in enumerate(zip(tags[324], tags[325])):
        b = np.frombuffer(zlib.decompress(d[o:o + c]), np.uint8)
        if predictor == 3:
            b = np.cumsum(b.reshape(th, tw * 4), axis=1, dtype=np.uint8).reshape(th, 4, tw)  # bytes of one weight side by side
            v = np.ascontiguousarray(b.transpose(0, 2, 1)).view(">f4").reshape(th, tw)
        else:
            assert predictor == 1, (path, predictor)
            v = b.view(e + "f4").reshape(th, tw)
        y, x = i // across * th, i % across * tw
        out[y:y + th, x:x + tw] = v[:min(th, h - y), :min(tw, w - x)]
    return out, tags[33550], tags[33922]

def main(raw, target):
    squares = {}
    for name in sorted(os.listdir(raw)):
        m = re.match(r"Copernicus_DSM_COG_30_N(\d\d)_00_E(\d\d\d)_00_DEM\.tif$", name)
        if m:
            v, scale, tie = read(os.path.join(raw, name))
            # The deepest places are open mines, such as the one near Kemi with -135 m.
            assert np.isfinite(v).all() and -200 < v.min() and v.max() < 5000, (name, v.min(), v.max())
            squares[int(m[1]), int(m[2])] = (v, scale, tie)
    # An evenly spaced picture of everything first, so that the average at an edge also sees the neighbour. Land
    # without a file does not count, or it would pull the edge down.
    norths, easts = [n for n, _ in squares], [e for _, e in squares]
    n0, n1, e0, e1 = min(norths), max(norths) + 1, min(easts), max(easts) + 1
    fine = 10  # cells for each step of the result, in both directions
    cells = np.zeros(((n1 - n0) * (ROWS - 1) * fine // 2, (e1 - e0) * (COLUMNS - 1) * fine // 2), np.float32)
    known = np.zeros_like(cells)
    step = fine // 2
    for n, e in SEA:
        if n0 <= n < n1 and e0 <= e < e1:
            r, c = (ROWS - 1) * step, (COLUMNS - 1) * step
            known[(n1 - 1 - n) * r:(n1 - n) * r, (e - e0) * c:(e - e0 + 1) * c] = 1
    for (n, e), (v, _, _) in squares.items():
        r, c = (ROWS - 1) * step, (COLUMNS - 1) * step
        y = ((np.arange(r) + 0.5) / r * v.shape[0]).astype(int); x = ((np.arange(c) + 0.5) / c * v.shape[1]).astype(int)
        top, left = (n1 - 1 - n) * r, (e - e0) * c
        cells[top:top + r, left:left + c] = v[y][:, x]
        known[top:top + r, left:left + c] = 1
    # The mean of the cells around each point, one step wide in each direction.
    sums = [np.pad(a, ((1, 0), (1, 0))).astype(np.float64).cumsum(0).cumsum(1) for a in (cells, known)]
    ys, xs = np.arange((n1 - n0) * (ROWS - 1) + 1) * step, np.arange((e1 - e0) * (COLUMNS - 1) + 1) * step
    y0, y1 = np.clip(ys - step, 0, cells.shape[0]), np.clip(ys + step, 0, cells.shape[0])
    x0, x1 = np.clip(xs - step, 0, cells.shape[1]), np.clip(xs + step, 0, cells.shape[1])
    around = lambda s: s[y1][:, x1] - s[y0][:, x1] - s[y1][:, x0] + s[y0][:, x0]
    height, count = map(around, sums)
    mean = height / np.maximum(count, 1)
    os.makedirs(target, exist_ok=True)
    for n, e in squares:
        top, left = (n1 - 1 - n) * (ROWS - 1), (e - e0) * (COLUMNS - 1)
        np.rint(mean[top:top + ROWS, left:left + COLUMNS]).astype("<i2").tofile(os.path.join(target, f"N{n:02d}E{e:03d}.bin"))
    print(len(squares), "squares,", f"{mean.min():.0f} to {mean.max():.0f} m")

main(*sys.argv[1:])
