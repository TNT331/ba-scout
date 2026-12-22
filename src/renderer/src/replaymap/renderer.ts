// The replay map renderer (WebGL2, no libraries): terrain with our map colours, buildings, trees, zones,
// units, tracers, shells and impact rings. Draws one frame for a given replay time and camera.
import { attrib, buffer, program, texture } from './gl'
import { invert, lookAt, mul, ortho, perspective, project, type Mat4 } from './math'
import { MODELS, renderMesh, type ModelKind, type RenderMesh } from './models'
import { buildingMesh, terrainMesh, treeInstances, type MapData } from './mapData'

export interface Camera {
  /** Point looked at (map coords) */
  tx: number
  tz: number
  /** Distance from that point, metres */
  dist: number
  /** Turn around the point (radians) and tilt: 90° looks straight down */
  yaw: number
  pitch: number
  /** Flat (orthographic, no perspective) like a map, or perspective */
  ortho?: boolean
}

/** A 3D model to draw: where, which way it faces (yaw from +z towards +x), nose up/down, colour */
export interface ModelDraw {
  kind: ModelKind
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  r: number
  g: number
  b: number
  /** Extra size factor (1 = normal) */
  scale?: number
}

/** A wide line in screen pixels (trails, tracers) */
export interface Trail {
  pts: number[]
  r: number
  g: number
  b: number
  /** Opacity at the newest point; fades to 0 at the oldest */
  a: number
  width: number
}

/** A dot to draw: map position, colour, size in pixels, shape */
export interface Mark {
  x: number
  y: number
  z: number
  r: number
  g: number
  b: number
  a: number
  size: number
  /** 0 dot, 1 triangle (air), 2 ring, 3 cross (wreck), 4 diamond (missile), 5 soft glow, 6 unit icon */
  shape: number
  /** Icon cell in the atlas (shape 6) */
  icon?: number
}

export interface Line {
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
  r: number
  g: number
  b: number
  a: number
}

export interface ZoneDraw {
  x: number
  z: number
  hx: number
  hz: number
  yaw: number
  r: number
  g: number
  b: number
  /** Round zone (radius hx) instead of a rectangle */
  round?: boolean
}

