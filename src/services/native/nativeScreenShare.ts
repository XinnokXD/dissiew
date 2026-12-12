import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { QUALITY_PRESETS, type StreamQuality } from '../../types'

interface NativeFrameEvent {
  data: string
  width: number
  height: number
}

interface NativeAudioEvent {
  data: string
  sampleRate: number
  channels?: number
}

interface NativeScreenSharePlugin {
  start(options: { maxHeight: number; fps: number; jpegQuality: number }): Promise<{ started: boolean }>
  stop(): Promise<void>
  setQuality(options: { maxHeight: number; fps: number; jpegQuality: number }): Promise<void>
  addListener(
    eventName: 'frame',
    listenerFunc: (event: NativeFrameEvent) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'audio',
    listenerFunc: (event: NativeAudioEvent) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'stopped',
    listenerFunc: () => void,
  ): Promise<PluginListenerHandle>
}

const NativeScreenShare = registerPlugin<NativeScreenSharePlugin>('NativeScreenShare')

export function isNativeScreenShareAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeScreenShare')
}

function qualityToNativeParams(quality: StreamQuality) {
  const preset = QUALITY_PRESETS[quality]
  return {
    maxHeight: preset.targetHeight,
    fps: Math.min(60, preset.maxFramerate),
    jpegQuality: quality === 'saver' ? 72 : quality === 'smooth' ? 82 : quality === 'hd60' ? 80 : 88,
  }
}

/**
 * AudioWorklet processor with a jitter-absorbing stereo ring buffer.
 * Eliminates crackling/clicks caused by variable Capacitor bridge delivery times.
 */
const RING_BUFFER_WORKLET_CODE = `
class DissiewPcmRingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // 0.6s ring buffer at 48kHz (stereo)
    this.capacity = 28800;
    this.leftBuf = new Float32Array(this.capacity);
    this.rightBuf = new Float32Array(this.capacity);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;
    this.primed = false;
    this.primeThreshold = 3840; // ~80ms pre-buffer absorbs bridge jitter
    this.maxLatency = 13440;    // ~280ms max buffer before trimming oldest
    this.lastL = 0;
    this.lastR = 0;

    this.port.onmessage = (e) => {
      const { left, right } = e.data;
      if (!left || !right) return;
      const len = left.length;
      for (let i = 0; i < len; i++) {
        this.leftBuf[this.writeIdx] = left[i];
        this.rightBuf[this.writeIdx] = right[i];
        this.writeIdx = (this.writeIdx + 1) % this.capacity;
        if (this.available < this.capacity) {
          this.available++;
        } else {
          this.readIdx = (this.readIdx + 1) % this.capacity;
        }
      }
      if (this.available > this.maxLatency) {
        const drop = this.available - this.primeThreshold;
        this.readIdx = (this.readIdx + drop) % this.capacity;
        this.available -= drop;
      }
      if (!this.primed && this.available >= this.primeThreshold) {
        this.primed = true;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : null;
    const frames = outL.length;

    if (!this.primed || this.available < frames) {
      // Smoothly decay last sample to zero to avoid audible clicks/pops on underrun
      let l = this.lastL;
      let r = this.lastR;
      for (let i = 0; i < frames; i++) {
        l *= 0.92;
        r *= 0.92;
        outL[i] = l;
        if (outR) outR[i] = r;
      }
      this.lastL = Math.abs(l) < 1e-5 ? 0 : l;
      this.lastR = Math.abs(r) < 1e-5 ? 0 : r;
      if (this.available === 0) {
        this.primed = false;
      }
      return true;
    }

    for (let i = 0; i < frames; i++) {
      const l = this.leftBuf[this.readIdx];
      const r = this.rightBuf[this.readIdx];
      this.readIdx = (this.readIdx + 1) % this.capacity;
      outL[i] = l;
      if (outR) outR[i] = r;
      this.lastL = l;
      this.lastR = r;
    }
    this.available -= frames;
    return true;
  }
}
registerProcessor('dissiew-pcm-ring', DissiewPcmRingProcessor);
`

function decodePcm16Base64ToStereoFloat(
  base64: string,
  channels: number,
): { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> } | null {
  const binary = atob(base64)
  const byteLen = binary.length
  const totalSamples = byteLen >> 1
  if (totalSamples <= 0) return null

  const ch = channels >= 2 ? 2 : 1
  const frameCount = Math.floor(totalSamples / ch)
  if (frameCount <= 0) return null

  const left = new Float32Array(frameCount)
  const right = new Float32Array(frameCount)

  if (ch === 2) {
    for (let i = 0; i < frameCount; i++) {
      const idx = i * 4
      let sL = (binary.charCodeAt(idx + 1) << 8) | binary.charCodeAt(idx)
      if (sL >= 0x8000) sL -= 0x10000
      let sR = (binary.charCodeAt(idx + 3) << 8) | binary.charCodeAt(idx + 2)
      if (sR >= 0x8000) sR -= 0x10000
      left[i] = sL / 32768
      right[i] = sR / 32768
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      const idx = i * 2
      let s = (binary.charCodeAt(idx + 1) << 8) | binary.charCodeAt(idx)
      if (s >= 0x8000) s -= 0x10000
      const v = s / 32768
      left[i] = v
      right[i] = v
    }
  }

  return { left, right }
}

export interface NativeScreenSession {
  stream: MediaStream
  stop: () => Promise<void>
  updateQuality: (quality: StreamQuality) => Promise<void>
}

