// Replay map sound: battle sounds made in the app (Web Audio; no sound files), quiet on purpose.
// Only while the replay plays, only for what is on screen, nearer = louder; a few sounds at a time at most.
import type { SoundEvent } from './frame'

/** Overall loudness (0..1 of full scale): kept low so the replay never blasts */
const MASTER = 0.5
/** At most this many new sounds start in a quarter second */
const BURST = 5

export class ReplaySound {
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private noise: AudioBuffer | null = null
  private recent: number[] = []
  private hum: { heli: GainNode; jet: GainNode } | null = null
  private muted = false

  setMuted(m: boolean): void {
    this.muted = m
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(m ? 0 : MASTER, this.ctx.currentTime, 0.05)
    if (m) this.ambient(0, 0)
  }

  private start(): boolean {
    if (this.muted) return false
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext()
      } catch {
        return false
      }
      this.out = this.ctx.createGain()
      this.out.gain.value = MASTER
      // A soft limiter so many sounds together never clip
      const comp = this.ctx.createDynamicsCompressor()
      comp.threshold.value = -18
      comp.ratio.value = 6
      this.out.connect(comp).connect(this.ctx.destination)
      const len = this.ctx.sampleRate * 2
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const d = this.noise.getChannelData(0)
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return true
  }

  /** A burst of filtered noise: the base of every bang, crack and whoosh */
  private burst(o: { gain: number; dur: number; freq: number; q?: number; type?: BiquadFilterType; attack?: number; sweep?: number; delay?: number }): void {
    const ctx = this.ctx!, t0 = ctx.currentTime + (o.delay ?? 0)
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    src.playbackRate.value = 0.8 + Math.random() * 0.4
    const f = ctx.createBiquadFilter()
    f.type = o.type ?? 'lowpass'
    f.frequency.setValueAtTime(o.freq, t0)
    if (o.sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.freq * o.sweep), t0 + o.dur)
    f.Q.value = o.q ?? 0.7
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t0 + (o.attack ?? 0.004))
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur)
    src.connect(f).connect(g).connect(this.out!)
    src.start(t0, Math.random() * 1.5)
    src.stop(t0 + o.dur + 0.05)
  }

  /** A low thump under explosions and big guns */
  private thump(gain: number, freq: number, dur: number): void {
    const ctx = this.ctx!, t0 = ctx.currentTime
    const osc = ctx.createOscillator()
    // Triangle: its overtones keep the thump audible on laptop speakers too
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(freq, t0)
    osc.frequency.exponentialRampToValueAtTime(freq * 0.45, t0 + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g).connect(this.out!)
    osc.start(t0)
    osc.stop(t0 + dur + 0.05)
  }

  /**
   * Play this moment's events. loud(e) is 0..1: how near and visible the event is (0 = off screen).
   * At high speed only the big ones play.
   */
  play(events: SoundEvent[], loud: (e: SoundEvent) => number, speed: number): void {
    if (!events.length || !this.start()) return
    const now = performance.now()
    this.recent = this.recent.filter((x) => now - x < 250)
    // Biggest first, so a busy moment keeps its explosions
    const order = events
      .filter((e) => speed < 8 || e.kind === 'boom' || e.kind === 'kill')
      .map((e) => ({ e, v: loud(e) * WEIGHT[e.kind] * (0.6 + 0.4 * Math.min(1, e.size)) }))
      .filter((x) => x.v > 0.04)
      .sort((a, b) => b.v - a.v)
    for (const { e, v } of order) {
      // Explosions and kills always get through; the small stuff waits its turn
      const big = e.kind === 'boom' || e.kind === 'kill'
      if (this.recent.length >= (big ? BURST * 2 : BURST)) continue
      this.recent.push(now)
      const g = Math.min(1, v)
      switch (e.kind) {
        case 'small':
          this.burst({ gain: 0.35 * g, dur: 0.07, freq: 3200, type: 'bandpass', q: 0.8 })
          break
        case 'gun':
          this.burst({ gain: 0.6 * g, dur: 0.35, freq: 1400, sweep: 0.25 })
          this.thump(0.45 * g, 120, 0.3)
          break
        case 'arty':
          this.burst({ gain: 0.45 * g, dur: 0.6, freq: 700, sweep: 0.3 })
          this.thump(0.5 * g, 95, 0.5)
          break
        case 'launch':
          this.burst({ gain: 0.4 * g, dur: 0.9, freq: 900, type: 'bandpass', q: 1.2, attack: 0.08, sweep: 2.2 })
          break
        case 'boom':
          // A sharp crack, then the rumble rolling off
          this.burst({ gain: 0.6 * g, dur: 0.18, freq: 3500, sweep: 0.4 })
          this.burst({ gain: 0.9 * g, dur: 0.8 + 0.6 * Math.min(1, e.size), freq: 1800, sweep: 0.12 })
          this.thump(0.6 * g, 110, 0.6)
          break
        case 'hit':
          this.burst({ gain: 0.45 * g, dur: 0.12, freq: 2400, type: 'bandpass', q: 3 })
          this.burst({ gain: 0.3 * g, dur: 0.3, freq: 600, sweep: 0.4, delay: 0.02 })
          break
        case 'kill':
          this.burst({ gain: 0.7 * g, dur: 0.22, freq: 3500, sweep: 0.4 })
          this.burst({ gain: 1 * g, dur: 1.5, freq: 1500, sweep: 0.1 })
          this.thump(0.7 * g, 90, 1)
          break
        case 'smoke':
          this.burst({ gain: 0.3 * g, dur: 0.5, freq: 1800, type: 'highpass', attack: 0.03 })
          break
      }
    }
  }

  /** Rotor thump and jet roar, as loud as the nearest helicopter / jet on screen (0..1); 0 stops them */
  ambient(heli: number, jet: number): void {
    if ((heli > 0 || jet > 0) && !this.start()) return
    if (!this.ctx) return
    if (!this.hum && (heli > 0 || jet > 0)) {
      const ctx = this.ctx
      // Helicopter: low noise beating at about 5 per second
      const hs = ctx.createBufferSource()
      hs.buffer = this.noise
      hs.loop = true
      const hf = ctx.createBiquadFilter()
      hf.type = 'lowpass'
      hf.frequency.value = 220
      const beat = ctx.createGain()
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 5.2
      const depth = ctx.createGain()
      depth.gain.value = 0.5
      beat.gain.value = 0.5
      lfo.connect(depth).connect(beat.gain)
      const heliG = ctx.createGain()
      heliG.gain.value = 0
      hs.connect(hf).connect(beat).connect(heliG).connect(this.out!)
      // Jet: a steady high roar
      const js = ctx.createBufferSource()
      js.buffer = this.noise
      js.loop = true
      const jf = ctx.createBiquadFilter()
      jf.type = 'bandpass'
      jf.frequency.value = 1100
      jf.Q.value = 0.4
      const jetG = ctx.createGain()
      jetG.gain.value = 0
      js.connect(jf).connect(jetG).connect(this.out!)
      hs.start()
      js.start()
      lfo.start()
      this.hum = { heli: heliG, jet: jetG }
    }
    if (this.hum) {
      const t = this.ctx.currentTime
      this.hum.heli.gain.setTargetAtTime(0.35 * heli, t, 0.3)
      this.hum.jet.gain.setTargetAtTime(0.25 * jet, t, 0.4)
    }
  }

  dispose(): void {
    void this.ctx?.close()
    this.ctx = null
    this.hum = null
  }
}

/** How loud each kind is next to the others */
const WEIGHT: Record<SoundEvent['kind'], number> = { small: 0.5, gun: 0.8, arty: 0.7, launch: 0.7, boom: 1, hit: 0.7, kill: 1, smoke: 0.5 }
