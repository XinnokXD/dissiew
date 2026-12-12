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
    jpegQuality: quality === 'saver' ? 55 : quality === 'smooth' ? 68 : quality === 'hd60' ? 62 : 76,
  }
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
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#090A0D'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  // Create Web Audio pipeline to turn native PCM16 chunks into a WebRTC audio track
  let audioCtx: AudioContext | null = null
  let audioDest: MediaStreamAudioDestinationNode | null = null
  let nextPlayTime = 0
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctor) {
      audioCtx = new Ctor()
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => undefined)
      }
      audioDest = audioCtx.createMediaStreamDestination()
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
      const binary = atob(ev.data)
      const byteLen = binary.length
      const sampleCount = byteLen >> 1
      if (sampleCount <= 0) return

      const sampleRate = ev.sampleRate > 0 ? ev.sampleRate : 24000
      const audioBuffer = audioCtx.createBuffer(1, sampleCount, sampleRate)
      const channelData = audioBuffer.getChannelData(0)

      for (let i = 0; i < sampleCount; i++) {
        const lo = binary.charCodeAt(i * 2)
        const hi = binary.charCodeAt(i * 2 + 1)
        let sample = (hi << 8) | lo
        if (sample >= 0x8000) sample -= 0x10000
        channelData[i] = sample / 32768
      }

      const source = audioCtx.createBufferSource()
      source.buffer = audioBuffer
      source.connect(audioDest)

      const now = audioCtx.currentTime
      if (nextPlayTime < now || nextPlayTime - now > 0.25) {
        nextPlayTime = now + 0.03
      }
      source.start(nextPlayTime)
      nextPlayTime += audioBuffer.duration
    } catch {
      // skip malformed audio chunk
    }
  })

  const stoppedListener = await NativeScreenShare.addListener('stopped', () => {
    if (!stopped) {
      stopped = true
      void frameListener.remove().catch(() => undefined)
      void audioListener.remove().catch(() => undefined)
      void stoppedListener.remove().catch(() => undefined)
      if (audioCtx) {
        void audioCtx.close().catch(() => undefined)
        audioCtx = null
      }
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
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined)
      audioCtx = null
    }
    throw err
  }

  const stream = canvas.captureStream(params.fps)
  const systemAudioTrack = audioDest?.stream.getAudioTracks()[0]
  if (systemAudioTrack) {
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
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined)
      audioCtx = null
    }
    await NativeScreenShare.stop().catch(() => undefined)
  }

  const updateQuality = async (nextQuality: StreamQuality) => {
    if (stopped) return
    await NativeScreenShare.setQuality(qualityToNativeParams(nextQuality)).catch(() => undefined)
  }

  return { stream, stop, updateQuality }
}