const TERRAIN_VS = `
in vec3 a_pos; in vec3 a_nrm;
uniform mat4 u_mvp; uniform vec2 u_size;
out vec2 v_uv; out vec3 v_n; out vec2 v_xz;
void main(){ v_uv = a_pos.xz / u_size; v_n = a_nrm; v_xz = a_pos.xz; gl_Position = u_mvp * vec4(a_pos, 1.0); }`
const TERRAIN_FS = `
in vec2 v_uv; in vec3 v_n; in vec2 v_xz;
uniform sampler2D u_tex; uniform vec3 u_sun; uniform float u_px;
uniform int u_nz; uniform vec4 u_zr[16]; uniform vec3 u_zrot[16]; uniform vec3 u_zc[16];
out vec4 o;
void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  float l = 0.55 + 0.6 * max(dot(normalize(v_n), u_sun), 0.0);
  c *= l;
  for (int i = 0; i < 16; i++) {
    if (i >= u_nz) break;
    vec2 d = v_xz - u_zr[i].xy;
    vec2 q = vec2(d.x * u_zrot[i].x - d.y * u_zrot[i].y, d.x * u_zrot[i].y + d.y * u_zrot[i].x);
    vec2 e = u_zr[i].zw - abs(q);
    float m = u_zrot[i].z > 0.5 ? u_zr[i].z - length(d) : min(e.x, e.y);
    float inside = step(0.0, m);
    // Crisp bright edge, a soft glow on both sides of it, and a faint fill
    float core = 1.0 - smoothstep(u_px * 1.2, u_px * 2.2, abs(m));
    float glow = 1.0 - smoothstep(0.0, u_px * 9.0, abs(m));
    c = mix(c, u_zc[i] * 0.55 + c * 0.45, inside * 0.35);
    c += u_zc[i] * glow * glow * 0.35;
    c = mix(c, min(vec3(1.0), u_zc[i] * 1.25 + 0.08), core);
  }
  o = vec4(c, 1.0);
}`
const BLD_VS = `
in vec3 a_pos; in vec3 a_nrm; in float a_shade;
uniform mat4 u_mvp; out vec3 v_n; out float v_s; out float v_h;
void main(){ v_n = a_nrm; v_s = a_shade; v_h = a_pos.y; gl_Position = u_mvp * vec4(a_pos, 1.0); }`
const BLD_FS = `
in vec3 v_n; in float v_s; in float v_h; uniform vec3 u_sun; out vec4 o;
void main(){ float l = 0.55 + 0.5 * max(dot(v_n, u_sun), 0.0); o = vec4(vec3(0.27, 0.32, 0.4) * v_s * l, 1.0); }`
const TREE_VS = `
in vec3 a_pos; in vec4 a_inst;
uniform mat4 u_mvp; uniform float u_scale; out float v_l; out float v_k;
void main(){
  float s = a_inst.w;
  vec3 p = vec3(a_pos.x * 5.0 * s * u_scale, a_pos.y * 15.0 * s * u_scale, a_pos.z * 5.0 * s * u_scale) + a_inst.xyz;
  v_l = 0.6 + 0.4 * a_pos.y + 0.25 * a_pos.x;
  v_k = fract(sin(dot(a_inst.xz, vec2(12.9898, 78.233))) * 43758.5453);
  gl_Position = u_mvp * vec4(p, 1.0);
}`
const TREE_FS = `
in float v_l; in float v_k; out vec4 o;
void main(){ vec3 c = mix(vec3(0.07, 0.2, 0.14), vec3(0.11, 0.27, 0.16), v_k); o = vec4(c * v_l, 1.0); }`
const MARK_VS = `
in vec3 a_pos; in vec4 a_col; in vec3 a_sz;
uniform mat4 u_mvp; uniform float u_dpr; out vec4 v_col; flat out float v_shape; flat out float v_icon;
void main(){ v_col = a_col; v_shape = a_sz.y; v_icon = a_sz.z; gl_Position = u_mvp * vec4(a_pos, 1.0); gl_PointSize = a_sz.x * u_dpr; }`
const MARK_FS = `
in vec4 v_col; flat in float v_shape; flat in float v_icon; uniform sampler2D u_icons; uniform vec2 u_grid; out vec4 o;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0; float a = 0.0; float r = length(p); vec3 c = v_col.rgb;
  int s = int(v_shape + 0.5);
  if (s == 0) { a = 1.0 - smoothstep(0.7, 0.85, r); c = mix(vec3(0.05), c, step(r, 0.62)); }
  else if (s == 1) { float t = max(abs(p.x) * 1.7 + p.y * 0.95, -p.y); a = 1.0 - smoothstep(0.8, 0.95, t); c = mix(vec3(0.05), c, step(t, 0.66)); }
  else if (s == 2) { a = (1.0 - smoothstep(0.86, 1.0, r)) * smoothstep(0.62, 0.76, r); }
  else if (s == 3) { float d = min(abs(p.x - p.y), abs(p.x + p.y)); a = (1.0 - smoothstep(0.12, 0.22, d)) * step(r, 0.95); }
  else if (s == 4) { float d = abs(p.x) + abs(p.y); a = 1.0 - smoothstep(0.7, 0.9, d); }
  else if (s == 6) {
    vec2 cellxy = vec2(mod(v_icon, u_grid.x), floor(v_icon / u_grid.x));
    vec4 t = texture(u_icons, (cellxy + gl_PointCoord) / u_grid);
    a = max(t.r, t.g); c = mix(vec3(0.04, 0.05, 0.06), v_col.rgb, t.r);
  }
  else { a = pow(max(0.0, 1.0 - r), 2.0); }
  if (a < 0.01) discard;
  o = vec4(c, v_col.a * a);
}`
export const MODEL_VS = `
in vec3 a_pos; in vec3 a_nrm; in float a_acc; in vec4 a_i0; in vec4 a_i1; in vec3 a_ic;
uniform mat4 u_mvp; uniform float u_ol; out vec3 v_n; out float v_acc; out vec3 v_c; out vec3 v_w; out float v_h;
void main(){
  float cy = cos(a_i0.w), sy = sin(a_i0.w), cp = cos(a_i1.x), sp = sin(a_i1.x), s = a_i1.y;
  vec3 p = a_pos * s; vec3 n = a_nrm;
  // pitch about x (nose up), then yaw about y
  p = vec3(p.x, p.y * cp + p.z * sp, -p.y * sp + p.z * cp); n = vec3(n.x, n.y * cp + n.z * sp, -n.y * sp + n.z * cp);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy); n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);
  // Outline pass: the shell pushed out along the normals by u_ol metres
  p += n * u_ol;
  v_n = n; v_acc = a_acc; v_c = a_ic; v_h = a_pos.y; v_w = p + a_i0.xyz;
  gl_Position = u_mvp * vec4(v_w, 1.0);
}`
export const MODEL_FS = `
in vec3 v_n; in float v_acc; in vec3 v_c; in vec3 v_w; in float v_h; uniform vec3 u_sun; uniform vec3 u_eye; uniform float u_alpha; uniform float u_ol; out vec4 o;
void main(){
  if (u_ol > 0.0) { if (v_acc < -1.5) discard; o = vec4(0.03, 0.035, 0.05, 0.9); return; }
  // Ground shadow: dark in the middle, fading out at the rim (not drawn in the see-through pass)
  if (v_acc < -1.5) { o = vec4(0.0, 0.0, 0.0, u_alpha > 0.99 ? 0.62 * (1.0 - clamp(-2.0 - v_acc, 0.0, 1.0)) : 0.0); return; }
  vec3 V = normalize(u_eye - v_w);
  vec3 n = normalize(v_n); if (dot(n, V) < 0.0) n = -n;
  // Armour paint: the player's colour, a little muted; details darker; tracks, glass and metal dark; bright parts light
  vec3 paint = mix(v_c, vec3(0.3, 0.32, 0.3), 0.45) * 0.9;
  vec3 base = v_acc > 2.5 ? vec3(0.34, 0.24, 0.14) : v_acc > 1.5 ? vec3(0.64, 0.47, 0.28) : v_acc < -0.5 ? vec3(0.15, 0.16, 0.17) : v_acc < 0.0 ? paint * 0.58 : mix(paint, vec3(0.86, 0.86, 0.82), v_acc);
  float dif = max(dot(n, u_sun), 0.0);
  vec3 amb = mix(vec3(0.1, 0.11, 0.14), vec3(0.32, 0.35, 0.42), 0.5 + 0.5 * n.y);
  float spec = pow(max(dot(n, normalize(u_sun + V)), 0.0), 40.0) * 0.22;
  float rim = 0.0;
  float ao = clamp(0.62 + 0.3 * v_h, 0.62, 1.0);
  vec3 c = base * (amb + dif * vec3(1.0, 0.96, 0.9) * 1.05) * ao + spec + rim * (base * 0.5 + 0.15);
  o = vec4(c, u_alpha);
}`
const TRAIL_VS = `
in vec3 a_p0; in vec3 a_p1; in vec2 a_st; in vec4 a_col; in float a_w;
uniform mat4 u_mvp; uniform vec2 u_view; out vec4 v_col;
void main(){
  vec4 c0 = u_mvp * vec4(a_p0, 1.0), c1 = u_mvp * vec4(a_p1, 1.0);
  vec2 s0 = c0.xy / max(c0.w, 0.001) * u_view, s1 = c1.xy / max(c1.w, 0.001) * u_view;
  vec2 d = normalize(s1 - s0 + vec2(1e-5, 0.0)); vec2 nn = vec2(-d.y, d.x);
  vec4 c = a_st.y < 0.5 ? c0 : c1;
  c.xy += nn * a_st.x * a_w / u_view * c.w;
  v_col = a_col; gl_Position = c;
}`
const TRAIL_FS = `in vec4 v_col; out vec4 o; void main(){ o = v_col; }`
const LINE_VS = `
in vec3 a_pos; in vec4 a_col; uniform mat4 u_mvp; out vec4 v_col;
void main(){ v_col = a_col; gl_Position = u_mvp * vec4(a_pos, 1.0); }`
const LINE_FS = `in vec4 v_col; out vec4 o; void main(){ o = v_col; }`

