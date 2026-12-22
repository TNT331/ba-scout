"""Build every competitive map for the replay map. Usage: python3 build_all.py <StreamingAssets folder> <out folder>
Copy from the game: StreamingAssets/aa/PC/mapsettings_*.bundle and StreamingAssets/SharedMissions/*_network/*.bascr."""
import sys, os, json, glob
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from extract import build, build_from_minimap
from unityfs import read_bundle, SerializedFile
from bc7 import decode

# Newer maps: no height bake in the bundles yet, so the in-game minimap (BC7) is used: [slug, scene, bundle key, texture name, map size]
MINIMAP_ONLY = [['kadaga-military-base', 'Kadaga Military Base', 'mapsettingskadagamilitarybase', 'KadagaMilitaryBase', 9000],
                ['nuclear-lenin', 'NuclearLenin', '_', 'NuclearLenin', 9000],
                ['tallinn-fortress', 'Tallinn Fortress', '_', 'Tallinn Fortress', 9000]]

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
        if key:
            bundle = glob.glob(os.path.join(pc, 'mapsettings_assets_' + key + '*.bundle'))[0]
            m = build(slug, scene, bundle, mission, out)
        else:
            mm = next((x for x in MINIMAP_ONLY if x[0] == slug), None)
            if not mm: print('skip', slug, '(no map data found)'); continue
            bundle = glob.glob(os.path.join(pc, 'mapsettings_assets_' + mm[2] + '*.bundle'))[0]
            m = build_from_minimap(slug, scene, (float(mm[4]), float(mm[4])), minimap(bundle, mm[3]), mission, out)
        index.append({'scene': scene, 'slug': slug, 'size': m['size']})
        print(slug, 'ok')
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), separators=(',', ':'))

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
