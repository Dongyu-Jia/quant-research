/**
 * Lush, zero-copyright, Studio Ghibli / Makoto Shinkai inspired ambient felt-piano & warm pad engine.
 * - Pure Web Audio API with generated stereo hall reverb (0 KB downloads, instant mobile playback)
 * - Dreamy Maj9 / Add9 nostalgic chord progression at ~66 BPM with soft pentatonic sparkles
 * - Smooth fade-in/fade-out (zero clicks) + automatic tab-visibility pause
 */

interface ChordVoicing {
  bass: number
  pad: number[]
  melodyPool: number[]
}

// Warm nostalgic C-major / A-minor Ghibli-style progression (Fmaj9 -> G6 -> Em7 -> Am9 -> Dm9 -> G13 -> Cmaj9 -> Cmaj7/E)
const PROGRESSION: ChordVoicing[] = [
  { bass: 87.31, pad: [174.61, 220.0, 261.63, 329.63, 392.0], melodyPool: [523.25, 587.33, 659.25, 783.99, 880.0] }, // Fmaj9
  { bass: 98.0, pad: [196.0, 246.94, 293.66, 329.63, 392.0], melodyPool: [587.33, 659.25, 783.99, 880.0, 987.77] },  // G6
  { bass: 82.41, pad: [164.81, 196.0, 246.94, 293.66, 392.0], melodyPool: [493.88, 587.33, 659.25, 783.99, 987.77] }, // Em7
  { bass: 110.0, pad: [220.0, 261.63, 329.63, 392.0, 493.88], melodyPool: [523.25, 659.25, 783.99, 880.0, 1046.5] }, // Am9
  { bass: 73.42, pad: [146.83, 220.0, 261.63, 329.63, 349.23], melodyPool: [523.25, 587.33, 659.25, 880.0] },        // Dm9
  { bass: 98.0, pad: [196.0, 246.94, 293.66, 329.63, 440.0], melodyPool: [587.33, 659.25, 783.99, 880.0] },          // G13
  { bass: 130.81, pad: [196.0, 246.94, 293.66, 329.63, 392.0], melodyPool: [523.25, 587.33, 659.25, 783.99, 1046.5] }, // Cmaj9
  { bass: 130.81, pad: [164.81, 196.0, 246.94, 329.63, 392.0], melodyPool: [659.25, 783.99, 880.0, 987.77] },        // Cmaj7
]

// Gentle pentatonic contour indices for delicate felt-piano melody drops
const MELODY_PATTERNS = [
  [0, -1, 2, 1, 3, -1, 2, -1],
  [2, -1, 4, 3, 2, -1, 1, -1],
  [1, 2, -1, 3, -1, 2, 0, -1],
  [3, -1, 2, -1, 4, 2, 1, -1],
]

class AmbientSoundtrackEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private dryBus: GainNode | null = null
  private wetBus: GainNode | null = null
  private timerId: number | null = null
  private isPlaying = false
  private userMuted = false
  private stepIdx = 0
  private barIdx = 0
  private visibilityBound = false

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return null
      const ctx = new AudioCtx()
      this.ctx = ctx

      const master = ctx.createGain()
      master.gain.setValueAtTime(0.0001, ctx.currentTime)
      master.connect(ctx.destination)
      this.masterGain = master

      const dry = ctx.createGain()
      dry.gain.value = 0.62
      dry.connect(master)
      this.dryBus = dry

      // Synthetic stereo warm hall reverb impulse response (~3.2s dreamy decay)
      const convolver = ctx.createConvolver()
      convolver.buffer = this.createHallImpulse(ctx, 3.2, 2.6)
      const wetFilter = ctx.createBiquadFilter()
      wetFilter.type = 'lowpass'
      wetFilter.frequency.value = 2600
      const wet = ctx.createGain()
      wet.gain.value = 0.55
      wet.connect(convolver)
      convolver.connect(wetFilter)
      wetFilter.connect(master)
      this.wetBus = wet

      if (!this.visibilityBound && typeof document !== 'undefined') {
        this.visibilityBound = true
        document.addEventListener('visibilitychange', () => {
          if (!this.ctx || !this.masterGain) return
          const now = this.ctx.currentTime
          if (document.hidden && this.isPlaying) {
            this.masterGain.gain.cancelScheduledValues(now)
            this.masterGain.gain.setTargetAtTime(0.0001, now, 0.15)
          } else if (!document.hidden && this.isPlaying && !this.userMuted) {
            if (this.ctx.state === 'suspended') {
              void this.ctx.resume()
            }
            this.masterGain.gain.cancelScheduledValues(now)
            this.masterGain.gain.setTargetAtTime(0.26, now, 0.35)
          }
        })
      }
    }
    return this.ctx
  }

  private createHallImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate
    const length = Math.floor(rate * durationSec)
    const buffer = ctx.createBuffer(2, length, rate)
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch)
      let lp = 0
      for (let i = 0; i < length; i++) {
        const t = i / length
        const env = Math.pow(1 - t, decay)
        // Softly pre-delayed & low-pass smoothed diffuse noise
        const white = Math.random() * 2 - 1
        lp = lp * 0.72 + white * 0.28
        data[i] = lp * env * (i < rate * 0.025 ? i / (rate * 0.025) : 1)
      }
    }
    return buffer
  }

  private playFeltPianoNote(freq: number, startTime: number, duration: number, velocity = 0.22) {
    if (!this.ctx || !this.dryBus || !this.wetBus) return
    const ctx = this.ctx

    const osc1 = ctx.createOscillator()
    const osc2 = ctx.createOscillator()
    osc1.type = 'triangle'
    osc2.type = 'sine'
    osc1.frequency.setValueAtTime(freq, startTime)
    osc2.frequency.setValueAtTime(freq * 2, startTime)
    // Gentle natural felt detune
    osc1.detune.setValueAtTime((Math.random() - 0.5) * 4, startTime)

    const overtoneGain = ctx.createGain()
    overtoneGain.gain.setValueAtTime(0.18, startTime)
    overtoneGain.gain.exponentialRampToValueAtTime(0.015, startTime + Math.min(duration, 1.4))

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(Math.min(freq * 4.2, 2400), startTime)
    filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.4, 380), startTime + duration)

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, startTime)
    env.gain.linearRampToValueAtTime(velocity, startTime + 0.022)
    env.gain.exponentialRampToValueAtTime(velocity * 0.42, startTime + 0.45)
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)

    osc1.connect(filter)
    osc2.connect(overtoneGain)
    overtoneGain.connect(filter)
    filter.connect(env)
    env.connect(this.dryBus)
    env.connect(this.wetBus)

    osc1.start(startTime)
    osc2.start(startTime)
    osc1.stop(startTime + duration + 0.08)
    osc2.stop(startTime + duration + 0.08)
  }

  private playWarmPad(freqs: number[], startTime: number, duration: number, velocity = 0.048) {
    if (!this.ctx || !this.wetBus || !this.dryBus) return
    const ctx = this.ctx
    const padFilter = ctx.createBiquadFilter()
    padFilter.type = 'lowpass'
    padFilter.frequency.setValueAtTime(680, startTime)

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, startTime)
    env.gain.linearRampToValueAtTime(velocity, startTime + 1.25)
    env.gain.setValueAtTime(velocity * 0.9, startTime + duration - 1.4)
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)

    padFilter.connect(env)
    env.connect(this.wetBus)
    env.connect(this.dryBus)

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator()
      osc.type = idx === 0 ? 'sine' : 'triangle'
      osc.frequency.setValueAtTime(f, startTime)
      osc.detune.setValueAtTime((idx % 2 === 0 ? 1 : -1) * 3.5, startTime)
      osc.connect(padFilter)
      osc.start(startTime)
      osc.stop(startTime + duration + 0.1)
    })
  }

  private tick() {
    if (!this.ctx || !this.isPlaying) return
    if (document.hidden) return

    const now = this.ctx.currentTime + 0.06
    const chord = PROGRESSION[this.barIdx % PROGRESSION.length]
    const subStep = this.stepIdx % 8 // 8 eighth-notes per bar (~455ms each -> 66 BPM)
    const eighthSec = 0.455

    // Start of bar: warm lush string/cello pad + gentle rolled left-hand chord
    if (subStep === 0) {
      this.playWarmPad([chord.bass, chord.pad[0], chord.pad[2]], now, eighthSec * 8.6, 0.044)
      this.playFeltPianoNote(chord.bass * 2, now, eighthSec * 6.5, 0.16)
      this.playFeltPianoNote(chord.pad[1], now + 0.055, eighthSec * 5.8, 0.11)
      this.playFeltPianoNote(chord.pad[3], now + 0.11, eighthSec * 5.4, 0.10)
    } else if (subStep === 3) {
      // Soft mid-bar harmonic breath
      this.playFeltPianoNote(chord.pad[2], now, eighthSec * 4.2, 0.095)
    } else if (subStep === 5) {
      this.playFeltPianoNote(chord.pad[4] ?? chord.pad[2], now, eighthSec * 3.4, 0.085)
    }

    // Delicate right-hand pentatonic melody sparkle
    const pattern = MELODY_PATTERNS[this.barIdx % MELODY_PATTERNS.length]
    const noteSlot = pattern[subStep]
    if (noteSlot >= 0) {
      const freq = chord.melodyPool[noteSlot % chord.melodyPool.length]
      const vel = subStep === 0 || subStep === 4 ? 0.17 : 0.125
      this.playFeltPianoNote(freq, now + 0.015, eighthSec * 4.8, vel)
    }

    this.stepIdx += 1
    if (this.stepIdx % 8 === 0) {
      this.barIdx += 1
    }
  }

  public start(forceUserUnmute = false): boolean {
    if (forceUserUnmute) {
      this.userMuted = false
    } else if (this.userMuted) {
      return false
    }

    const ctx = this.ensureContext()
    if (!ctx || !this.masterGain) return false

    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    this.masterGain.gain.cancelScheduledValues(now)
    this.masterGain.gain.setTargetAtTime(0.26, now, 0.45)

    if (!this.isPlaying) {
      this.isPlaying = true
      this.tick()
      this.timerId = window.setInterval(() => this.tick(), 455)
    }
    return true
  }

  public stop(byUser = true) {
    if (byUser) this.userMuted = true
    this.isPlaying = false
    if (this.timerId !== null) {
      window.clearInterval(this.timerId)
      this.timerId = null
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime
      this.masterGain.gain.cancelScheduledValues(now)
      this.masterGain.gain.setTargetAtTime(0.0001, now, 0.18)
    }
  }

  public toggle(): boolean {
    if (this.isPlaying) {
      this.stop(true)
      return false
    }
    return this.start(true)
  }

  public getPlaying(): boolean {
    return this.isPlaying
  }
}

export const ambientMusic = new AmbientSoundtrackEngine()