export async function startNativeScreenShareSession(
  quality: StreamQuality,
  onStoppedBySystem?: () => void,
): Promise<NativeScreenSession> {
  const params = qualityToNativeParams(quality)

  const canvas = document.createElement('canvas')
  canvas.width = 720
  canvas.height = 1280
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (ctx) {
    ctx.fillStyle = '#090A0D'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  // Build 48kHz stereo jitter-buffered Web Audio pipeline -> WebRTC audio track
  let audioCtx: AudioContext | null = null
  let audioDest: MediaStreamAudioDestinationNode | null = null
  let workletNode: AudioWorkletNode | null = null
  let workletBlobUrl: string | null = null
  let fallbackNextPlayTime = 0

  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctor) {
      audioCtx = new Ctor({ sampleRate: 48000, latencyHint: 'interactive' })
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => undefined)
      }
      audioDest = audioCtx.createMediaStreamDestination()

      if (audioCtx.audioWorklet) {
        try {
          const blob = new Blob([RING_BUFFER_WORKLET_CODE], { type: 'application/javascript' })
          workletBlobUrl = URL.createObjectURL(blob)
          await audioCtx.audioWorklet.addModule(workletBlobUrl)
          workletNode = new AudioWorkletNode(audioCtx, 'dissiew-pcm-ring', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          })
          workletNode.connect(audioDest)
        } catch {
          workletNode = null
        }
      }
    }
  } catch {
    audioCtx = null
    audioDest = null
  }

  let rendering = false
  let stopped = false

  const frameListener = await NativeScreenShare.addListener('frame', (ev) => {
    if (stopped || rendering || !ev.data || !ctx) return
    rendering = true

    const drawFrame = async () => {
      try {
        const binary = atob(ev.data)
        const len = binary.length
        const bytes = new Uint8Array(len)
        for (let i = 0; i < len; i++) {
          bytes[i] = binary.charCodeAt(i)
        }
        const blob = new Blob([bytes], { type: 'image/jpeg' })
        const bitmap = await createImageBitmap(blob)
        if (!stopped) {
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
            canvas.width = bitmap.width
            canvas.height = bitmap.height
          }
          ctx.drawImage(bitmap, 0, 0)
        }
        bitmap.close()
      } catch {
        // drop corrupted frame gracefully
      } finally {
        rendering = false
      }
    }

    void drawFrame()
  })

  const audioListener = await NativeScreenShare.addListener('audio', (ev) => {
    if (stopped || !ev.data || !audioCtx || !audioDest) return
    try {
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => undefined)
      }

      const channels = ev.channels && ev.channels >= 2 ? 2 : 1
      const decoded = decodePcm16Base64ToStereoFloat(ev.data, channels)
      if (!decoded) return

      if (workletNode) {
        workletNode.port.postMessage(
          { left: decoded.left, right: decoded.right },
          [decoded.left.buffer, decoded.right.buffer],
        )
        return
      }

      // Fallback if AudioWorklet is unavailable
      const sampleRate = ev.sampleRate > 0 ? ev.sampleRate : 48000
      const audioBuffer = audioCtx.createBuffer(2, decoded.left.length, sampleRate)
      audioBuffer.copyToChannel(decoded.left, 0)
      audioBuffer.copyToChannel(decoded.right, 1)

      const source = audioCtx.createBufferSource()
      source.buffer = audioBuffer
      source.connect(audioDest)

      const now = audioCtx.currentTime
      if (fallbackNextPlayTime < now || fallbackNextPlayTime - now > 0.3) {
        fallbackNextPlayTime = now + 0.08
      }
      source.start(fallbackNextPlayTime)
      fallbackNextPlayTime += audioBuffer.duration
    } catch {
      // skip malformed audio chunk
    }
  })

  const cleanupAudio = async () => {
    if (workletNode) {
      try {
        workletNode.disconnect()
      } catch {
        // ignore
      }
      workletNode = null
    }
    if (workletBlobUrl) {
      URL.revokeObjectURL(workletBlobUrl)
      workletBlobUrl = null
    }
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined)
      audioCtx = null
    }
  }

  const stoppedListener = await NativeScreenShare.addListener('stopped', () => {
    if (!stopped) {
      stopped = true
      void frameListener.remove().catch(() => undefined)
      void audioListener.remove().catch(() => undefined)
      void stoppedListener.remove().catch(() => undefined)
      void cleanupAudio()
      onStoppedBySystem?.()
    }
  })

  try {
    const res = await NativeScreenShare.start(params)
    if (!res?.started) {
      throw new Error('ยกเลิกการแชร์หน้าจอ')
    }
  } catch (err) {
    stopped = true
    await frameListener.remove().catch(() => undefined)
    await audioListener.remove().catch(() => undefined)
    await stoppedListener.remove().catch(() => undefined)
    await cleanupAudio()
    throw err
  }

  const stream = canvas.captureStream(params.fps)
  const systemAudioTrack = audioDest?.stream.getAudioTracks()[0]
  if (systemAudioTrack) {
    if ('contentHint' in systemAudioTrack) {
      try {
        systemAudioTrack.contentHint = 'music'
      } catch {
        // ignore unsupported contentHint
      }
    }
    stream.addTrack(systemAudioTrack)
  }

  const stop = async () => {
    if (stopped) return
    stopped = true
    await frameListener.remove().catch(() => undefined)
    await audioListener.remove().catch(() => undefined)
    await stoppedListener.remove().catch(() => undefined)
    for (const track of stream.getTracks()) {
      track.stop()
    }
    await cleanupAudio()
    await NativeScreenShare.stop().catch(() => undefined)
  }

  const updateQuality = async (nextQuality: StreamQuality) => {
    if (stopped) return
    await NativeScreenShare.setQuality(qualityToNativeParams(nextQuality)).catch(() => undefined)
  }

  return { stream, stop, updateQuality }
}
