import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { QUALITY_PRESETS, type StreamQuality } from '../../types'

interface NativeStartResult {
  started: boolean
  port?: number
  width?: number
  height?: number
}

interface NativeScreenSharePlugin {
  start(options: { maxHeight: number; fps: number; jpegQuality: number }): Promise<NativeStartResult>
  stop(): Promise<void>
  setQuality(options: { maxHeight: number; fps: number; jpegQuality: number }): Promise<void>
  setPipEligible(options: { enabled: boolean }): Promise<void>
  enterPip(): Promise<{ entered: boolean }>
  startVoiceCallService(options: { roomCode: string }): Promise<void>
  stopVoiceCallService(): Promise<void>
  addListener(
    eventName: 'stopped',
    listenerFunc: () => void,
  ): Promise<PluginListenerHandle>
}

const NativeScreenShare = registerPlugin<NativeScreenSharePlugin>('NativeScreenShare')

export function isNativeScreenShareAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeScreenShare')
}

export async function setNativePipEligible(enabled: boolean): Promise<void> {
  if (!isNativeScreenShareAvailable()) return
  await NativeScreenShare.setPipEligible({ enabled }).catch(() => undefined)
}

export async function enterNativePip(): Promise<boolean> {
  if (!isNativeScreenShareAvailable()) return false
  try {
    const res = await NativeScreenShare.enterPip()
    return Boolean(res?.entered)
  } catch {
    return false
  }
}

export async function startNativeVoiceCallService(roomCode: string): Promise<void> {
  if (!isNativeScreenShareAvailable()) return
  await NativeScreenShare.startVoiceCallService({ roomCode }).catch(() => undefined)
}

export async function stopNativeVoiceCallService(): Promise<void> {
  if (!isNativeScreenShareAvailable()) return
  await NativeScreenShare.stopVoiceCallService().catch(() => undefined)
}

function qualityToNativeParams(quality: StreamQuality) {
  const preset = QUALITY_PRESETS[quality]
  // Cap Android native capture at 35fps so CPU stays cool and WebRTC never triggers 180p/360p CPU downscaling
  return {
    maxHeight: preset.targetHeight,
    fps: Math.min(35, preset.maxFramerate),
    jpegQuality: quality === 'saver' ? 68 : quality === 'smooth' ? 75 : quality === 'hd60' ? 72 : 78,
  }
}

/**
 * AudioWorklet processor with a jitter-absorbing stereo ring buffer.
 * Smoothly plays 48kHz stereo PCM16 streamed directly from 127.0.0.1.
 */
