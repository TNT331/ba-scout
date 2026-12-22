"""BC7 texture decoder (all 8 modes), written from the format spec for BA Scout's map tool."""
import numpy as np
P2 = [0xCCCC,0x8888,0xEEEE,0xECC8,0xC880,0xFEEC,0xFEC8,0xEC80,0xC800,0xFFEC,0xFE80,0xE800,0xFFE8,0xFF00,0xFFF0,0xF000,0xF710,0x008E,0x7100,0x08CE,0x008C,0x7310,0x3100,0x8CCE,0x088C,0x3110,0x6666,0x366C,0x17E8,0x0FF0,0x718E,0x399C,0xaaaa,0xf0f0,0x5a5a,0x33cc,0x3c3c,0x55aa,0x9696,0xa55a,0x73ce,0x13c8,0x324c,0x3bdc,0x6996,0xc33c,0x9966,0x0660,0x0272,0x04e4,0x4e40,0x2720,0xc936,0x936c,0x39c6,0x639c,0x9336,0x9cc6,0x817e,0xe718,0xccf0,0x0fcc,0x7744,0xee22]
P3 = [
"0011001102210222","0001001122112221","0000200122112211","0222002200110111","0000000011221122","0011001100220022","0022002211111111","0011001122112211",
"0000000011112222","0000111111112222","0000111122222222","0012001200120012","0112011201120112","0122012201220122","0011011211221222","0011200122002220",
"0001001101121122","0111001120012200","0000112211221122","0022002200221111","0111011102220222","0001000122212221","0000001101220122","0000110022102210",
"0122012200110000","0012001211222222","0110122112210110","0000011012211221","0022110211020022","0110011020022222","0011012201220011","0000200022112221",
"0000000211222222","0222002200120011","0011001200220222","0120012001200120","0000111122220000","0120120120120120","0120201212010120","0011220011220011",
"0011112222000011","0101010122222222","0000000021212121","0022112200221122","0022001100220011","0220122102201221","0101222222220101","0000212121212121",
"0101010101012222","0222011102220111","0002111200021112","0000211221122112","0222011101110222","0002111211120002","0110011001102222","0000000021122112",
"0110011022222222","0022001100110022","0022112211220022","0000000000002112","0002000100020001","0222122202221222","0101222222222222","1111201220122012"]
P3 = [[int(c) for c in s] for s in P3]
A2 = [15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,2,8,2,2,8,8,15,2,8,2,2,8,8,2,2,15,15,6,8,2,8,15,15,2,8,2,2,2,15,15,6,6,2,6,8,15,15,2,2,15,15,15,15,15,2,2,15]
A3a = [3,3,15,15,8,3,15,15,8,8,6,6,6,5,3,3,3,3,8,15,3,3,6,10,5,8,8,6,8,5,15,15,8,15,3,5,6,10,8,15,15,3,15,5,15,15,15,15,3,15,5,5,5,8,5,10,5,10,8,13,15,12,3,3]
A3b = [15,8,8,3,15,15,3,8,15,15,15,15,15,15,15,8,15,8,15,3,15,8,15,8,3,15,6,10,15,15,10,8,15,3,15,10,10,8,9,10,6,15,8,15,3,6,6,8,15,3,15,15,15,15,15,15,15,15,15,15,3,15,15,8]
W2 = [0,21,43,64]; W3 = [0,9,18,27,37,46,55,64]; W4 = [0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64]
WT = {2: W2, 3: W3, 4: W4}
# mode: subsets, partition bits, rotation bits, idxsel bits, color bits, alpha bits, pbits (per endpoint / shared), index bits, index2 bits
MODES = [(3,4,0,0,4,0,'e',3,0),(2,6,0,0,6,0,'s',3,0),(3,6,0,0,5,0,'n',2,0),(2,6,0,0,7,0,'e',2,0),(1,0,2,1,5,6,'n',2,3),(1,0,2,0,7,8,'n',2,2),(1,0,0,0,7,7,'e',4,0),(2,6,0,0,5,5,'e',2,0)]

class Bits:
    def __init__(s, b): s.v = int.from_bytes(b, 'little'); s.p = 0
    def get(s, n):
        r = (s.v >> s.p) & ((1 << n) - 1); s.p += n; return r

def subset_of(ns, part, i):
    if ns == 1: return 0
    if ns == 2: return (P2[part] >> i) & 1
    return P3[part][i]

def anchors(ns, part):
    if ns == 1: return [0]
    if ns == 2: return [0, A2[part]]
    return [0, A3a[part], A3b[part]]

def block(b):
    if b[0] == 0: return np.zeros((16, 4), 'u1')
    m = 0
    while not (b[0] >> m) & 1: m += 1
    ns, pb, rb, ib, cb, ab, pt, ix, ix2 = MODES[m]
    r = Bits(b); r.get(m + 1)
    part = r.get(pb); rot = r.get(rb); sel = r.get(ib)
    ne = ns * 2
    c = np.zeros((ne, 4), 'i4')
    for ch in range(3):
        for e in range(ne): c[e, ch] = r.get(cb)
    if ab:
        for e in range(ne): c[e, 3] = r.get(ab)
    else: c[:, 3] = 255
    if pt == 'e':
        p = [r.get(1) for _ in range(ne)]
    elif pt == 's':
        p = []; 
        for _ in range(ns): v = r.get(1); p += [v, v]
    else: p = None
    def expand(v, bits):
        return (v << (8 - bits)) | (v >> (2 * bits - 8)) if bits < 8 else v
    for e in range(ne):
        for ch in range(4):
            if ch == 3 and not ab: continue
            bits = cb if ch < 3 else ab
            v = c[e, ch]
            if p is not None: v = (v << 1) | p[e]; bits += 1
            c[e, ch] = expand(v, bits)
    anc = anchors(ns, part)
    idx = []
    for i in range(16):
        n = ix - (1 if i in anc and (i == 0 or ns > 1) else 0)
        if i in anc: n = ix - 1
        idx.append(r.get(n))
    idx2 = []
    if ix2:
        for i in range(16): idx2.append(r.get(ix2 - (1 if i == 0 else 0)))
    out = np.zeros((16, 4), 'i4')
    for i in range(16):
        s = subset_of(ns, part, i); e0, e1 = c[2 * s], c[2 * s + 1]
        if ix2:
            ci, ai, cbits, abits = (idx2[i], idx[i], ix2, ix) if sel else (idx[i], idx2[i], ix, ix2)
            wc = WT[cbits][ci]; wa = WT[abits][ai]
            col = ((64 - wc) * e0[:3] + wc * e1[:3] + 32) >> 6
            a = ((64 - wa) * e0[3] + wa * e1[3] + 32) >> 6
            px = np.array([col[0], col[1], col[2], a])
        else:
            w = WT[ix][idx[i]]; px = ((64 - w) * e0 + w * e1 + 32) >> 6
        if rot == 1: px[[0, 3]] = px[[3, 0]]
        elif rot == 2: px[[1, 3]] = px[[3, 1]]
        elif rot == 3: px[[2, 3]] = px[[3, 2]]
        out[i] = px
    return out.astype('u1')

def decode(data, w, h):
    bw, bh = (w + 3) // 4, (h + 3) // 4
    img = np.zeros((bh * 4, bw * 4, 4), 'u1')
    for by in range(bh):
        for bx in range(bw):
            o = (by * bw + bx) * 16
            img[by * 4:by * 4 + 4, bx * 4:bx * 4 + 4] = block(data[o:o + 16]).reshape(4, 4, 4)
    return img[:h, :w]
