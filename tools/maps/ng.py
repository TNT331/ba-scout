"""Readers for the game's navigation files (StreamingAssets/Navigation, protobuf wire format, no schema needed):
<scene>.ng       field 3 = cell size (m), 5 / 6 = columns / rows, 7 = one node per cell: 1 = column, 2 = row (missing = 0),
                 4 / 5 = x / z of the cell centre, 6 = ground height, 3 = links to neighbours
<scene>_roads.ng 7 = road points: 1 = id (missing = 0), 4 / 5 / 6 = x / z / height, 3 = links (1 = other point's id)"""
import struct
import numpy as np

def _varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 0x7f) << s; s += 7
        if c < 0x80: return r, i

def fields(b):
    i = 0; out = []
    while i < len(b):
        k, i = _varint(b, i); f, w = k >> 3, k & 7
        if w == 0: v, i = _varint(b, i)
        elif w == 1: v = struct.unpack_from('<d', b, i)[0]; i += 8
        elif w == 5: v = struct.unpack_from('<f', b, i)[0]; i += 4
        elif w == 2:
            n, i = _varint(b, i); v = b[i:i + n]; i += n
        else: raise ValueError('wire type %d' % w)
        out.append((f, v))
    return out

# Link flags (bits) seen in the files: 1 open ground, 8 road, 16 forest, 512 water (checked against the bakes and minimaps)
FOREST, WATER = 16, 512

def read_nav(path, flags=False):
    """Ground height per cell (rows = z, columns = x) and the cell size. With flags: also the share of each cell's
    links that cross forest and water"""
    top = fields(open(path, 'rb').read())
    head = {f: v for f, v in top if f in (3, 5, 6)}
    h = np.zeros((head[6], head[5]), 'f4'); fo = np.zeros_like(h); wa = np.zeros_like(h)
    for f, v in top:
        if f != 7: continue
        d = {}; fl = []
        for g, w in fields(v):
            if g == 3:
                if flags: fl.append(dict(fields(w)).get(3, 0))
            else: d[g] = w
        j, i = d.get(2, 0), d.get(1, 0)
        h[j, i] = d.get(6, 0.0)
        if fl:
            fl = np.array(fl); fo[j, i] = (fl & FOREST > 0).mean(); wa[j, i] = (fl & WATER > 0).mean()
    return (h, float(head[3]), fo, wa) if flags else (h, float(head[3]))

def read_roads(path):
    out = []
    for f, v in fields(open(path, 'rb').read()):
        if f != 7: continue
        d = {}; to = []
        for g, w in fields(v):
            if g == 3: to.append(dict(fields(w)).get(1, 0))
            else: d[g] = w
        out.append({'id': d.get(1, 0), 'x': d.get(4, 0.0), 'z': d.get(5, 0.0), 'to': to})
    return out