const RING_BUFFER_WORKLET_CODE = `
class DissiewPcmRingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 28800; // 0.6s @ 48kHz
    this.leftBuf = new Float32Array(this.capacity);
    this.rightBuf = new Float32Array(this.capacity);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;
    this.primed = false;
    this.primeThreshold = 4800; // ~100ms pre-buffer absorbs mobile CPU spikes
    this.maxLatency = 14400;    // ~300ms max buffer before smooth catch-up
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

/**
 * Web Worker timer so canvas drawing keeps running at full 30-60 FPS
 * even when the user switches to another Android app (like a game or YouTube).
 */
const TICKER_WORKER_CODE = `
let timerId = null;
self.onmessage = (e) => {
  if (e.data && e.data.type === 'start') {
    if (timerId !== null) clearInterval(timerId);
    const interval = Math.max(16, Math.round(1000 / (e.data.fps || 30)));
    timerId = setInterval(() => self.postMessage(0), interval);
  } else if (e.data && e.data.type === 'stop') {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }
};
`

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

  let stopped = false
  let audioCtx: AudioContext | null = null
  let audioDest: MediaStreamAudioDestinationNode | null = null
  let workletNode: AudioWorkletNode | null = null
  let workletBlobUrl: string | null = null
  let tickerWorker: Worker | null = null
  let tickerBlobUrl: string | null = null
  let fallbackTimerId: ReturnType<typeof setInterval> | null = null
  let audioAbort: AbortController | null = null
  let mjpegImg: HTMLImageElement | null = null
  let fallbackNextPlayTime = 0

  const cleanupAll = async () => {
    if (audioAbort) {
      audioAbort.abort()
      audioAbort = null
    }
    if (tickerWorker) {
      tickerWorker.postMessage({ type: 'stop' })
      tickerWorker.terminate()
      tickerWorker = null
    }
    if (tickerBlobUrl) {
      URL.revokeObjectURL(tickerBlobUrl)
      tickerBlobUrl = null
    }
    if (fallbackTimerId !== null) {
      clearInterval(fallbackTimerId)
      fallbackTimerId = null
    }
    if (mjpegImg) {
      mjpegImg.src = ''
      mjpegImg = null
    }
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

  // Prepare 48kHz stereo AudioWorklet pipeline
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

  const stoppedListener = await NativeScreenShare.addListener('stopped', () => {
    if (!stopped) {
      stopped = true
      void stoppedListener.remove().catch(() => undefined)
      void cleanupAll()
      onStoppedBySystem?.()
    }
  })

  let startRes: NativeStartResult
  try {
    startRes = await NativeScreenShare.start(params)
    if (!startRes?.started || !startRes.port) {
      throw new Error('ยกเลิกการแชร์หน้าจอ')
    }
  } catch (err) {
    stopped = true
    await stoppedListener.remove().catch(() => undefined)
    await cleanupAll()
    throw err
  }

  const port = startRes.port
  const initialW = startRes.width && startRes.width > 0 ? startRes.width : 640
  const initialH = startRes.height && startRes.height > 0 ? startRes.height : 1280

  const canvas = document.createElement('canvas')
  canvas.width = initialW
  canvas.height = initialH
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (ctx) {
    ctx.fillStyle = '#090A0D'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  // 1. Direct binary MJPEG stream decoded natively by Chromium C++ off the JS thread
  mjpegImg = new Image()
  mjpegImg.crossOrigin = 'anonymous'
  mjpegImg.src = `http://127.0.0.1:${port}/video.mjpeg?t=${Date.now()}`

  const drawCurrentFrame = () => {
    if (stopped || !ctx || !mjpegImg) return
    if (mjpegImg.naturalWidth > 0 && mjpegImg.naturalHeight > 0) {
      if (canvas.width !== mjpegImg.naturalWidth || canvas.height !== mjpegImg.naturalHeight) {
        canvas.width = mjpegImg.naturalWidth
        canvas.height = mjpegImg.naturalHeight
      }
      try {
        ctx.drawImage(mjpegImg, 0, 0)
      } catch {
        // ignore transient decode frame
      }
    }
  }

  // Drive canvas at target FPS using an unthrottled Worker timer
  try {
    const tickerBlob = new Blob([TICKER_WORKER_CODE], { type: 'application/javascript' })
    tickerBlobUrl = URL.createObjectURL(tickerBlob)
    tickerWorker = new Worker(tickerBlobUrl)
    tickerWorker.onmessage = drawCurrentFrame
    tickerWorker.postMessage({ type: 'start', fps: params.fps })
  } catch {
    fallbackTimerId = setInterval(drawCurrentFrame, Math.max(16, Math.round(1000 / params.fps)))
  }

  // 2. Direct binary 48kHz stereo PCM16 stream over localhost HTTP (zero Base64!)
  if (audioCtx && audioDest) {
    audioAbort = new AbortController()
    const startAudioPump = async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/audio.pcm?t=${Date.now()}`, {
          signal: audioAbort?.signal,
          cache: 'no-store',
        })
        const reader = res.body?.getReader()
        if (!reader) return

        // Keep up to 3 leftover bytes so we always align to 4-byte stereo PCM16 frames
        let carry = new Uint8Array(0)

        while (!stopped) {
          const { done, value } = await reader.read()
          if (done || !value || stopped) break

          let combined: Uint8Array
          if (carry.length > 0) {
            combined = new Uint8Array(carry.length + value.length)
            combined.set(carry, 0)
            combined.set(value, carry.length)
          } else {
            combined = value
          }

          const usableBytes = combined.length & ~3 // multiple of 4 (2ch * 2bytes)
          const remainder = combined.length - usableBytes
          carry = remainder > 0 ? combined.slice(usableBytes) : new Uint8Array(0)
          if (usableBytes === 0) continue

          const frameCount = usableBytes >> 2
          const left = new Float32Array(frameCount)
          const right = new Float32Array(frameCount)
          const view = new DataView(combined.buffer, combined.byteOffset, usableBytes)

          for (let i = 0; i < frameCount; i++) {
            const offset = i * 4
            left[i] = view.getInt16(offset, true) / 32768
            right[i] = view.getInt16(offset + 2, true) / 32768
          }

          if (audioCtx?.state === 'suspended') {
            void audioCtx.resume().catch(() => undefined)
          }

          if (workletNode) {
            workletNode.port.postMessage({ left, right }, [left.buffer, right.buffer])
          } else if (audioCtx && audioDest) {
            const buf = audioCtx.createBuffer(2, frameCount, 48000)
            buf.copyToChannel(left, 0)
            buf.copyToChannel(right, 1)
            const src = audioCtx.createBufferSource()
            src.buffer = buf
            src.connect(audioDest)
            const now = audioCtx.currentTime
            if (fallbackNextPlayTime < now || fallbackNextPlayTime - now > 0.25) {
              fallbackNextPlayTime = now + 0.06
            }
            src.start(fallbackNextPlayTime)
            fallbackNextPlayTime += buf.duration
          }
        }
      } catch {
        // Stream aborted cleanly on stop
      }
    }
    void startAudioPump()
  }

  const stream = canvas.captureStream(params.fps)
  const systemAudioTrack = audioDest?.stream.getAudioTracks()[0]
  if (systemAudioTrack) {
    if ('contentHint' in systemAudioTrack) {
      try {
        systemAudioTrack.contentHint = 'music'
      } catch {
        // ignore
      }
    }
    stream.addTrack(systemAudioTrack)
  }

  const stop = async () => {
    if (stopped) return
    stopped = true
    await stoppedListener.remove().catch(() => undefined)
    for (const track of stream.getTracks()) {
      track.stop()
    }
    await cleanupAll()
    await NativeScreenShare.stop().catch(() => undefined)
  }

  const updateQuality = async (nextQuality: StreamQuality) => {
    if (stopped) return
    const nextParams = qualityToNativeParams(nextQuality)
    if (tickerWorker) {
      tickerWorker.postMessage({ type: 'start', fps: nextParams.fps })
    }
    await NativeScreenShare.setQuality(nextParams).catch(() => undefined)
  }

  return { stream, stop, updateQuality }
}
