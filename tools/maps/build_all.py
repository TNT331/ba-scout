"""Build every competitive map for the replay map. Usage: python3 build_all.py <StreamingAssets folder> <out folder>
Copy from the game: StreamingAssets/aa/PC/mapsettings_*.bundle and StreamingAssets/SharedMissions/*_network/*.bascr."""
import sys, os, json, glob
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from extract import build, build_from_nav
from unityfs import read_bundle, SerializedFile
from bc7 import decode
from ng import read_nav

# Newer maps: no bake in the bundles, built from the navigation files + the in-game minimap where there is one:
# slug -> (bundle key, minimap texture name) or None (no minimap in the bundles: height and roads only)
NAV_ONLY = {'kadaga-military-base': ('mapsettingskadagamilitarybase', 'KadagaMilitaryBase'),
            'nuclear-lenin': ('_', 'NuclearLenin'),
            'tallinn-fortress': ('_', 'Tallinn Fortress'),
            'coal-mountain': None,  # the "kombinat" bake is an older, different map (12 x 6 km)
            'daugavpils': None}

def minimap(bundle, name):
    b = read_bundle(open(bundle, 'rb').read())
    for k, data in b['files'].items():
        if k.endswith('.resS'): continue
        sf = SerializedFile(data); res = b['files'].get(k + '.resS', b'')
        for o in sf.objects:
            if sf.class_id(o) != 28: continue
            v = sf.read(o)
            if v['m_Name'] == name:
                sd = v['m_StreamData']; raw = res[sd['offset']:sd['offset'] + sd['size']] if sd['size'] else v['image data']
                return decode(raw, v['m_Width'], v['m_Height'])  # first row is z = 0 for these textures
    raise SystemExit('minimap %s not found' % name)

def main(sa, out):
    here = os.path.dirname(__file__)
    pc = os.path.join(sa, 'aa', 'PC'); miss = os.path.join(sa, 'SharedMissions')
    index = []
    for slug, scene, key in json.load(open(os.path.join(here, 'maps.json'))):
        mission = os.path.join(miss, scene + '_network', scene + '_network.bascr')
        if slug in NAV_ONLY:
            nav = os.path.join(sa, 'Navigation', scene + '.ng')
            hg, cell = read_nav(nav)
            size = (float(round((hg.shape[1] - 1) * cell / 1000) * 1000), float(round((hg.shape[0] - 1) * cell / 1000) * 1000))
            mm = NAV_ONLY[slug]
            rgba = None
            if mm:
                bundle = glob.glob(os.path.join(pc, 'mapsettings_assets_' + mm[0] + '*.bundle'))[0]
                rgba = minimap(bundle, mm[1])
            m = build_from_nav(slug, scene, size, nav, os.path.join(sa, 'Navigation', scene + '_roads.ng'), mission, out, rgba)
        elif key:
            bundle = glob.glob(os.path.join(pc, 'mapsettings_assets_' + key + '*.bundle'))[0]
            m = build(slug, scene, bundle, mission, out)
        else:
            print('skip', slug, '(no map data found)'); continue
        index.append({'scene': scene, 'slug': slug, 'size': m['size']})
        print(slug, 'ok')
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), separators=(',', ':'))

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
