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
    Image.fromarray(sdf_masks(gt), 'RGBA').save(os.path.join(out, 'mask.webp'), lossless=True, exact=True, method=6)  # exact: keep RGB where alpha is 0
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

# ---- Maps whose height/ground-type bake isn't in the mapsettings bundles (newer maps) ----
# Built from other game files instead: the navigation grid (StreamingAssets/Navigation/<scene>.ng: ground height every 30 m),
# the road graph (<scene>_roads.ng: road points and links) and, where the bundles have it, the in-game minimap (1200 px:
# forest, water, built-up blocks, sand). No building heights are in these files.
from ng import read_nav, read_roads

MINIMAP_COLORS = [((95, 123, 49), 'forest'), ((181, 171, 161), 'ground'), ((136, 140, 126), 'paved'),
                  ((8, 5, 130), 'water'), ((5, 130, 116), 'sand'), ((0, 0, 0), 'ground')]
GT_OF = {'ground': 1, 'forest': 2, 'building': 3, 'water': 5, 'road': 6, 'sand': 7, 'paved': 8}
ROAD_W = 8.0  # m: the road graph has no widths; most roads in the bakes are 6-9 m wide

def labels_from_minimap(rgba, shape):
    """Minimap colours to ground types, upscaled to `shape` with smooth edges (each type blurred, then the strongest wins)"""
    from scipy.spatial import cKDTree
    pal = np.array([c for c, _ in MINIMAP_COLORS], 'f4'); names = [n for _, n in MINIMAP_COLORS]
    _, near = cKDTree(pal).query(rgba[..., :3].reshape(-1, 3).astype('f4'))
    near = near.reshape(rgba.shape[:2])
    best = np.full(shape, -1.0, 'f4'); gt = np.ones(shape, 'i2')
    zoom = (shape[0] / near.shape[0], shape[1] / near.shape[1])
    for name in dict.fromkeys(names):
        m = np.isin(near, [i for i, n in enumerate(names) if n == name])
        if not m.any(): continue
        v = ndimage.zoom(ndimage.gaussian_filter(m.astype('f4'), 0.7), zoom, order=1)[:shape[0], :shape[1]]
        up = v > best; best[up] = v[up]; gt[up] = GT_OF[name]
    return gt

def labels_from_nav(forest, water, cell, shape, px):
    """No minimap: forest and water from the navigation grid's link flags (30 m cells), smooth edges at 3 m"""
    gt = np.ones(shape, 'i2')
    jj, ii = np.mgrid[0:shape[0], 0:shape[1]].astype('f4')
    at = [((jj + 0.5) * px - cell / 2) / cell, ((ii + 0.5) * px - cell / 2) / cell]
    for share, g in ((forest, 2), (water, 5)):
        v = ndimage.map_coordinates(ndimage.gaussian_filter(share, 0.6), at, order=1, mode='nearest')
        gt[v > 0.5] = g
    return gt

def draw_roads(gt, nodes, size):
    """Road graph links drawn into the ground types as ROAD_W wide strips (on top of everything but water: bridges)"""
    H, W = gt.shape; px = size[0] / W
    pos = {n['id']: (n['x'] / px, n['z'] / px) for n in nodes}
    road = np.zeros((H, W), bool)
    r = ROAD_W / px / 2
    for n in nodes:
        a = pos[n['id']]
        for t in n['to']:
            if t not in pos or t < n['id']: continue
            b = pos[t]; L = math.hypot(b[0] - a[0], b[1] - a[1])
            k = max(2, int(L * 2) + 1)
            xs = np.linspace(a[0], b[0], k); zs = np.linspace(a[1], b[1], k)
            for dx in np.arange(-math.ceil(r), math.ceil(r) + 1):
                for dz in np.arange(-math.ceil(r), math.ceil(r) + 1):
                    if dx * dx + dz * dz > (r + 0.3) ** 2: continue
                    i = np.clip(np.rint(xs + dx).astype(int), 0, W - 1); j = np.clip(np.rint(zs + dz).astype(int), 0, H - 1)
                    road[j, i] = True
    gt[road & (gt == 5)] = 16  # over water: bridge
    gt[road & (gt != 5) & (gt != 16)] = 6
    return gt

