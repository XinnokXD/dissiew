import type { AudioLevelInfo } from '../../types'

interface TrackedSource {
  stream: MediaStream
  source: MediaStreamAudioSourceNode
  analyser: AnalyserNode
  data: Uint8Array<ArrayBuffer>
  smoothedLevel: number
  speaking: boolean
  lastSpokeAt: number
}

const SPEAKING_THRESHOLD = 0.045
const SPEAKING_HOLD_MS = 240
const POLL_INTERVAL_MS = 75

export class VoiceActivityDetector {
  private ctx: AudioContext | null = null
  private tracked = new Map<string, TrackedSource>()
  private rafId: number | null = null
  private lastPoll = 0
  private onUpdate: (levels: Record<string, AudioLevelInfo>) => void

  constructor(onUpdate: (levels: Record<string, AudioLevelInfo>) => void) {
    this.onUpdate = onUpdate
  }

  private getOrCreateContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      this.ctx = new Ctor()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined)
    }
    return this.ctx
  }

  async ensureResumed(): Promise<void> {
    const ctx = this.getOrCreateContext()
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined)
    }
  }

  trackStream(peerId: string, stream: MediaStream | null): void {
    this.untrackStream(peerId)
    if (!stream || stream.getAudioTracks().length === 0) return

    const ctx = this.getOrCreateContext()
    if (!ctx) return

    try {
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.55
      // Connect ONLY source -> analyser (never to ctx.destination to avoid echo/Chrome glitches)
      source.connect(analyser)

      const buffer = new ArrayBuffer(analyser.fftSize)
      const data = new Uint8Array(buffer)

      this.tracked.set(peerId, {
        stream,
        source,
        analyser,
        data,
        smoothedLevel: 0,
        speaking: false,
        lastSpokeAt: 0,
      })

      this.startLoop()
    } catch {
      // Ignore streams that cannot be attached to Web Audio on restricted browsers
    }
  }

  untrackStream(peerId: string): void {
    const entry = this.tracked.get(peerId)
    if (!entry) return
    try {
      entry.source.disconnect()
      entry.analyser.disconnect()
    } catch {
      // ignore disconnect errors
    }
    this.tracked.delete(peerId)
    if (this.tracked.size === 0) {
      this.stopLoop()
      this.onUpdate({})
    }
  }

  private startLoop(): void {
    if (this.rafId !== null) return
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick)
      if (now - this.lastPoll < POLL_INTERVAL_MS) return
      this.lastPoll = now

      const snapshot: Record<string, AudioLevelInfo> = {}
      const ts = performance.now()

      for (const [peerId, entry] of this.tracked.entries()) {
        const audioTracks = entry.stream.getAudioTracks()
        const hasLiveEnabledTrack = audioTracks.some(
          (t) => t.readyState === 'live' && t.enabled,
        )

        if (!hasLiveEnabledTrack) {
          entry.smoothedLevel = 0
          entry.speaking = false
          snapshot[peerId] = { level: 0, speaking: false }
          continue
        }

        entry.analyser.getByteTimeDomainData(entry.data)
        let sumSq = 0
        for (let i = 0; i < entry.data.length; i++) {
          const centered = (entry.data[i] - 128) / 128
          sumSq += centered * centered
        }
        const rms = Math.sqrt(sumSq / entry.data.length)
        const normalized = Math.min(1, rms * 3.2)
        entry.smoothedLevel = entry.smoothedLevel * 0.45 + normalized * 0.55

        if (entry.smoothedLevel >= SPEAKING_THRESHOLD) {
          entry.speaking = true
          entry.lastSpokeAt = ts
        } else if (ts - entry.lastSpokeAt > SPEAKING_HOLD_MS) {
          entry.speaking = false
        }

        snapshot[peerId] = {
          level: Number(entry.smoothedLevel.toFixed(3)),
          speaking: entry.speaking,
        }
      }

      this.onUpdate(snapshot)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  destroy(): void {
    this.stopLoop()
    for (const peerId of Array.from(this.tracked.keys())) {
      this.untrackStream(peerId)
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined)
      this.ctx = null
    }
  }
}
