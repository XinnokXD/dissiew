import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { QUALITY_PRESETS, type StreamQuality } from '../../types'

interface NativeFrameEvent {
  data: string
  width: number
  height: number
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
    fps: Math.min(24, preset.maxFramerate),
    jpegQuality: quality === 'saver' ? 55 : quality === 'smooth' ? 68 : 78,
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

  const stoppedListener = await NativeScreenShare.addListener('stopped', () => {
    if (!stopped) {
      stopped = true
      void frameListener.remove().catch(() => undefined)
      void stoppedListener.remove().catch(() => undefined)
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
    await stoppedListener.remove().catch(() => undefined)
    throw err
  }

  const stream = canvas.captureStream(params.fps)

  const stop = async () => {
    if (stopped) return
    stopped = true
    await frameListener.remove().catch(() => undefined)
    await stoppedListener.remove().catch(() => undefined)
    for (const track of stream.getTracks()) {
      track.stop()
    }
    await NativeScreenShare.stop().catch(() => undefined)
  }

  const updateQuality = async (nextQuality: StreamQuality) => {
    if (stopped) return
    await NativeScreenShare.setQuality(qualityToNativeParams(nextQuality)).catch(() => undefined)
  }

  return { stream, stop, updateQuality }
}
