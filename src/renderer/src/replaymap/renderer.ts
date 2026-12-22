// The replay map renderer (WebGL2, no libraries): terrain with our map colours, buildings, trees, zones,
// units, tracers, shells and impact rings. Draws one frame for a given replay time and camera.
import { attrib, buffer, program, texture } from './gl'
import { invert, lookAt, mul, perspective, project, type Mat4 } from './math'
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
    float edge = inside * (1.0 - smoothstep(0.0, u_px * 2.5, m));
    c = mix(c, u_zc[i], inside * 0.22);
    c = mix(c, u_zc[i] * 1.15, edge * 0.95);
  }
  o = vec4(c, 1.0);
}`
const BLD_VS = `
in vec3 a_pos; in vec3 a_nrm; in float a_shade;
uniform mat4 u_mvp; out vec3 v_n; out float v_s; out float v_h;
void main(){ v_n = a_nrm; v_s = a_shade; v_h = a_pos.y; gl_Position = u_mvp * vec4(a_pos, 1.0); }`
const BLD_FS = `
in vec3 v_n; in float v_s; in float v_h; uniform vec3 u_sun; out vec4 o;
void main(){ float l = 0.55 + 0.5 * max(dot(v_n, u_sun), 0.0); o = vec4(vec3(0.58, 0.6, 0.64) * v_s * l, 1.0); }`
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
void main(){ vec3 c = mix(vec3(0.13, 0.27, 0.15), vec3(0.2, 0.36, 0.17), v_k); o = vec4(c * v_l, 1.0); }`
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
const LINE_VS = `
in vec3 a_pos; in vec4 a_col; uniform mat4 u_mvp; out vec4 v_col;
void main(){ v_col = a_col; gl_Position = u_mvp * vec4(a_pos, 1.0); }`
const LINE_FS = `in vec4 v_col; out vec4 o; void main(){ o = v_col; }`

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
    this.markBuf = gl.createBuffer()!
    this.lineBuf = gl.createBuffer()!
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true })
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
    const proj = perspective(0.75, w / Math.max(1, h), Math.max(5, c.dist * 0.02), c.dist * 4 + 20000)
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

  draw(c: Camera, zones: ZoneDraw[], marks: Mark[], lines: Line[]): void {
    const gl = this.gl
    const m = this.map
    if (!m || this.lost) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr)), h = Math.max(1, Math.round(this.canvas.clientHeight * dpr))
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0.07, 0.08, 0.1, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const { mvp } = this.camera(c, w, h)
    this.mvp = mvp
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
    // Buildings (both faces: the boxes are built without caring about winding)
    gl.disable(gl.CULL_FACE)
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
    // Lines (tracers, trails) and marks (units, impacts) on top of everything, so units in tree lines stay visible
    gl.disable(gl.DEPTH_TEST)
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
