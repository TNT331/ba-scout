"""Minimal reader for Unity asset bundles (UnityFS) and serialized files, written for BA Scout's map tool.
Only what the map extraction needs: LZ4 blocks, type trees, and reading objects as dicts."""
import struct, io

def lz4_block(src: bytes, out_size: int) -> bytes:
    dst = bytearray(); i = 0; n = len(src)
    while i < n:
        tok = src[i]; i += 1
        lit = tok >> 4
        if lit == 15:
            while True:
                b = src[i]; i += 1; lit += b
                if b != 255: break
        dst += src[i:i+lit]; i += lit
        if i >= n: break
        off = src[i] | (src[i+1] << 8); i += 2
        ml = tok & 15
        if ml == 15:
            while True:
                b = src[i]; i += 1; ml += b
                if b != 255: break
        ml += 4
        start = len(dst) - off
        if off >= ml: dst += dst[start:start+ml]
        else:
            for k in range(ml): dst.append(dst[start+k])
    return bytes(dst)

class R:
    def __init__(s, b, be=True, pos=0): s.b=b; s.p=pos; s.be=be
    def _u(s, fmt, n):
        v=struct.unpack_from(('>' if s.be else '<')+fmt, s.b, s.p)[0]; s.p+=n; return v
    def u8(s): v=s.b[s.p]; s.p+=1; return v
    def i8(s): return s._u('b',1)
    def u16(s): return s._u('H',2)
    def i16(s): return s._u('h',2)
    def u32(s): return s._u('I',4)
    def i32(s): return s._u('i',4)
    def u64(s): return s._u('Q',8)
    def i64(s): return s._u('q',8)
    def f32(s): return s._u('f',4)
    def f64(s): return s._u('d',8)
    def cstr(s):
        e=s.b.index(0,s.p); v=s.b[s.p:e].decode('utf8','replace'); s.p=e+1; return v
    def align(s,n=4): s.p=(s.p+n-1)//n*n
    def raw(s,n): v=s.b[s.p:s.p+n]; s.p+=n; return v

def read_bundle(data: bytes):
    r=R(data)
    sig=r.cstr(); assert sig=='UnityFS', sig
    ver=r.u32(); uver=r.cstr(); rev=r.cstr(); size=r.i64()
    csz=r.u32(); usz=r.u32(); flags=r.u32()
    if ver>=7: r.align(16)
    if flags & 0x80: info=data[len(data)-csz:]
    else: info=r.raw(csz)
    comp=flags&0x3f
    if comp==0: info_d=info
    elif comp in (2,3): info_d=lz4_block(info,usz)
    else: raise RuntimeError('blocks info compression %d'%comp)
    if flags & 0x200: r.align(16)
    ir=R(info_d); ir.raw(16); nb=ir.i32()
    blocks=[(ir.u32(),ir.u32(),ir.u16()) for _ in range(nb)]
    nn=ir.i32(); nodes=[]
    for _ in range(nn):
        off=ir.i64(); sz=ir.i64(); fl=ir.u32(); path=ir.cstr(); nodes.append((off,sz,fl,path))
    out=bytearray()
    for us,cs,fl in blocks:
        chunk=r.raw(cs); c=fl&0x3f
        if c==0: out+=chunk
        elif c in (2,3): out+=lz4_block(chunk,us)
        else: raise RuntimeError('block compression %d'%c)
    return {'unity':uver,'files':{p:bytes(out[o:o+s]) for o,s,f,p in nodes}}

# ---- Serialized files (version 19+ as used by Unity 2019-2023) ----
COMMON = None
def _common_strings():
    # Unity's built-in type-tree string table (offsets with the high bit set point here)
    s = ("AABB\0AnimationClip\0AnimationCurve\0AnimationState\0Array\0Base\0BitField\0bitset\0bool\0char\0ColorRGBA\0Component\0data\0deque\0double\0dynamic_array\0FastPropertyName\0first\0float\0Font\0GameObject\0Generic Mono\0GradientNEW\0GUID\0GUIStyle\0int\0list\0long long\0map\0Matrix4x4f\0MdFour\0MonoBehaviour\0MonoScript\0m_ByteSize\0m_Curve\0m_EditorClassIdentifier\0m_EditorHideFlags\0m_Enabled\0m_ExtensionPtr\0m_GameObject\0m_Index\0m_IsArray\0m_IsStatic\0m_MetaFlag\0m_Name\0m_ObjectHideFlags\0m_PrefabInternal\0m_PrefabParentObject\0m_Script\0m_StaticEditorFlags\0m_Type\0m_Version\0Object\0pair\0PPtr<Component>\0PPtr<GameObject>\0PPtr<Material>\0PPtr<MonoBehaviour>\0PPtr<MonoScript>\0PPtr<Object>\0PPtr<Prefab>\0PPtr<Sprite>\0PPtr<TextAsset>\0PPtr<Texture>\0PPtr<Texture2D>\0PPtr<Transform>\0Prefab\0Quaternionf\0Rectf\0RectInt\0RectOffset\0second\0set\0short\0size\0SInt16\0SInt32\0SInt64\0SInt8\0staticvector\0string\0TextAsset\0TextMesh\0Texture\0Texture2D\0Transform\0TypelessData\0UInt16\0UInt32\0UInt64\0UInt8\0unsigned int\0unsigned long long\0unsigned short\0vector\0Vector2f\0Vector3f\0Vector4f\0m_ScriptingClassIdentifier\0Gradient\0Type*\0int2_storage\0int3_storage\0BoundsInt\0m_CorrespondingSourceObject\0m_PrefabInstance\0m_PrefabAsset\0FileSize\0Hash128\0RenderingLayerMask\0")
    out={}; off=0
    for part in s.split('\0'):
        out[off]=part; off+=len(part)+1
    return out

