"""Read the game's mission files (.bascr): a zip of JSON files, each AES-256-CBC encrypted like .dek decks."""
import zipfile, json
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
KEY = b'09234237536700238099172758697347'
def dec(b):
    if b[:8] != b'fhk3s0g3': return b
    d = Cipher(algorithms.AES(KEY), modes.CBC(b[8:24])).decryptor(); p = d.update(b[24:]) + d.finalize()
    return p[:-p[-1]]
def read_mission(path):
    z = zipfile.ZipFile(path); out = {}
    for n in z.namelist(): out[n] = json.loads(dec(z.read(n)).decode('utf-8-sig'))
    return out
