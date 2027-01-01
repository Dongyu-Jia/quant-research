/**
 * Real acoustic grand-piano soundtrack player for 「退休护照」:
 * - Plays Public Domain Erik Satie — Gymnopédie No. 1 (Musopen studio grand piano recording)
 * - Smooth fade-in / fade-out, loopable, auto-pauses when tab is hidden
 * - 100% copyright-safe (Public Domain) for viral public sharing
 */

const TRACK_URL = './audio/gymnopedie1.mp3'
const TARGET_VOLUME = 0.45

class AmbientSoundtrackEngine {
  private audio: HTMLAudioElement | null = null
  private fadeTimer: number | null = null
  private isPlaying = false
  private userMuted = false
  private visibilityBound = false

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined') return null
    if (!this.audio) {
      const el = new Audio(TRACK_URL)
      el.loop = true
      el.preload = 'auto'
      el.volume = 0
      this.audio = el

      if (!this.visibilityBound && typeof document !== 'undefined') {
        this.visibilityBound = true
        document.addEventListener('visibilitychange', () => {
          if (!this.audio) return
          if (document.hidden && this.isPlaying) {
            this.audio.pause()
          } else if (!document.hidden && this.isPlaying && !this.userMuted) {
            void this.audio.play().catch(() => {})
          }
        })
      }
    }
    return this.audio
  }

  private clearFade() {
    if (this.fadeTimer !== null) {
      window.clearInterval(this.fadeTimer)
      this.fadeTimer = null
    }
  }

  private fadeTo(targetVol: number, durationMs: number, onComplete?: () => void) {
    const el = this.audio
    if (!el) return
    this.clearFade()
    const steps = 20
    const stepMs = Math.max(15, Math.round(durationMs / steps))
    const startVol = el.volume
    const delta = (targetVol - startVol) / steps
    let i = 0
    this.fadeTimer = window.setInterval(() => {
      i += 1
      const next = Math.max(0, Math.min(1, startVol + delta * i))
      el.volume = next
      if (i >= steps) {
        this.clearFade()
        el.volume = Math.max(0, Math.min(1, targetVol))
        onComplete?.()
      }
    }, stepMs)
  }

  public start(forceUserUnmute = false): boolean {
    if (forceUserUnmute) {
      this.userMuted = false
    } else if (this.userMuted) {
      return false
    }

    const el = this.ensureAudio()
    if (!el) return false

    this.isPlaying = true
    el.volume = Math.min(el.volume, 0.05)
    void el
      .play()
      .then(() => {
        this.fadeTo(TARGET_VOLUME, 1200)
      })
      .catch(() => {
        this.isPlaying = false
      })
    return true
  }

  public stop(byUser = true) {
    if (byUser) this.userMuted = true
    this.isPlaying = false
    const el = this.audio
    if (!el) return
    this.fadeTo(0, 320, () => {
      if (!this.isPlaying) el.pause()
    })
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
