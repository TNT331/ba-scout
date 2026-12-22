"""BA Scout map tool: turns the game's own map files into small assets for the replay map.
Run on files copied from the game folder (StreamingAssets): the map's MapSettings bundle (height + ground types,
3 m per pixel) and its competitive mission (.bascr: zones). Output per map, in public/maps/<slug>/:
  meta.json   size, height range, zones (centre, size, angle)
  ground.png  ground height, 16-bit split into R (high) and G (low) bytes, 1 px = 12 m
  bld.png     building height above ground in metres (0 = none), 1 px = 3 m
  buildings.bin  the same buildings as rotated boxes: uint32 count, then per box float32 cx, cz, w, d, yaw, height
  mask.webp   ground types as distance fields (roads, forest, water, paved), 1 px = 3 m: sharp edges at any zoom
  shade.webp  hill shading, 1 px = 3 m
  color.webp  our own map style (ground types + hill shading), 1 px = 1.5 m (drawn at twice the bake's resolution)
Image row 0 is z = 0 (the game's Z), column 0 is x = 0."""
import sys, os, json, math, glob
import numpy as np
from PIL import Image
from scipy import ndimage
sys.path.insert(0, os.path.dirname(__file__))
from unityfs import read_bundle, SerializedFile
from bascr import read_mission

# Ground types in the bake's G channel (value * 30 = type id). Names are our reading of the data, checked against the minimap
GROUND = {1: 'ground', 2: 'forest', 3: 'building', 4: 'rare', 5: 'water', 6: 'road', 7: 'sand', 8: 'paved', 16: 'bridge', 17: 'bridge', 21: 'bridge'}
STYLE = {  # our night palette (navy ground, lighter roads), so coloured units and zone outlines stand out
    'ground': (30, 38, 52), 'forest': (20, 44, 36), 'building': (58, 70, 88), 'rare': (40, 46, 58),
    'water': (16, 30, 52), 'road': (54, 67, 88), 'sand': (44, 48, 50), 'paved': (46, 56, 72), 'bridge': (64, 76, 96)}

UPSCALE = 2  # color.webp at 1.5 m per pixel: ground types redrawn with smooth edges, hill shading from a smooth height
# Thin features (roads, bridges) would melt into the ground when the edges are smoothed: they count for more
WEIGHT = {'road': 1.9, 'bridge': 2.0, 'paved': 1.4, 'building': 1.5, 'water': 1.2}

def paint(gt, ground, size, k):
    """Our own colouring at k times the bake's resolution: ground type palette with smooth (not blocky) edges,
    hill shading, darker forest edges"""
    H, W = gt.shape
    best = np.full((H * k, W * k), -1.0, 'f4'); lab = np.zeros((H * k, W * k), 'u1')
    names = ['ground'] + [n for n in dict.fromkeys(GROUND.values()) if n != 'ground']
    for li, name in enumerate(names):
        ids = [g for g, n in GROUND.items() if n == name]
        m = np.isin(gt, ids) if name != 'ground' else ~np.isin(gt, [g for g in GROUND if GROUND[g] != 'ground'])
        if not m.any(): continue
        v = ndimage.zoom(ndimage.gaussian_filter(m.astype('f4'), 0.6), k, order=1) * WEIGHT.get(name, 1.0)
        up = v > best; best[up] = v[up]; lab[up] = li
    pal = np.array([STYLE[n] for n in names], 'f4')
    col = pal[lab]
    g = ndimage.zoom(ground, k, order=3)
    px = size[0] / (W * k)
    gy, gx = np.gradient(ndimage.gaussian_filter(g, 1.0), px)
    col *= np.clip(1 + (-gx * 0.7 - gy * 0.7) * 1.4, 0.7, 1.3)[..., None]
    forest = lab == names.index('forest')
    edge = ndimage.binary_dilation(forest, iterations=k) & ~forest
    col[edge] *= 0.8
    return np.clip(col, 0, 255).astype('u1')