def build_from_nav(slug, scene, size, nav_path, roads_path, mission_path, out_root, rgba=None):
    px = 3.0  # 3 m per pixel, like the bakes
    W, H = int(round(size[0] / px)), int(round(size[1] / px))
    hgrid, cell, forest, water = read_nav(nav_path, flags=True)
    # Cells the grid leaves out (buildings, piers, deep water) read as height 0: take the nearest real cell's height
    hole = hgrid <= 0.01
    if hole.any() and not hole.all():
        idx = ndimage.distance_transform_edt(hole, return_distances=False, return_indices=True)
        hgrid = hgrid[tuple(idx)]
    # Lone deep cells (seen around harbours) show as pits: no cell deeper than 4 m below its neighbourhood
    hgrid = np.maximum(hgrid, ndimage.median_filter(hgrid, 5) - 4.0)
    # Ground height: the 30 m grid (nodes at cell centres) to 3 m, smooth
    jj, ii = np.mgrid[0:H, 0:W].astype('f4')
    ground = ndimage.map_coordinates(hgrid, [((jj + 0.5) * px - cell / 2) / cell, ((ii + 0.5) * px - cell / 2) / cell], order=3, mode='nearest')
    del jj, ii
    ground = ndimage.gaussian_filter(ground, 2.0).astype('f4')
    gt = labels_from_minimap(rgba, (H, W)) if rgba is not None else labels_from_nav(forest, water, cell, (H, W), px)
    gt = draw_roads(gt, read_roads(roads_path), size)
    # The 30 m grid has bumps over water (piers, breakwaters, cells half on land): keep water flat at its usual level
    wet = gt == 5
    if wet.mean() > 0.002:
        level = float(np.percentile(ground[wet], 20))
        ground = np.where(wet, np.minimum(ground, level), ground)
        ground = np.where(ndimage.binary_dilation(wet, iterations=3), ndimage.uniform_filter(ground, 5), ground).astype('f4')
    out = os.path.join(out_root, slug); os.makedirs(out, exist_ok=True)
    gh, gw = H // 4, W // 4
    g4 = ground[:gh * 4, :gw * 4].reshape(gh, 4, gw, 4).mean(axis=(1, 3))
    hmin = float(g4.min()); q = np.clip(np.rint((g4 - hmin) * 100), 0, 65535).astype('u2')
    rgb = np.zeros((gh, gw, 3), 'u1'); rgb[..., 0] = q >> 8; rgb[..., 1] = q & 255
    Image.fromarray(rgb).save(os.path.join(out, 'ground.png'), optimize=True)
    Image.fromarray(np.zeros((H, W), 'u1')).save(os.path.join(out, 'bld.png'), optimize=True)
    save_boxes(np.zeros((0, 6), '<f4'), out)
    save_forest(gt == 2, out)
    Image.fromarray(sdf_masks(gt), 'RGBA').save(os.path.join(out, 'mask.webp'), lossless=True, exact=True, method=6)  # exact: keep RGB where alpha is 0
    Image.fromarray(shade_of(ground, size, W)).save(os.path.join(out, 'shade.webp'), quality=90, method=6)
    Image.fromarray(paint(gt, ground, size, UPSCALE)).save(os.path.join(out, 'color.webp'), quality=86, method=6)
    mission = read_mission(mission_path)
    meta = {'scene': scene, 'size': list(size), 'grid': [gw, gh], 'tex': [W, H], 'hmin': round(hmin, 2),
            'zones': zones_of(mission), 'spawns': spawns_of(mission)}
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), separators=(',', ':'))
    return meta