/** A mark flat on the ground: aim ring, blast, scorch or kill pulse */
export interface Decal {
  x: number; y: number; z: number
  /** Radius in metres, but at least minPx screen pixels */
  radius: number; minPx: number
  /** 0 aim (shell/bomb on its way), 1 blast, 2 scorch left behind, 3 kill pulse, 4 supply being drawn */
  type: 0 | 1 | 2 | 3 | 4
  /** 0..1 through its life */
  p: number
  r: number; g: number; b: number
}
const DECAL_VS = `
in vec2 a_q; in vec4 a_d0; in vec2 a_d1; in vec3 a_c;
uniform mat4 u_mvp; out vec2 v_uv; out float v_t; out float v_p; out vec3 v_c;
void main(){
  v_uv = a_q; v_t = a_d1.x; v_p = a_d1.y; v_c = a_c;
  gl_Position = u_mvp * vec4(a_d0.x + a_q.x * a_d0.w, a_d0.y + 0.8, a_d0.z + a_q.y * a_d0.w, 1.0);
}`
const DECAL_FS = `
in vec2 v_uv; in float v_t; in float v_p; in vec3 v_c; out vec4 o;
void main(){
  float r = length(v_uv);
  if (r > 1.0) discard;
  float aa = max(fwidth(r), 0.004), p = v_p, a;
  vec3 c;
  if (v_t < 0.5) {
    // Aim: dashed ring at the blast radius and a centre dot, brighter as the round gets close
    float ring = 1.0 - smoothstep(aa * 0.7, aa * 1.7, abs(r - 0.9));
    float dash = step(0.42, fract(atan(v_uv.y, v_uv.x) / 6.2831853 * 16.0));
    float pip = 1.0 - smoothstep(aa * 1.4, aa * 2.8, r);
    float fill = (1.0 - smoothstep(0.86, 0.9, r)) * 0.07 * p;
    a = (0.28 + 0.72 * p * p) * (ring * dash + pip) + fill; c = v_c * 1.25;
  } else if (v_t < 1.5) {
    // Blast: grows to the full radius, bright fill at first, then fades
    float grow = 0.35 + 0.65 * (1.0 - pow(1.0 - p, 3.0));
    float edge = 1.0 - smoothstep(0.02, 0.02 + aa * 1.5, abs(r - grow));
    float fill = (1.0 - smoothstep(grow - aa, grow, r)) * (0.18 + 0.5 * (1.0 - smoothstep(0.0, 0.25, p)) * (1.0 - r));
    a = pow(1.0 - p, 1.4) * (0.75 * edge + fill); c = v_c * 1.4;
  } else if (v_t < 2.5) {
    // Scorch left on the ground: an uneven dark patch that fades away
    float ang = atan(v_uv.y, v_uv.x), sd = v_c.x * 40.0;
    float wob = 0.78 + 0.1 * sin(ang * 5.0 + sd) + 0.07 * sin(ang * 9.0 + sd * 1.7) + 0.05 * sin(ang * 14.0 - sd);
    float blot = 1.0 - smoothstep(wob - 0.3, wob, r);
    float core = 1.0 - smoothstep(0.0, 0.45, r);
    a = (0.5 * blot + 0.25 * core) * (1.0 - p) * (1.0 - p);
    o = vec4(0.02, 0.018, 0.015, a); return;
  } else if (v_t > 3.5) {
    // Supply in use: rings in the given colour rippling out from the pile
    float q = 0.25 + 0.75 * p;
    float ring = 1.0 - smoothstep(aa, aa * 3.0, abs(r - q));
    float glow = (1.0 - smoothstep(0.0, 0.45, r)) * 0.35;
    a = ring * (1.0 - p) + glow; c = v_c * 1.3;
  } else {
    // Kill pulse: a ring with a soft halo
    float d = abs(r - 0.82);
    float line = 1.0 - smoothstep(0.014, 0.014 + aa, d);
    float halo = exp(-d * 16.0);
    c = mix(vec3(1.0, 0.54, 0.24) * 1.3, vec3(1.0, 0.85, 0.66) * 1.8, line);
    a = pow(1.0 - p, 0.7) * (0.9 * line + 0.45 * halo);
  }
  o = vec4(c, a);
}`