# Ground types as distance fields (mask.webp): one channel each for roads (R), forest (G), water (B), paved / built-up
# ground (A). Each pixel holds the distance to that type's edge (128 = on the edge, 24 steps per 3 m pixel, more inside),
# so the map shader can draw edges sharp at any zoom instead of a blurry picture
SDF_GROUPS = [('road', 'bridge'), ('forest',), ('water',), ('paved', 'building', 'sand')]
SDF_SCALE = 24

def sdf_masks(gt, k=2):
    H, W = gt.shape
    names = ['ground'] + [n for n in dict.fromkeys(GROUND.values()) if n != 'ground']
    best = np.full((H * k, W * k), -1.0, 'f4'); lab = np.zeros((H * k, W * k), 'u1')
    for li, name in enumerate(names):
        ids = [g for g, n in GROUND.items() if n == name]
        m = np.isin(gt, ids) if name != 'ground' else ~np.isin(gt, [g for g in GROUND if GROUND[g] != 'ground'])
        if not m.any(): continue
        v = ndimage.zoom(ndimage.gaussian_filter(m.astype('f4'), 0.6), k, order=1) * WEIGHT.get(name, 1.0)
        up = v > best; best[up] = v[up]; lab[up] = li
    del best
    out = np.zeros((H, W, 4), 'u1')
    for ch, group in enumerate(SDF_GROUPS):
        m = np.isin(lab, [names.index(n) for n in group if n in names])
        if not m.any(): out[..., ch] = 0; continue
        inside = ndimage.distance_transform_edt(m).astype('f4')
        outside = ndimage.distance_transform_edt(~m).astype('f4')
        d = np.where(m, inside - 0.5, 0.5 - outside) / k  # in bake pixels
        d = d[k // 2::k, k // 2::k][:H, :W]
        out[..., ch] = np.clip(np.rint(128 + d * SDF_SCALE), 0, 255).astype('u1')
    return out

def shade_of(ground, size, W):
    """Hill shading from the ground height (smooth: kept at the bake's resolution)"""
    px = size[0] / W
    gy, gx = np.gradient(ndimage.gaussian_filter(ground, 1.0), px)
    return np.clip(np.rint(128 * np.clip(1 + (-gx * 0.7 - gy * 0.7) * 1.4, 0.7, 1.3) / 1.3 * 1.99), 0, 255).astype('u1')

def find_settings(bundle_path):
    b = read_bundle(open(bundle_path, 'rb').read())
    for k, data in b['files'].items():
        if k.endswith('.resS'): continue
        sf = SerializedFile(data)
        settings = bake = None
        for o in sf.objects:
            c = sf.class_id(o)
            if c == 114:
                v = sf.read(o)
                if 'MapSize' in v: settings = v
            elif c == 28:
                v = sf.read(o)
                if v['m_Name'].endswith('_bake'): bake = v
        if settings and bake: return settings, bake
    return None, None

def save_forest(mask, out):
    # Forest cover at 6 m: share of forest in each 2x2 block (0-255), used to place trees
    H, W = mask.shape; f = mask[:H // 2 * 2, :W // 2 * 2].reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
    Image.fromarray(np.rint(f * 255).astype('u1')).save(os.path.join(out, 'forest.png'), optimize=True)

# ---- Buildings as rotated boxes, so angled buildings don't look like staircases ----
ANGLES = np.radians(np.arange(-45.0, 45.0, 1.5))
COS, SIN = np.cos(ANGLES), np.sin(ANGLES)
FILL = 0.78  # a piece is one box once its pixels cover this much of its rectangle
GAP = 100    # m2: a piece whose rectangle holds an open patch this big (a courtyard) is split even if it covers enough

MINPIECE = 6  # pixels: smaller cuts only make slivers (small buildings are also allowed a looser fit)

def fit_rect(x, z, px):
    # Smallest rectangle round the pixel centres (sizes come out half a pixel larger per side). Local x axis = (cos, -sin), as for zones
    u = np.outer(COS, x) - np.outer(SIN, z); v = np.outer(SIN, x) + np.outer(COS, z)
    area = (np.ptp(u, axis=1) + px) * (np.ptp(v, axis=1) + px)
    # Among near-equal fits take the angle closest to the map axes
    ok = np.flatnonzero(area <= area.min() * 1.005)
    k = ok[np.argmin(np.abs(ANGLES[ok]))]
    return ANGLES[k], u[k], v[k], area[k]

def has_courtyard(mask, u, v, yaw, px, pz):
    # Look up the rectangle's inside in the building mask; thin staircase edges are ignored (3x3 opening)
    gu, gv = np.meshgrid(np.arange(u.min(), u.max() + 0.1, px), np.arange(v.min(), v.max() + 0.1, px))
    c, s = math.cos(yaw), math.sin(yaw)
    i = np.clip(((gu * c + gv * s) / px).astype(int), 0, mask.shape[1] - 1)
    j = np.clip(((-gu * s + gv * c) / pz).astype(int), 0, mask.shape[0] - 1)
    blobs, count = ndimage.label(ndimage.binary_opening(~mask[j, i], np.ones((3, 3))))
    return count > 0 and np.bincount(blobs.ravel())[1:].max() * px * px > GAP

def best_cut(u, v, px):
    # Cut across one of the rectangle's own axes where the two halves' rectangles waste the least space
    best = None
    for a, b in ((u, v), (v, u)):
        order = np.argsort(a, kind='stable'); a, b = a[order], b[order]
        lo = np.arange(px * 0.5, a[-1] - a[0], px * 0.5) + a[0]
        n = np.searchsorted(a, lo); n = np.unique(n[(n >= MINPIECE) & (n <= len(a) - MINPIECE)])
        if not len(n): continue
        lmin, lmax = np.minimum.accumulate(b), np.maximum.accumulate(b)
        rmin, rmax = np.minimum.accumulate(b[::-1])[::-1], np.maximum.accumulate(b[::-1])[::-1]
        cost = (a[n - 1] - a[0] + px) * (lmax[n - 1] - lmin[n - 1] + px) + (a[-1] - a[n] + px) * (rmax[n] - rmin[n] + px)
        i = int(np.argmin(cost))
        if best is None or cost[i] < best[0]: best = (cost[i], order[:n[i]], order[n[i]:])
    return best

def boxes_of(bh, size):
    H, W = bh.shape; px, pz = size[0] / W, size[1] / H
    heights = np.rint(bh)
    mask = heights >= 2
    labels, _ = ndimage.label(mask, structure=np.ones((3, 3)))
    out = []
    for n, sl in enumerate(ndimage.find_objects(labels), 1):
        j, i = np.nonzero(labels[sl] == n)
        j += sl[0].start; i += sl[1].start
        todo = [((i + 0.5) * px, (j + 0.5) * pz, heights[j, i])]
        while todo:
            x, z, h = todo.pop()
            yaw, u, v, area = fit_rect(x, z, px)
            if len(x) >= 3 * MINPIECE and (len(x) * px * pz < (FILL if len(x) >= 50 else 0.62) * area or (area > 4 * GAP and has_courtyard(mask, u, v, yaw, px, pz))):
                cut = best_cut(u, v, px)
                if cut:
                    for part in cut[1:]:
                        # A half can fall apart into separate blobs: each is fitted on its own
                        pi = np.rint(x[part] / px - 0.5).astype(int); pj = np.rint(z[part] / pz - 0.5).astype(int)
                        grid = np.zeros((pj.max() - pj.min() + 1, pi.max() - pi.min() + 1), bool)
                        grid[pj - pj.min(), pi - pi.min()] = True
                        blobs, count = ndimage.label(grid, structure=np.ones((3, 3)))
                        of = blobs[pj - pj.min(), pi - pi.min()]
                        for b in range(1, count + 1):
                            k = part[of == b]
                            todo.append((x[k], z[k], h[k]))
                    continue
            # Grow the pixel-centre rectangle until its area matches the pixels: a whole pixel when square to the map, less when angled
            ru, rv = u.max() - u.min(), v.max() - v.min()
            g = (math.sqrt((ru - rv) ** 2 + 4 * len(x) * px * pz) - ru - rv) / 2
            g = min(max(g, 0.4 * px), px)
            w = ru + g; d = rv + g
            height = float(np.median(h))
            if w * d < 12 or height < 2: continue
            cu = (u.max() + u.min()) / 2; cv = (v.max() + v.min()) / 2
            c, s = math.cos(yaw), math.sin(yaw)
            out.append((cu * c + cv * s, -cu * s + cv * c, w, d, yaw, height))
    return np.array(out, '<f4').reshape(-1, 6)

def save_boxes(boxes, out):
    with open(os.path.join(out, 'buildings.bin'), 'wb') as f:
        f.write(np.array([len(boxes)], '<u4').tobytes()); f.write(boxes.tobytes())

def zones_of(mission):
    out = []
    for o in mission['objects.bam']:
        if 'hudText' not in o: continue
        q = o['rotate']; yaw = 2 * math.atan2(q['Y'], q['W'])  # rotation about the up axis
        out.append({'uid': o['_uid'], 'name': o['hudText'], 'type': o.get('zoneType', 0), 'x': round(o['pos']['X'], 1), 'z': round(o['pos']['Z'], 1),
                    'sx': round(o['scale']['X'], 1), 'sz': round(o['scale']['Z'], 1), 'yaw': round(yaw, 4)})
    return out

SPAWN_KIND = {1: 'ground', 4: 'heli', 5: 'air'}

def spawns_of(mission):
    """Spawn points (objects of type 10): side (from the team objects' teamSide), kind (spawnType2: 1 ground,
    4 helicopter, 5 aircraft), position and facing."""
    objs = mission['objects.bam']
    side = {o['_uid']: o.get('teamSide') for o in objs if o.get('_type') == 3}
    out = []
    for o in objs:
        if o.get('_type') != 10: continue
        kinds = [SPAWN_KIND[k] for k in o.get('spawnType2', []) if k in SPAWN_KIND]
        team = side.get((o.get('team') or {}).get('id'))
        if not kinds or team not in (0, 1): continue
        q = o['rotate']
        out.append({'team': team, 'kind': kinds[0], 'x': round(o['pos']['X'], 1), 'z': round(o['pos']['Z'], 1), 'yaw': round(2 * math.atan2(q['Y'], q['W']), 4)})
    return out

def build(slug, scene, bundle_path, mission_path, out_root):
    settings, bake = find_settings(bundle_path)
    if not settings: raise SystemExit('no MapSettings / bake in ' + bundle_path)
    W, H = bake['m_Width'], bake['m_Height']
    # Unity stores texture rows bottom-up (row 0 = v 0), and the bake's v runs with the game's Z, so row 0 is already z = 0
    # (checked with vehicles on roads in 3 replays: flipping it put them off the roads)
    a = np.frombuffer(bake['image data'], dtype='<f4').reshape(H, W, 4)
    maxh = float(settings['MaxHeight']); size = (settings['MapSize']['x'], settings['MapSize']['y'])
    h = a[..., 0].astype('f4') * maxh
    gt = np.rint(a[..., 1] * 30).astype('i2')
    bmask = gt == 3
    # Ground under buildings: the smallest height around them, then smoothed
    near = ndimage.binary_dilation(bmask, iterations=3)
    low = ndimage.minimum_filter(h, size=9)
    ground = np.where(near, low, h)
    ground = np.where(near, ndimage.uniform_filter(ground, 7), ground)
    bh = np.clip(np.where(bmask, h - ground, 0), 0, 255)
    out = os.path.join(out_root, slug); os.makedirs(out, exist_ok=True)
    # Ground height at 12 m (4x4 average), 16-bit centimetres above the lowest point
    gh, gw = H // 4, W // 4
    g4 = ground[:gh * 4, :gw * 4].reshape(gh, 4, gw, 4).mean(axis=(1, 3))
    hmin = float(g4.min()); q = np.clip(np.rint((g4 - hmin) * 100), 0, 65535).astype('u2')
    rgb = np.zeros((gh, gw, 3), 'u1'); rgb[..., 0] = q >> 8; rgb[..., 1] = q & 255
    Image.fromarray(rgb).save(os.path.join(out, 'ground.png'), optimize=True)
    Image.fromarray(np.rint(bh).astype('u1')).save(os.path.join(out, 'bld.png'), optimize=True)
    save_boxes(boxes_of(bh, size), out)
    save_forest(gt == 2, out)
    Image.fromarray(sdf_masks(gt), 'RGBA').save(os.path.join(out, 'mask.webp'), lossless=True, method=6)
    Image.fromarray(shade_of(ground, size, W)).save(os.path.join(out, 'shade.webp'), quality=90, method=6)
    col = paint(gt, ground, size, UPSCALE)
    Image.fromarray(col).save(os.path.join(out, 'color.webp'), quality=86, method=6)
    meta = {'scene': scene, 'size': size, 'grid': [gw, gh], 'tex': [W, H], 'hmin': round(hmin, 2),
            'zones': zones_of(read_mission(mission_path)) if mission_path else [],
            'spawns': spawns_of(read_mission(mission_path)) if mission_path else []}
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), separators=(',', ':'))
    return meta