class Node:
    __slots__=('type','name','size','level','flags','children')
    def __init__(s,t,n,sz,lv,fl): s.type=t;s.name=n;s.size=sz;s.level=lv;s.flags=fl;s.children=[]

def _read_tree(r, ver):
    global COMMON
    if COMMON is None: COMMON=_common_strings()
    nn=r.i32(); sb=r.i32()
    raw=[]
    for _ in range(nn):
        v=r.u16(); lvl=r.u8(); arr=r.u8(); to=r.u32(); no=r.u32(); sz=r.i32(); idx=r.i32(); fl=r.i32()
        if ver>=19: r.u64()
        raw.append((lvl,arr,to,no,sz,fl))
    strs=r.raw(sb)
    def S(o):
        if o & 0x80000000: return COMMON.get(o & 0x7fffffff,'?')
        e=strs.index(0,o); return strs[o:e].decode('utf8','replace')
    nodes=[Node(S(to),S(no),sz,lvl,fl) for lvl,arr,to,no,sz,fl in raw]
    stack=[]
    for n in nodes:
        while stack and stack[-1].level>=n.level: stack.pop()
        if stack: stack[-1].children.append(n)
        stack.append(n)
    return nodes[0]

class SerializedFile:
    def __init__(s, data, res=None):
        s.data=data; s.res=res or {}
        r=R(data,True)
        msz=r.u32(); fsz=r.u32(); ver=r.u32(); doff=r.u32()
        if ver>=9: be=r.u8(); r.raw(3)
        else: be=1
        if ver>=22: msz=r.u32(); fsz=r.i64(); doff=r.i64(); r.i64()
        s.ver=ver; s.doff=doff; r.be=bool(be)
        s.unity=r.cstr(); s.platform=r.i32()
        tt=r.u8()!=0
        nt=r.i32(); s.types=[]
        for _ in range(nt):
            cid=r.i32(); strip=r.u8(); sidx=r.i16()
            if (ver>=16 and cid==114) or sidx>=0: r.raw(16)
            r.raw(16)
            tree=_read_tree(r,ver) if tt else None
            if ver>=21: n=r.i32(); r.raw(4*n)
            s.types.append((cid,tree))
        no=r.i32(); s.objects=[]
        for _ in range(no):
            r.align(4); pid=r.i64()
            bs=r.i64() if ver>=22 else r.u32(); bsz=r.u32(); ti=r.i32()
            s.objects.append((pid,bs,bsz,ti))
        s.r_be=r.be
    def class_id(s,o): return s.types[o[3]][0]
    def read(s,o):
        pid,bs,bsz,ti=o; tree=s.types[ti][1]
        r=R(s.data,s.r_be,s.doff+bs)
        return _read_value(r,tree)

def _read_value(r, n):
    t=n.type; al=bool(n.flags & 0x4000)
    if t in ('SInt8',): v=r.i8()
    elif t in ('UInt8','char'): v=r.u8()
    elif t=='bool': v=r.u8()!=0
    elif t in ('SInt16','short'): v=r.i16()
    elif t in ('UInt16','unsigned short'): v=r.u16()
    elif t in ('SInt32','int'): v=r.i32()
    elif t in ('UInt32','unsigned int','Type*'): v=r.u32()
    elif t in ('SInt64','long long'): v=r.i64()
    elif t in ('UInt64','unsigned long long','FileSize'): v=r.u64()
    elif t=='float': v=r.f32()
    elif t=='double': v=r.f64()
    elif t=='string':
        ln=r.i32(); v=r.raw(ln).decode('utf8','replace'); r.align(4)
    elif t=='TypelessData':
        ln=r.i32(); v=r.raw(ln)
    elif n.children and n.children[0].type=='Array':
        v=_read_array(r,n.children[0])
        if n.children[0].flags & 0x4000: al=True
    else:
        v={}
        for c in n.children: v[c.name]=_read_value(r,c)
    if al: r.align(4)
    return v

def _read_array(r, arr):
    size=r.i32(); el=arr.children[1]
    if el.type in ('UInt8','char') and not el.children: return r.raw(size)
    if el.type=='float' and not el.children:
        v=list(struct.unpack_from(('>' if r.be else '<')+'%df'%size, r.b, r.p)); r.p+=4*size; return v
    if el.type in ('SInt32','int') and not el.children:
        v=list(struct.unpack_from(('>' if r.be else '<')+'%di'%size, r.b, r.p)); r.p+=4*size; return v
    if el.type in ('UInt16','unsigned short') and not el.children:
        v=list(struct.unpack_from(('>' if r.be else '<')+'%dH'%size, r.b, r.p)); r.p+=2*size; return v
    return [_read_value(r,el) for _ in range(size)]