/** Unit cone for a tree: 7 sides, apex up */
function coneMesh(): Float32Array {
  const v: number[] = []
  const n = 7
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
    v.push(Math.cos(a0), 0.15, Math.sin(a0), 0, 1, 0, Math.cos(a1), 0.15, Math.sin(a1))
  }
  return new Float32Array(v)
}

export class MapRenderer {
  private gl: WebGL2RenderingContext
  private map: MapData | null = null
  private progs: Record<string, WebGLProgram> = {}
  private vaos: Record<string, WebGLVertexArrayObject> = {}
  private counts: Record<string, number> = {}
  private tex: WebGLTexture | null = null
  private markBuf: WebGLBuffer
  private trailBuf: WebGLBuffer
  private decalBuf: WebGLBuffer
  private modelVao = new Map<ModelKind, { vao: WebGLVertexArrayObject; ib: WebGLBuffer; n: number; len: number }>()
  /** Metres per screen pixel at the look-at point (for keeping models readable when zoomed out) */
  worldPerPx = 1
  private iconTex: WebGLTexture | null = null
  private iconGrid: [number, number] = [1, 1]
  private lineBuf: WebGLBuffer
  mvp: Mat4 = new Float32Array(16)
  showTrees = true
  showBuildings = true
  private lost = false

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false })
    if (!gl) throw new Error('This PC can’t draw 3D (WebGL2 is off).')
    this.gl = gl
    this.progs.terrain = program(gl, TERRAIN_VS, TERRAIN_FS)
    this.progs.bld = program(gl, BLD_VS, BLD_FS)
    this.progs.tree = program(gl, TREE_VS, TREE_FS)
    this.progs.mark = program(gl, MARK_VS, MARK_FS)
    this.progs.line = program(gl, LINE_VS, LINE_FS)
    this.progs.model = program(gl, MODEL_VS, MODEL_FS)
    this.progs.trail = program(gl, TRAIL_VS, TRAIL_FS)
    this.progs.decal = program(gl, DECAL_VS, DECAL_FS)
    this.decalBuf = gl.createBuffer()!
    this.vaos.decal = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.decal)
    attrib(gl, this.progs.decal, 'a_q', buffer(gl, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1])), 2)
    attrib(gl, this.progs.decal, 'a_d0', this.decalBuf, 4, 36, 0, 1)
    attrib(gl, this.progs.decal, 'a_d1', this.decalBuf, 2, 36, 16, 1)
    attrib(gl, this.progs.decal, 'a_c', this.decalBuf, 3, 36, 24, 1)
    this.trailBuf = gl.createBuffer()!
    this.vaos.trail = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.trail)
    const tp = this.progs.trail
    attrib(gl, tp, 'a_p0', this.trailBuf, 3, 52, 0)
    attrib(gl, tp, 'a_p1', this.trailBuf, 3, 52, 12)
    attrib(gl, tp, 'a_st', this.trailBuf, 2, 52, 24)
    attrib(gl, tp, 'a_col', this.trailBuf, 4, 52, 32)
    attrib(gl, tp, 'a_w', this.trailBuf, 1, 52, 48)
    // One vertex array per model kind: its mesh plus a per-instance buffer
    for (const [kind, m] of Object.entries(MODELS)) this.addModel(kind as ModelKind, m)
    gl.bindVertexArray(null)
    this.markBuf = gl.createBuffer()!
    this.lineBuf = gl.createBuffer()!
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true })
  }

  private addModel(kind: ModelKind, m: RenderMesh): { vao: WebGLVertexArrayObject; ib: WebGLBuffer; n: number; len: number } {
    const gl = this.gl, mp = this.progs.model
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    attrib(gl, mp, 'a_pos', buffer(gl, m.pos), 3)
    attrib(gl, mp, 'a_nrm', buffer(gl, m.nrm), 3)
    attrib(gl, mp, 'a_acc', buffer(gl, m.accent), 1)
    const ib = gl.createBuffer()!
    attrib(gl, mp, 'a_i0', ib, 4, 44, 0, 1)
    attrib(gl, mp, 'a_i1', ib, 4, 44, 16, 1)
    attrib(gl, mp, 'a_ic', ib, 3, 44, 32, 1)
    const v = { vao, ib, n: m.pos.length / 3, len: m.length }
    this.modelVao.set(kind, v)
    return v
  }

  setMap(m: MapData): void {
    const gl = this.gl
    this.map = m
    this.tex = texture(gl, m.color)
    const t = terrainMesh(m)
    this.vaos.terrain = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.terrain)
    attrib(gl, this.progs.terrain, 'a_pos', buffer(gl, t.pos), 3)
    attrib(gl, this.progs.terrain, 'a_nrm', buffer(gl, t.nrm), 3)
    buffer(gl, t.idx, gl.ELEMENT_ARRAY_BUFFER)
    this.counts.terrain = t.idx.length
    const b = buildingMesh(m)
    this.vaos.bld = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.bld)
    attrib(gl, this.progs.bld, 'a_pos', buffer(gl, b.pos), 3)
    attrib(gl, this.progs.bld, 'a_nrm', buffer(gl, b.nrm), 3)
    attrib(gl, this.progs.bld, 'a_shade', buffer(gl, b.shade), 1)
    this.counts.bld = b.pos.length / 3
    const trees = treeInstances(m)
    this.vaos.tree = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.tree)
    attrib(gl, this.progs.tree, 'a_pos', buffer(gl, coneMesh()), 3)
    attrib(gl, this.progs.tree, 'a_inst', buffer(gl, trees), 4, 0, 0, 1)
    this.counts.tree = trees.length / 4
    this.counts.cone = coneMesh().length / 3
    this.vaos.mark = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.mark)
    attrib(gl, this.progs.mark, 'a_pos', this.markBuf, 3, 40, 0)
    attrib(gl, this.progs.mark, 'a_col', this.markBuf, 4, 40, 12)
    attrib(gl, this.progs.mark, 'a_sz', this.markBuf, 3, 40, 28)
    this.vaos.line = gl.createVertexArray()!
    gl.bindVertexArray(this.vaos.line)
    attrib(gl, this.progs.line, 'a_pos', this.lineBuf, 3, 28, 0)
    attrib(gl, this.progs.line, 'a_col', this.lineBuf, 4, 28, 12)
    gl.bindVertexArray(null)
  }

  /** Camera matrices; also kept for projecting labels */
  private camera(c: Camera, w: number, h: number): { mvp: Mat4; eye: number[] } {
    const m = this.map!
    const ty = m.heightAt(c.tx, c.tz)
    const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch)
    const eye = [c.tx + Math.sin(c.yaw) * cp * c.dist, ty + sp * c.dist, c.tz + Math.cos(c.yaw) * cp * c.dist]
    // Near-top-down: "up" on screen is the way the camera faces, so z = 0 stays at the top like the game's minimap
    const up = c.pitch > 1.35 ? [-Math.sin(c.yaw), 0, -Math.cos(c.yaw)] : [0, 1, 0]
    const view = lookAt(eye, [c.tx, ty, c.tz], up)
    const aspect = w / Math.max(1, h)
    const half = c.dist * Math.tan(0.75 / 2)
    const proj = c.ortho ? ortho(half * aspect, half, 1, c.dist * 4 + 20000) : perspective(0.75, aspect, Math.max(5, c.dist * 0.02), c.dist * 4 + 20000)
    return { mvp: mul(proj, view), eye }
  }

  /** Map point under a screen pixel (on the ground plane at the look-at height) */
  pick(px: number, py: number, w: number, h: number, c: Camera): [number, number] | null {
    if (!this.map) return null
    const { mvp } = this.camera(c, w, h)
    const inv = invert(mvp)
    const nx = (px / w) * 2 - 1, ny = 1 - (py / h) * 2
    const un = (z: number): number[] => {
      const x = inv[0] * nx + inv[4] * ny + inv[8] * z + inv[12]
      const y = inv[1] * nx + inv[5] * ny + inv[9] * z + inv[13]
      const zz = inv[2] * nx + inv[6] * ny + inv[10] * z + inv[14]
      const ww = inv[3] * nx + inv[7] * ny + inv[11] * z + inv[15]
      return [x / ww, y / ww, zz / ww]
    }
    const a = un(-1), b = un(1)
    const gy = this.map.heightAt(c.tx, c.tz)
    const t = (gy - a[1]) / (b[1] - a[1])
    if (!isFinite(t) || t < 0) return null
    return [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t]
  }

  draw(c: Camera, zones: ZoneDraw[], marks: Mark[], lines: Line[], models: ModelDraw[] = [], trails: Trail[] = [], minModelPx = 22, decals: Decal[] = []): void {
    const gl = this.gl
    const m = this.map
    if (!m || this.lost) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr)), h = Math.max(1, Math.round(this.canvas.clientHeight * dpr))
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0.06, 0.08, 0.11, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const { mvp, eye } = this.camera(c, w, h)
    this.mvp = mvp
    this.worldPerPx = (2 * c.dist * Math.tan(0.75 / 2)) / (h / dpr)
    const sun = [0.45, 0.8, 0.38]
    const sl = Math.hypot(sun[0], sun[1], sun[2])
    const sunN = sun.map((v) => v / sl)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.frontFace(gl.CCW)
    // Terrain + zones
    const tp = this.progs.terrain
    gl.useProgram(tp)
    gl.uniformMatrix4fv(gl.getUniformLocation(tp, 'u_mvp'), false, mvp)
    gl.uniform2f(gl.getUniformLocation(tp, 'u_size'), m.meta.size[0], m.meta.size[1])
    gl.uniform3fv(gl.getUniformLocation(tp, 'u_sun'), sunN)
    // Zone outline width: about 2.5 screen pixels at the look-at distance
    gl.uniform1f(gl.getUniformLocation(tp, 'u_px'), Math.max(1.5, (c.dist * 0.0012 * 900) / Math.max(300, h / dpr)))
    const n = Math.min(16, zones.length)
    const zr = new Float32Array(64), zrot = new Float32Array(48), zc = new Float32Array(48)
    for (let i = 0; i < n; i++) {
      const z = zones[i]
      zr.set([z.x, z.z, z.hx, z.hz], i * 4)
      zrot.set([Math.cos(z.yaw), Math.sin(z.yaw), z.round ? 1 : 0], i * 3)
      zc.set([z.r, z.g, z.b], i * 3)
    }
    gl.uniform1i(gl.getUniformLocation(tp, 'u_nz'), n)
    gl.uniform4fv(gl.getUniformLocation(tp, 'u_zr'), zr)
    gl.uniform3fv(gl.getUniformLocation(tp, 'u_zrot'), zrot)
    gl.uniform3fv(gl.getUniformLocation(tp, 'u_zc'), zc)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.uniform1i(gl.getUniformLocation(tp, 'u_tex'), 0)
    gl.bindVertexArray(this.vaos.terrain)
    gl.drawElements(gl.TRIANGLES, this.counts.terrain, gl.UNSIGNED_INT, 0)
    gl.disable(gl.CULL_FACE)
    // Scorch marks on the ground, under buildings, trees and units
    this.decals(mvp, decals.filter((d) => d.type === 2), false)
    // Buildings (both faces: the boxes are built without caring about winding)
    if (this.showBuildings && this.counts.bld) {
      const bp = this.progs.bld
      gl.useProgram(bp)
      gl.uniformMatrix4fv(gl.getUniformLocation(bp, 'u_mvp'), false, mvp)
      gl.uniform3fv(gl.getUniformLocation(bp, 'u_sun'), sunN)
      gl.bindVertexArray(this.vaos.bld)
      gl.drawArrays(gl.TRIANGLES, 0, this.counts.bld)
    }
    // Trees: taller from far away so tree lines stay readable when zoomed out
    if (this.showTrees && this.counts.tree) {
      const tr = this.progs.tree
      gl.useProgram(tr)
      gl.uniformMatrix4fv(gl.getUniformLocation(tr, 'u_mvp'), false, mvp)
      gl.uniform1f(gl.getUniformLocation(tr, 'u_scale'), Math.min(2.2, Math.max(1, c.dist / 2500)))
      gl.bindVertexArray(this.vaos.tree)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.counts.cone, this.counts.tree)
    }
    // Unit and projectile models (depth tested, so buildings hide them; they're scaled up when zoomed out)
    if (models.length) {
      const mp = this.progs.model
      gl.useProgram(mp)
      gl.uniformMatrix4fv(gl.getUniformLocation(mp, 'u_mvp'), false, mvp)
      gl.uniform3fv(gl.getUniformLocation(mp, 'u_sun'), sunN)
      gl.uniform3fv(gl.getUniformLocation(mp, 'u_eye'), eye)
      // Blending on for the soft ground shadows under vehicles and soldiers
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      const byKind = new Map<ModelKind, ModelDraw[]>()
      for (const m of models) {
        // Infantry: every squad member only when zoomed in close enough to see them at real size; one figure further out
        if (m.kind.startsWith('inf') && m.kind !== 'inf1') {
          const v = this.modelVao.get(m.kind) ?? this.addModel(m.kind, renderMesh(m.kind))
          if (minModelPx * this.worldPerPx > v.len * (m.scale ?? 1)) m.kind = 'inf1'
        }
        const l = byKind.get(m.kind)
        if (l) l.push(m)
        else byKind.set(m.kind, [m])
      }
      const batches: [{ vao: WebGLVertexArrayObject; n: number }, number][] = []
      for (const [kind, list] of byKind) {
        // Squad models (one per squad size) are made the first time they're needed
        const v = this.modelVao.get(kind) ?? this.addModel(kind, renderMesh(kind))
        gl.useProgram(mp)
        const grow = Math.max(1, (minModelPx * this.worldPerPx) / v.len)
        const d = new Float32Array(list.length * 11)
        let k = 0
        for (const m of list) {
          d.set([m.x, m.y, m.z, m.yaw, m.pitch, grow * (m.scale ?? 1), 0, 0, m.r, m.g, m.b], k)
          k += 11
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, v.ib)
        gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW)
        batches.push([v, list.length])
      }
      // Hidden by trees or buildings: a see-through copy first (only where the scene is in front),
      // then the solid models over it, so units in tree lines and towns stay visible
      gl.depthFunc(gl.GREATER)
      gl.depthMask(false)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_ol'), 0)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_alpha'), 0.4)
      for (const [v, n] of batches) {
        gl.bindVertexArray(v.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, v.n, n)
      }
      gl.depthFunc(gl.LESS)
      gl.depthMask(true)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_alpha'), 1)
      gl.enable(gl.CULL_FACE)
      // Dark outline: the back of a slightly bigger copy, about 1.3 px wide
      gl.cullFace(gl.FRONT)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_ol'), 1.3 * this.worldPerPx)
      for (const [v, n] of batches) {
        gl.bindVertexArray(v.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, v.n, n)
      }
      gl.cullFace(gl.BACK)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_ol'), 0)
      for (const [v, n] of batches) {
        gl.bindVertexArray(v.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, v.n, n)
      }
      gl.disable(gl.CULL_FACE)
      gl.depthFunc(gl.LESS)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    // Wide trails (missiles, shells, tracers): additive glow
    if (trails.length) {
      const verts: number[] = []
      for (const tr of trails) {
        const n = tr.pts.length / 3
        for (let i = 0; i < n - 1; i++) {
          const a0 = tr.a * (1 - i / (n - 1)), a1 = tr.a * (1 - (i + 1) / (n - 1))
          const p0 = [tr.pts[i * 3], tr.pts[i * 3 + 1], tr.pts[i * 3 + 2]], p1 = [tr.pts[i * 3 + 3], tr.pts[i * 3 + 4], tr.pts[i * 3 + 5]]
          const v = (side: number, end: number, a: number): void => { verts.push(...p0, ...p1, side, end, tr.r, tr.g, tr.b, a, tr.width) }
          v(-1, 0, a0); v(1, 0, a0); v(1, 1, a1)
          v(-1, 0, a0); v(1, 1, a1); v(-1, 1, a1)
        }
      }
      if (verts.length) {
        const tp = this.progs.trail
        gl.useProgram(tp)
        gl.uniformMatrix4fv(gl.getUniformLocation(tp, 'u_mvp'), false, mvp)
        gl.uniform2f(gl.getUniformLocation(tp, 'u_view'), w / 2, h / 2)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
        gl.depthMask(false)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.trailBuf)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW)
        gl.bindVertexArray(this.vaos.trail)
        gl.drawArrays(gl.TRIANGLES, 0, verts.length / 13)
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
    }
    // Lines (tracers, trails) and marks (units, impacts) on top of everything, so units in tree lines stay visible
    gl.disable(gl.DEPTH_TEST)
    // Aim rings, blasts and kill pulses glow over everything (so they show in towns and tree lines too)
    this.decals(mvp, decals.filter((d) => d.type !== 2), true)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    if (lines.length) {
      const d = new Float32Array(lines.length * 14)
      let k = 0
      for (const l of lines) {
        d.set([l.x0, l.y0, l.z0, l.r, l.g, l.b, l.a, l.x1, l.y1, l.z1, l.r, l.g, l.b, l.a], k)
        k += 14
      }
      const lp = this.progs.line
      gl.useProgram(lp)
      gl.uniformMatrix4fv(gl.getUniformLocation(lp, 'u_mvp'), false, mvp)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf)
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW)
      gl.bindVertexArray(this.vaos.line)
      gl.drawArrays(gl.LINES, 0, lines.length * 2)
    }
    if (marks.length) {
      const d = new Float32Array(marks.length * 10)
      let k = 0
      for (const p of marks) {
        d.set([p.x, p.y, p.z, p.r, p.g, p.b, p.a, p.size, p.shape, p.icon ?? 0], k)
        k += 10
      }
      const mp = this.progs.mark
      gl.useProgram(mp)
      gl.uniformMatrix4fv(gl.getUniformLocation(mp, 'u_mvp'), false, mvp)
      gl.uniform1f(gl.getUniformLocation(mp, 'u_dpr'), dpr)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.iconTex)
      gl.uniform1i(gl.getUniformLocation(mp, 'u_icons'), 1)
      gl.uniform2f(gl.getUniformLocation(mp, 'u_grid'), this.iconGrid[0], this.iconGrid[1])
      gl.bindBuffer(gl.ARRAY_BUFFER, this.markBuf)
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW)
      gl.bindVertexArray(this.vaos.mark)
      gl.drawArrays(gl.POINTS, 0, marks.length)
    }
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  private decals(mvp: Mat4, list: Decal[], glow: boolean): void {
    if (!list.length) return
    const gl = this.gl
    const d = new Float32Array(list.length * 9)
    let k = 0
    for (const m of list) {
      d.set([m.x, m.y, m.z, Math.max(m.radius, m.minPx * this.worldPerPx), m.type, m.p, m.r, m.g, m.b], k)
      k += 9
    }
    const dp = this.progs.decal
    gl.useProgram(dp)
    gl.uniformMatrix4fv(gl.getUniformLocation(dp, 'u_mvp'), false, mvp)
    const depth = gl.isEnabled(gl.DEPTH_TEST)
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    if (glow) gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.decalBuf)
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW)
    gl.bindVertexArray(this.vaos.decal)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, list.length)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    if (!glow) gl.disable(gl.BLEND)
    if (depth) gl.enable(gl.DEPTH_TEST)
  }

  setIcons(canvas: HTMLCanvasElement, cols: number): void {
    this.iconTex = texture(this.gl, canvas, true)
    this.iconGrid = [cols, Math.max(1, Math.round(canvas.height / (canvas.width / cols)))]
  }

  /** Screen position of a map point (CSS pixels), for labels */
  toScreen(x: number, y: number, z: number): [number, number] | null {
    return project(this.mvp, x, y, z, this.canvas.clientWidth, this.canvas.clientHeight)
  }

  dispose(): void {
    const ext = this.gl.getExtension('WEBGL_lose_context')
    ext?.loseContext()
  }
}