if __name__ == '__main__':
    slug, scene, bundle, mission, out_root = sys.argv[1:6]
    m = build(slug, scene, bundle, mission if mission != '-' else None, out_root)
    print(slug, m['size'], m['grid'], len(m['zones']), 'zones')

# ---- Maps whose height/ground-type bake isn't in the mapsettings bundles (newer maps): use the in-game minimap ----
MINIMAP_COLORS = [((88, 120, 48), 'forest'), ((96, 120, 48), 'forest'), ((176, 168, 160), 'ground'), ((176, 168, 152), 'road'),
                  ((136, 136, 120), 'paved'), ((136, 136, 128), 'paved'), ((8, 0, 128), 'water'), ((0, 0, 128), 'water'),
                  ((8, 8, 128), 'water'), ((0, 128, 112), 'sand'), ((0, 0, 0), 'ground')]

def build_from_minimap(slug, scene, size, rgba, mission_path, out_root):
    from scipy.spatial import cKDTree
    img = rgba[..., :3].astype('f4')
    pal = np.array([c for c, _ in MINIMAP_COLORS], 'f4'); names = [n for _, n in MINIMAP_COLORS]
    _, nearest = cKDTree(pal).query(img.reshape(-1, 3))
    style = np.array([STYLE[names[i]] for i in range(len(names))], 'f4')
    col = style[nearest].reshape(img.shape)
    col = ndimage.zoom(col, (2, 2, 1), order=1)
    H, W = col.shape[:2]
    out = os.path.join(out_root, slug); os.makedirs(out, exist_ok=True)
    Image.fromarray(np.clip(col, 0, 255).astype('u1')).save(os.path.join(out, 'color.webp'), quality=82, method=6)
    gw, gh = 750, int(750 * size[1] / size[0])
    Image.fromarray(np.zeros((gh, gw, 3), 'u1')).save(os.path.join(out, 'ground.png'), optimize=True)
    Image.fromarray(np.zeros((H, W), 'u1')).save(os.path.join(out, 'bld.png'), optimize=True)
    save_boxes(np.zeros((0, 6), '<f4'), out)
    fmask = np.array([names[i] == 'forest' for i in range(len(names))])[nearest].reshape(img.shape[:2])
    save_forest(ndimage.zoom(fmask.astype('u1'), 2, order=0) > 0, out)
    meta = {'scene': scene, 'size': size, 'grid': [gw, gh], 'tex': [W, H], 'hmin': 0, 'flat': True,
            'zones': zones_of(read_mission(mission_path)),
            'spawns': spawns_of(read_mission(mission_path))}
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), separators=(',', ':'))
    return meta
