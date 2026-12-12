import {
  QUALITY_PRESETS,
  type ConnectionStatus,
  type PeerDiagnostics,
  type PeerInfo,
  type RoomDiagnostics,
  type SignalPayload,
  type StreamQuality,
  type TurnServerConfig,
} from '../../types'
import { buildRtcIceServers } from '../../utils/config'
import { detectEnvironment } from '../../utils/environment'
import type { SignalingAdapter } from '../signaling/SignalingAdapter'

export class ScreenCaptureUnsupportedError extends Error {
  constructor(message = 'เบราว์เซอร์นี้ไม่รองรับการแชร์หน้าจอ') {
    super(message)
    this.name = 'ScreenCaptureUnsupportedError'
  }
}

export class ScreenCaptureCancelledError extends Error {
  constructor(message = 'ยกเลิกการเลือกแชร์หน้าจอ') {
    super(message)
    this.name = 'ScreenCaptureCancelledError'
  }
}

export interface ScreenCaptureResult {
  stream: MediaStream
  systemAudioIncluded: boolean
  fellBackNoAudio: boolean
}

/**
 * MUST be invoked directly inside a user gesture click handler (`onClick`)
 * so mobile Chrome/Safari preserve transient activation for getDisplayMedia.
 */
export async function captureScreenMedia(idealFps = 30): Promise<ScreenCaptureResult> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getDisplayMedia !== 'function'
  ) {
    throw new ScreenCaptureUnsupportedError()
  }

  const env = detectEnvironment()
  const startedAt = performance.now()
  const targetFps = Math.max(15, Math.min(60, idealFps))

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: targetFps, max: 60 } },
      audio: true,
    })
    return {
      stream,
      systemAudioIncluded: stream.getAudioTracks().length > 0,
      fellBackNoAudio: false,
    }
  } catch (err) {
    const errName = err instanceof DOMException ? err.name : ''
    if (errName === 'AbortError') {
      throw new ScreenCaptureCancelledError()
    }

    const elapsed = performance.now() - startedAt
    const shouldRetryWithoutAudio =
      errName !== 'NotAllowedError' || env.isMobile || elapsed < 500

    if (!shouldRetryWithoutAudio) {
      throw new ScreenCaptureCancelledError()
    }

    try {
      const fallbackStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      })
      return {
        stream: fallbackStream,
        systemAudioIncluded: false,
        fellBackNoAudio: true,
      }
    } catch (fallbackErr) {
      const fbName = fallbackErr instanceof DOMException ? fallbackErr.name : ''
      if (fbName === 'AbortError' || fbName === 'NotAllowedError') {
        throw new ScreenCaptureCancelledError()
      }
      throw fallbackErr
    }
  }
}

export async function captureCameraMedia(
  facingMode: 'user' | 'environment' = 'environment',
): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    throw new Error('เบราว์เซอร์นี้ไม่รองรับการเปิดกล้อง')
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
      },
      audio: false,
    })
  } catch {
    // Fallback to basic video constraint if facingMode/resolution is rejected
    return await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    })
  }
}

interface PrevStatsSnapshot {
  ts: number
  videoBytes: number
  audioBytes: number
  packetsLost: number
  packetsTotal: number
}

interface PeerConnectionState {
  peerId: string
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  isSettingRemoteAnswerPending: boolean
  pendingCandidates: RTCIceCandidateInit[]
  micSender: RTCRtpSender | null
  screenVideoSender: RTCRtpSender | null
  screenAudioSender: RTCRtpSender | null
  remoteVideoStream: MediaStream | null
  remoteVideoSourceStreamId: string | null
  remoteAudioStream: MediaStream
  remoteScreenAudioStream: MediaStream
  disconnectTimer: ReturnType<typeof setTimeout> | null
  iceRestartAttempts: number
  prevStats: PrevStatsSnapshot | null
}

export interface WebRTCManagerCallbacks {
  onRemoteStreamsChange: (
    screenStreams: Map<string, MediaStream>,
    voiceAudioStreams: Map<string, MediaStream>,
    screenAudioStreams: Map<string, MediaStream>,
  ) => void
  onDiagnosticsChange: (diagnostics: RoomDiagnostics) => void
  onScreenShareEndedLocally: () => void
  onError?: (message: string) => void
}

export class WebRTCManager {
  private readonly localPeerId: string
  private readonly signaling: SignalingAdapter
  private readonly iceServers: RTCIceServer[]
  private readonly callbacks: WebRTCManagerCallbacks

  private peersMeta = new Map<string, PeerInfo>()
  private connections = new Map<string, PeerConnectionState>()

  private localMicStream: MediaStream | null = null
  private localMicTrack: MediaStreamTrack | null = null
  private localScreenStream: MediaStream | null = null
  private localScreenVideoTrack: MediaStreamTrack | null = null
  private localScreenAudioTrack: MediaStreamTrack | null = null

  private currentQuality: StreamQuality = 'smooth'
  private bitrateMultiplier = 1
  private healthyStreak = 0
  private statsTimer: ReturnType<typeof setInterval> | null = null
  private destroyed = false

  constructor(options: {
    localPeerId: string
    signaling: SignalingAdapter
    turnConfig: TurnServerConfig | null
    initialQuality?: StreamQuality
    callbacks: WebRTCManagerCallbacks
  }) {
    this.localPeerId = options.localPeerId
    this.signaling = options.signaling
    this.iceServers = buildRtcIceServers(options.turnConfig)
    this.currentQuality = options.initialQuality ?? 'smooth'
    this.callbacks = options.callbacks

    this.statsTimer = setInterval(() => {
      void this.collectDiagnostics()
    }, 2000)
  }

  syncPeers(peers: PeerInfo[]): void {
    if (this.destroyed) return
    const remotePeers = peers.filter((p) => p.id !== this.localPeerId)
    const activeIds = new Set(remotePeers.map((p) => p.id))

    for (const p of remotePeers) {
      this.peersMeta.set(p.id, p)
      if (!this.connections.has(p.id)) {
        this.createPeerConnection(p.id)
      }
    }

    for (const existingId of Array.from(this.connections.keys())) {
      if (!activeIds.has(existingId)) {
        this.closePeerConnection(existingId)
        this.peersMeta.delete(existingId)
      }
    }

    this.emitRemoteStreams()
  }

  async handleSignal(signal: SignalPayload): Promise<void> {
    if (this.destroyed || !signal.from || signal.from === this.localPeerId) return

    let state = this.connections.get(signal.from)
    if (!state) {
      state = this.createPeerConnection(signal.from)
    }

    if (signal.type === 'ice-restart') {
      if (!state.polite) {
        await this.restartIceForPeer(state)
      }
      return
    }

    if (signal.type === 'description' && signal.description) {
      const desc = signal.description
      const readyForOffer =
        !state.makingOffer &&
        (state.pc.signalingState === 'stable' || state.isSettingRemoteAnswerPending)
      const offerCollision = desc.type === 'offer' && !readyForOffer

      state.ignoreOffer = !state.polite && offerCollision
      if (state.ignoreOffer) return

      try {
        state.isSettingRemoteAnswerPending = desc.type === 'answer'
        await state.pc.setRemoteDescription(desc)
        state.isSettingRemoteAnswerPending = false

        while (state.pendingCandidates.length > 0) {
          const candidate = state.pendingCandidates.shift()
          if (candidate) {
            await state.pc.addIceCandidate(candidate).catch(() => undefined)
          }
        }

        if (desc.type === 'offer') {
          const answer = await state.pc.createAnswer()
          if (answer.sdp) {
            answer.sdp = this.enhanceVideoStartBitrateSdp(answer.sdp)
          }
          await state.pc.setLocalDescription(answer)
          if (state.pc.localDescription) {
            await this.signaling.sendSignal(signal.from, {
              from: this.localPeerId,
              type: 'description',
              description: {
                type: state.pc.localDescription.type,
                sdp: state.pc.localDescription.sdp,
              },
            })
          }
        }
      } catch (err) {
        state.isSettingRemoteAnswerPending = false
        console.warn('WebRTC setRemoteDescription warning:', err)
      }
      return
    }

    if (signal.type === 'ice' && signal.candidate) {
      if (state.pc.remoteDescription) {
        try {
          await state.pc.addIceCandidate(signal.candidate)
        } catch (err) {
          if (!state.ignoreOffer) {
            console.warn('WebRTC addIceCandidate warning:', err)
          }
        }
      } else {
        state.pendingCandidates.push(signal.candidate)
      }
    }
  }

  async enableMicrophone(): Promise<MediaStream> {
    if (this.localMicTrack && this.localMicTrack.readyState === 'live' && this.localMicStream) {
      this.localMicTrack.enabled = true
      await this.signaling.updateLocalPeer({ micMuted: false })
      return this.localMicStream
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: { ideal: 48000 },
        channelCount: { ideal: 1 },
      },
      video: false,
    })

    const track = stream.getAudioTracks()[0]
    if (!track) {
      throw new Error('ไม่พบแทร็กเสียงไมโครโฟน')
    }

    this.localMicStream = stream
    this.localMicTrack = track
    this.localMicTrack.enabled = true

    for (const state of this.connections.values()) {
      if (state.micSender) {
        await state.micSender.replaceTrack(track).catch(() => undefined)
      } else {
        state.micSender = state.pc.addTrack(track, stream)
      }
      void this.applyAudioBitrate(state.micSender, 64_000)
    }

    await this.signaling.updateLocalPeer({ micMuted: false })
    return stream
  }

  async setMicMuted(muted: boolean): Promise<MediaStream | null> {
    if (!muted) {
      return this.enableMicrophone()
    }
    if (this.localMicTrack) {
      this.localMicTrack.enabled = false
    }
    await this.signaling.updateLocalPeer({ micMuted: true })
    return this.localMicStream
  }

  async attachLocalScreenStream(
    stream: MediaStream,
    quality: StreamQuality,
  ): Promise<void> {
    this.cleanupLocalScreenTracksOnly()

    const videoTrack = stream.getVideoTracks()[0] || null
    const audioTrack = stream.getAudioTracks()[0] || null
    if (!videoTrack) {
      throw new Error('หน้าจอที่เลือกไม่มีแทร็กวิดีโอ')
    }

    this.currentQuality = quality
    this.localScreenStream = stream
    this.localScreenVideoTrack = videoTrack
    this.localScreenAudioTrack = audioTrack

    // Use 'motion' so Chromium WebRTC runs full 30-60fps game/video encoding instead of 3fps slideshow mode
    if ('contentHint' in videoTrack) {
      try {
        videoTrack.contentHint = 'motion'
      } catch {
        // ignore unsupported contentHint
      }
    }
    if (audioTrack && 'contentHint' in audioTrack) {
      try {
        audioTrack.contentHint = 'music'
      } catch {
        // ignore unsupported contentHint
      }
    }

    videoTrack.onended = () => {
      void this.stopScreenShare(true)
    }

    for (const state of this.connections.values()) {
      if (state.screenVideoSender) {
        await state.screenVideoSender.replaceTrack(videoTrack).catch(() => undefined)
      } else {
        state.screenVideoSender = state.pc.addTrack(videoTrack, stream)
      }
      this.preferH264VideoCodec(state.pc)

      if (audioTrack) {
        if (state.screenAudioSender) {
          await state.screenAudioSender.replaceTrack(audioTrack).catch(() => undefined)
        } else {
          state.screenAudioSender = state.pc.addTrack(audioTrack, stream)
        }
        void this.applyScreenAudioQuality(state.screenAudioSender)
      } else if (state.screenAudioSender) {
        await state.screenAudioSender.replaceTrack(null).catch(() => undefined)
      }
    }

    await this.applyQualityToAllSenders()
    await this.signaling.updateLocalPeer({
      isSharingScreen: true,
      streamQuality: quality,
    })
  }

  async stopScreenShare(fromNativeTrackEnd = false): Promise<void> {
    const hadScreen = Boolean(this.localScreenStream || this.localScreenVideoTrack)
    this.cleanupLocalScreenTracksOnly()

    for (const state of this.connections.values()) {
      if (state.screenVideoSender) {
        await state.screenVideoSender.replaceTrack(null).catch(() => undefined)
      }
      if (state.screenAudioSender) {
        await state.screenAudioSender.replaceTrack(null).catch(() => undefined)
      }
    }

    if (hadScreen) {
      await this.signaling.updateLocalPeer({ isSharingScreen: false }).catch(() => undefined)
    }
    if (fromNativeTrackEnd && hadScreen) {
      this.callbacks.onScreenShareEndedLocally()
    }
  }

  async setStreamQuality(quality: StreamQuality): Promise<void> {
    this.currentQuality = quality
    await this.applyQualityToAllSenders()
    await this.signaling.updateLocalPeer({ streamQuality: quality }).catch(() => undefined)
  }

  async restartAllIce(): Promise<void> {
    for (const state of this.connections.values()) {
      state.iceRestartAttempts = 0
      if (!state.polite) {
        await this.restartIceForPeer(state)
      } else {
        await this.signaling
          .sendSignal(state.peerId, {
            from: this.localPeerId,
            type: 'ice-restart',
          })
          .catch(() => undefined)
      }
    }
  }

  getLocalMicStream(): MediaStream | null {
    return this.localMicStream
  }

  async destroy(): Promise<void> {
    this.destroyed = true
    if (this.statsTimer) {
      clearInterval(this.statsTimer)
      this.statsTimer = null
    }

    this.cleanupLocalScreenTracksOnly()
    if (this.localMicStream) {
      for (const t of this.localMicStream.getTracks()) {
        t.stop()
      }
      this.localMicStream = null
      this.localMicTrack = null
    }

    for (const peerId of Array.from(this.connections.keys())) {
      this.closePeerConnection(peerId)
    }
    this.peersMeta.clear()
  }

  private cleanupLocalScreenTracksOnly(): void {
    if (this.localScreenVideoTrack) {
      this.localScreenVideoTrack.onended = null
    }
    if (this.localScreenStream) {
      for (const track of this.localScreenStream.getTracks()) {
        track.stop()
      }
    }
    this.localScreenStream = null
    this.localScreenVideoTrack = null
    this.localScreenAudioTrack = null
  }

  private createPeerConnection(remotePeerId: string): PeerConnectionState {
    const polite = this.localPeerId < remotePeerId
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    })

    const state: PeerConnectionState = {
      peerId: remotePeerId,
      pc,
      polite,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      micSender: null,
      screenVideoSender: null,
      screenAudioSender: null,
      remoteVideoStream: null,
      remoteVideoSourceStreamId: null,
      remoteAudioStream: new MediaStream(),
      remoteScreenAudioStream: new MediaStream(),
      disconnectTimer: null,
      iceRestartAttempts: 0,
      prevStats: null,
    }

    this.connections.set(remotePeerId, state)

    // Guarantee initial negotiation happens even if both peers join muted with no screen share
    if (!polite) {
      pc.createDataChannel('dissiew-keepalive', { ordered: true })
    }

    // Attach existing local tracks to new peer connection
    if (this.localMicTrack && this.localMicStream && this.localMicTrack.readyState === 'live') {
      state.micSender = pc.addTrack(this.localMicTrack, this.localMicStream)
      void this.applyAudioBitrate(state.micSender, 64_000)
    }
    if (
      this.localScreenVideoTrack &&
      this.localScreenStream &&
      this.localScreenVideoTrack.readyState === 'live'
    ) {
      state.screenVideoSender = pc.addTrack(this.localScreenVideoTrack, this.localScreenStream)
      this.preferH264VideoCodec(pc)
      void this.applyQualityToSender(state.screenVideoSender, this.localScreenVideoTrack)
    }
    if (
      this.localScreenAudioTrack &&
      this.localScreenStream &&
      this.localScreenAudioTrack.readyState === 'live'
    ) {
      state.screenAudioSender = pc.addTrack(this.localScreenAudioTrack, this.localScreenStream)
      void this.applyScreenAudioQuality(state.screenAudioSender)
    }

    pc.onnegotiationneeded = async () => {
      if (this.destroyed || pc.signalingState === 'closed') return
      try {
        state.makingOffer = true
        const offer = await pc.createOffer()
        if (this.destroyed) return
        if (offer.sdp) {
          offer.sdp = this.enhanceVideoStartBitrateSdp(offer.sdp)
        }
        await pc.setLocalDescription(offer)
        if (pc.localDescription) {
          await this.signaling.sendSignal(remotePeerId, {
            from: this.localPeerId,
            type: 'description',
            description: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp,
            },
          })
        }
      } catch (err) {
        console.warn('WebRTC negotiationneeded warning:', err)
      } finally {
        state.makingOffer = false
      }
    }

    pc.onicecandidate = (event) => {
      if (this.destroyed || !event.candidate) return
      void this.signaling
        .sendSignal(remotePeerId, {
          from: this.localPeerId,
          type: 'ice',
          candidate: event.candidate.toJSON(),
        })
        .catch(() => undefined)
    }

    pc.oniceconnectionstatechange = () => {
      if (this.destroyed) return
      const iceState = pc.iceConnectionState

      if (iceState === 'connected' || iceState === 'completed') {
        state.iceRestartAttempts = 0
        if (state.disconnectTimer) {
          clearTimeout(state.disconnectTimer)
          state.disconnectTimer = null
        }
      } else if (iceState === 'checking') {
        if (!state.disconnectTimer) {
          state.disconnectTimer = setTimeout(() => {
            state.disconnectTimer = null
            if (!this.destroyed && pc.iceConnectionState === 'checking') {
              void this.triggerIceRecovery(state)
            }
          }, 6000)
        }
      } else if (iceState === 'disconnected') {
        if (!state.disconnectTimer) {
          state.disconnectTimer = setTimeout(() => {
            state.disconnectTimer = null
            if (!this.destroyed && pc.iceConnectionState === 'disconnected') {
              void this.triggerIceRecovery(state)
            }
          }, 3000)
        }
      } else if (iceState === 'failed') {
        if (state.disconnectTimer) {
          clearTimeout(state.disconnectTimer)
          state.disconnectTimer = null
        }
        void this.triggerIceRecovery(state)
      }

      void this.collectDiagnostics()
    }

    pc.onconnectionstatechange = () => {
      void this.collectDiagnostics()
    }

    pc.ontrack = (event) => {
      const { track, streams } = event
      if (track.kind === 'video') {
        const sourceStreamId = streams[0]?.id ?? null
        state.remoteVideoSourceStreamId = sourceStreamId
        // Isolate video track into a video-only MediaStream so audio never blocks mobile video autoplay
        const videoOnlyStream = new MediaStream([track])
        state.remoteVideoStream = videoOnlyStream

        // If any audio track from this same MediaStream arrived earlier, reclassify it as screen audio
        if (sourceStreamId) {
          const streamAudioIds = new Set(
            streams.flatMap((s) => s.getAudioTracks().map((t) => t.id)),
          )
          for (const existingAudio of state.remoteAudioStream.getAudioTracks()) {
            if (streamAudioIds.has(existingAudio.id)) {
              state.remoteAudioStream.removeTrack(existingAudio)
              if (!state.remoteScreenAudioStream.getAudioTracks().some((t) => t.id === existingAudio.id)) {
                state.remoteScreenAudioStream.addTrack(existingAudio)
              }
            }
          }
        }

        track.onended = () => {
          if (state.remoteVideoStream?.id === videoOnlyStream.id) {
            state.remoteVideoStream = null
            state.remoteVideoSourceStreamId = null
            this.emitRemoteStreams()
          }
        }
        track.onunmute = () => {
          this.emitRemoteStreams()
        }
        this.emitRemoteStreams()
      } else if (track.kind === 'audio') {
        const isScreenAudio = streams.some(
          (s) =>
            s.getVideoTracks().length > 0 ||
            (state.remoteVideoSourceStreamId !== null && s.id === state.remoteVideoSourceStreamId),
        )
        const targetStream = isScreenAudio
          ? state.remoteScreenAudioStream
          : state.remoteAudioStream

        if (!targetStream.getAudioTracks().some((t) => t.id === track.id)) {
          targetStream.addTrack(track)
        }
        track.onended = () => {
          state.remoteAudioStream.removeTrack(track)
          state.remoteScreenAudioStream.removeTrack(track)
          this.emitRemoteStreams()
        }
        this.emitRemoteStreams()
      }
    }

    return state
  }

  private async triggerIceRecovery(state: PeerConnectionState): Promise<void> {
    if (this.destroyed || state.iceRestartAttempts >= 3) return
    state.iceRestartAttempts += 1

    if (!state.polite) {
      await this.restartIceForPeer(state)
    } else {
      await this.signaling
        .sendSignal(state.peerId, {
          from: this.localPeerId,
          type: 'ice-restart',
        })
        .catch(() => undefined)
    }
  }

  private async restartIceForPeer(state: PeerConnectionState): Promise<void> {
    if (this.destroyed || state.pc.signalingState === 'closed') return
    try {
      state.makingOffer = true
      const offer = await state.pc.createOffer({ iceRestart: true })
      await state.pc.setLocalDescription(offer)
      if (state.pc.localDescription) {
        await this.signaling.sendSignal(state.peerId, {
          from: this.localPeerId,
          type: 'description',
          description: {
            type: state.pc.localDescription.type,
            sdp: state.pc.localDescription.sdp,
          },
        })
      }
    } catch (err) {
      console.warn('ICE restart warning:', err)
    } finally {
      state.makingOffer = false
    }
  }

  private closePeerConnection(peerId: string): void {
    const state = this.connections.get(peerId)
    if (!state) return
    if (state.disconnectTimer) {
      clearTimeout(state.disconnectTimer)
      state.disconnectTimer = null
    }
    try {
      state.pc.onnegotiationneeded = null
      state.pc.onicecandidate = null
      state.pc.oniceconnectionstatechange = null
      state.pc.onconnectionstatechange = null
      state.pc.ontrack = null
      state.pc.close()
    } catch {
      // ignore close errors
    }
    this.connections.delete(peerId)
  }

  private emitRemoteStreams(): void {
    const screenStreams = new Map<string, MediaStream>()
    const voiceAudioStreams = new Map<string, MediaStream>()
    const screenAudioStreams = new Map<string, MediaStream>()

    for (const [peerId, state] of this.connections.entries()) {
      const meta = this.peersMeta.get(peerId)
      const videoTracks = state.remoteVideoStream?.getVideoTracks() || []
      const hasLiveVideo = videoTracks.some((t) => t.readyState === 'live')
      if (state.remoteVideoStream && hasLiveVideo && (meta?.isSharingScreen ?? true)) {
        screenStreams.set(peerId, state.remoteVideoStream)
      }

      const liveVoiceTracks = state.remoteAudioStream
        .getAudioTracks()
        .filter((t) => t.readyState === 'live')
      if (liveVoiceTracks.length > 0) {
        voiceAudioStreams.set(peerId, new MediaStream(liveVoiceTracks))
      }

      const liveScreenAudioTracks = state.remoteScreenAudioStream
        .getAudioTracks()
        .filter((t) => t.readyState === 'live')
      if (liveScreenAudioTracks.length > 0) {
        screenAudioStreams.set(peerId, new MediaStream(liveScreenAudioTracks))
      }
    }

    this.callbacks.onRemoteStreamsChange(screenStreams, voiceAudioStreams, screenAudioStreams)
  }

  private async applyQualityToAllSenders(): Promise<void> {
    if (!this.localScreenVideoTrack) return
    const tasks: Promise<void>[] = []
    for (const state of this.connections.values()) {
      if (state.screenVideoSender) {
        tasks.push(this.applyQualityToSender(state.screenVideoSender, this.localScreenVideoTrack))
      }
    }
    await Promise.all(tasks)
  }

  /**
   * Reorders video transceiver codecs so H.264 (hardware accelerated on Android/iOS/Desktop)
   * is preferred first, keeping VP8/VP9/AV1 as seamless fallbacks.
   */
  private preferH264VideoCodec(pc: RTCPeerConnection): void {
    try {
      const capabilities = RTCRtpSender.getCapabilities?.('video')
      if (!capabilities?.codecs?.length) return

      const h264Codecs = capabilities.codecs.filter(
        (c) => c.mimeType.toLowerCase() === 'video/h264',
      )
      if (h264Codecs.length === 0) return

      const otherCodecs = capabilities.codecs.filter(
        (c) => c.mimeType.toLowerCase() !== 'video/h264',
      )
      const preferred = [...h264Codecs, ...otherCodecs]

      for (const transceiver of pc.getTransceivers()) {
        const trackKind =
          transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind
        if (trackKind === 'video' && typeof transceiver.setCodecPreferences === 'function') {
          transceiver.setCodecPreferences(preferred)
        }
      }
    } catch {
      // ignore if browser restricts setCodecPreferences
    }
  }

  /**
   * Hints Chromium's BWE to start video probing at 2.5 Mbps (min 1 Mbps) instead of
   * getting stuck at 300 kbps / 320x180 for the first 15-30 seconds.
   */
  private enhanceVideoStartBitrateSdp(sdp: string): string {
    try {
      const lines = sdp.split('\r\n')
      let inVideoSection = false
      const videoPayloadTypes = new Set<string>()

      for (const line of lines) {
        if (line.startsWith('m=video')) {
          inVideoSection = true
          const parts = line.split(' ').slice(3)
          for (const pt of parts) videoPayloadTypes.add(pt)
        } else if (line.startsWith('m=')) {
          inVideoSection = false
        } else if (inVideoSection && line.startsWith('a=rtpmap:')) {
          // Skip RTX / RED / ULPFEC payload types
          const match = /^a=rtpmap:(\d+)\s+([^/\s]+)/i.exec(line)
          if (match) {
            const codec = match[2].toLowerCase()
            if (codec === 'rtx' || codec === 'red' || codec === 'ulpfec') {
              videoPayloadTypes.delete(match[1])
            }
          }
        }
      }

      const out: string[] = []
      inVideoSection = false
      for (const line of lines) {
        if (line.startsWith('m=video')) {
          inVideoSection = true
        } else if (line.startsWith('m=')) {
          inVideoSection = false
        }

        if (inVideoSection && line.startsWith('a=fmtp:')) {
          const match = /^a=fmtp:(\d+)\s+(.*)$/.exec(line)
          if (match && videoPayloadTypes.has(match[1]) && !line.includes('x-google-start-bitrate')) {
            out.push(
              `${line};x-google-start-bitrate=2500;x-google-min-bitrate=1000;x-google-max-bitrate=7000`,
            )
            continue
          }
        }
        out.push(line)
      }
      return out.join('\r\n')
    } catch {
      return sdp
    }
  }

  private async applyAudioBitrate(sender: RTCRtpSender, bitrateBps: number): Promise<void> {
    try {
      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}]
      }
      params.encodings[0].maxBitrate = bitrateBps
      await sender.setParameters(params)
    } catch {
      // ignore if browser doesn't allow audio sender bitrate tuning
    }
  }

  private async applyScreenAudioQuality(sender: RTCRtpSender): Promise<void> {
    await this.applyAudioBitrate(sender, 128_000)
  }

  private async applyQualityToSender(
    sender: RTCRtpSender,
    track: MediaStreamTrack,
  ): Promise<void> {
    const preset = QUALITY_PRESETS[this.currentQuality]
    const targetBitrate = Math.max(250_000, Math.round(preset.maxBitrateBps * this.bitrateMultiplier))
    const settings = track.getSettings()
    const w = settings.width && settings.width > 0 ? settings.width : 0
    const h = settings.height && settings.height > 0 ? settings.height : 0
    // Always measure resolution by SHORT side so portrait phone screens (e.g. 720x1600) are NOT downscaled 2-3x
    const sourceShortSide = w > 0 && h > 0 ? Math.min(w, h) : h || 1080
    const scaleDown = Math.max(1, Number((sourceShortSide / preset.targetHeight).toFixed(2)))

    try {
      await track
        .applyConstraints({
          frameRate: { ideal: preset.maxFramerate, max: preset.maxFramerate },
        })
        .catch(() => undefined)

      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}]
      }

      params.degradationPreference = 'balanced'
      params.encodings[0].maxBitrate = targetBitrate
      params.encodings[0].maxFramerate = preset.maxFramerate
      params.encodings[0].scaleResolutionDownBy = scaleDown

      await sender.setParameters(params)
    } catch {
      // Fallback: some mobile browsers reject scaleResolutionDownBy, degradationPreference, or maxFramerate
      try {
        const params = sender.getParameters()
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}]
        }
        params.encodings[0].maxBitrate = targetBitrate
        delete params.encodings[0].scaleResolutionDownBy
        delete params.encodings[0].maxFramerate
        await sender.setParameters(params)
      } catch {
        // ignore if sender parameters are immutable
      }
    }
  }

  private async collectDiagnostics(): Promise<void> {
    if (this.destroyed) return

    const peerDiagnostics: PeerDiagnostics[] = []
    let totalBitrateKbps = 0
    let isRelayed = false
    let anyFailed = false
    let anyChecking = false
    let anyConnected = false
    let activeResolution: string | null = null
    let activeFps: number | null = null
    let maxRtt: number | null = null
    let worstLoss = 0

    for (const [peerId, state] of this.connections.entries()) {
      const meta = this.peersMeta.get(peerId)
      const iceState = state.pc.iceConnectionState
      const connectionState = state.pc.connectionState

      if (iceState === 'failed' || connectionState === 'failed') {
        anyFailed = true
      } else if (iceState === 'connected' || iceState === 'completed') {
        anyConnected = true
      } else if (iceState === 'checking' || iceState === 'new' || iceState === 'disconnected') {
        anyChecking = true
      }

      let candidateType = 'unknown'
      let rttMs: number | null = null
      let videoBytes = 0
      let audioBytes = 0
      let packetsLost = 0
      let packetsTotal = 0
      let peerResolution: string | null = null
      let peerFps: number | null = null
      let peerVideoCodec: string | null = null
      const now = performance.now()

      try {
        const stats = await state.pc.getStats()
        const reports = new Map<string, Record<string, unknown>>()
        stats.forEach((report) => {
          reports.set(report.id, report as unknown as Record<string, unknown>)
        })

        let selectedPairId: string | null = null
        for (const r of reports.values()) {
          if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
            selectedPairId = r.selectedCandidatePairId
            break
          }
        }

        let activePair: Record<string, unknown> | null = selectedPairId
          ? reports.get(selectedPairId) || null
          : null

        if (!activePair) {
          for (const r of reports.values()) {
            if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded')) {
              activePair = r
              break
            }
          }
        }

        if (activePair) {
          if (typeof activePair.currentRoundTripTime === 'number') {
            rttMs = Math.round(activePair.currentRoundTripTime * 1000)
          }
          const localCand =
            typeof activePair.localCandidateId === 'string'
              ? reports.get(activePair.localCandidateId)
              : null
          const remoteCand =
            typeof activePair.remoteCandidateId === 'string'
              ? reports.get(activePair.remoteCandidateId)
              : null
          const localType = typeof localCand?.candidateType === 'string' ? localCand.candidateType : ''
          const remoteType =
            typeof remoteCand?.candidateType === 'string' ? remoteCand.candidateType : ''

          if (localType === 'relay' || remoteType === 'relay') {
            candidateType = 'relay'
            isRelayed = true
          } else if (localType) {
            candidateType = localType
          }
        }

        for (const r of reports.values()) {
          if (r.type === 'outbound-rtp' || r.type === 'inbound-rtp') {
            const bytes =
              typeof r.bytesSent === 'number'
                ? r.bytesSent
                : typeof r.bytesReceived === 'number'
                  ? r.bytesReceived
                  : 0
            if (r.kind === 'video') {
              videoBytes += bytes
              if (
                typeof r.frameWidth === 'number' &&
                typeof r.frameHeight === 'number' &&
                r.frameWidth > 0 &&
                r.frameHeight > 0
              ) {
                peerResolution = `${r.frameWidth}x${r.frameHeight}`
                activeResolution = activeResolution ?? peerResolution
              }
              if (typeof r.framesPerSecond === 'number' && r.framesPerSecond > 0) {
                peerFps = Math.round(r.framesPerSecond)
                activeFps = activeFps ?? peerFps
              }
              if (!peerVideoCodec && typeof r.codecId === 'string') {
                const codecReport = reports.get(r.codecId)
                if (typeof codecReport?.mimeType === 'string') {
                  peerVideoCodec = codecReport.mimeType.replace(/^video\//i, '').toUpperCase()
                }
              }
            } else if (r.kind === 'audio') {
              audioBytes += bytes
            }
          }

          if (r.type === 'inbound-rtp' || r.type === 'remote-inbound-rtp') {
            const lost = typeof r.packetsLost === 'number' ? Math.max(0, r.packetsLost) : 0
            const recv = typeof r.packetsReceived === 'number' ? Math.max(0, r.packetsReceived) : 0
            packetsLost += lost
            packetsTotal += lost + recv
          }
        }
      } catch {
        // ignore transient stats error on closed connection
      }

      let videoBitrateKbps = 0
      let audioBitrateKbps = 0
      let packetLossPct: number | null = null

      if (state.prevStats && now > state.prevStats.ts) {
        const dtSec = (now - state.prevStats.ts) / 1000
        const dVideo = Math.max(0, videoBytes - state.prevStats.videoBytes)
        const dAudio = Math.max(0, audioBytes - state.prevStats.audioBytes)
        videoBitrateKbps = Math.round((dVideo * 8) / 1000 / dtSec)
        audioBitrateKbps = Math.round((dAudio * 8) / 1000 / dtSec)

        const dLost = Math.max(0, packetsLost - state.prevStats.packetsLost)
        const dTotal = Math.max(0, packetsTotal - state.prevStats.packetsTotal)
        if (dTotal > 0) {
          packetLossPct = Number(((dLost / dTotal) * 100).toFixed(1))
          worstLoss = Math.max(worstLoss, packetLossPct)
        }
      }

      state.prevStats = {
        ts: now,
        videoBytes,
        audioBytes,
        packetsLost,
        packetsTotal,
      }

      if (rttMs !== null) {
        maxRtt = maxRtt === null ? rttMs : Math.max(maxRtt, rttMs)
      }
      totalBitrateKbps += videoBitrateKbps + audioBitrateKbps

      peerDiagnostics.push({
        peerId,
        peerName: meta?.name || peerId.slice(0, 8),
        iceState,
        connectionState,
        candidateType,
        rttMs,
        packetLossPct,
        videoBitrateKbps,
        audioBitrateKbps,
        resolution: peerResolution,
        fps: peerFps,
        videoCodec: peerVideoCodec,
      })
    }

    // Dynamic bitrate adaptation when sharing screen under congestion
    if (peerDiagnostics.length > 0 && this.localScreenVideoTrack) {
      const congested = worstLoss > 8 || (maxRtt !== null && maxRtt > 400)
      if (congested && this.bitrateMultiplier > 0.65) {
        this.bitrateMultiplier = 0.65
        this.healthyStreak = 0
        await this.applyQualityToAllSenders()
      } else if (!congested && this.bitrateMultiplier < 1) {
        if (worstLoss < 3 && (maxRtt === null || maxRtt < 220)) {
          this.healthyStreak += 1
          if (this.healthyStreak >= 3) {
            this.bitrateMultiplier = 1
            this.healthyStreak = 0
            await this.applyQualityToAllSenders()
          }
        } else {
          this.healthyStreak = 0
        }
      }
    }

    let overallStatus: ConnectionStatus = 'idle'
    if (peerDiagnostics.length > 0) {
      if (anyFailed) overallStatus = 'failed'
      else if (anyChecking && !anyConnected) overallStatus = 'checking'
      else if (isRelayed) overallStatus = 'relayed'
      else if (anyConnected) overallStatus = 'connected'
      else overallStatus = 'checking'
    }

    // Also include local screen track resolution/fps when sharer has no peers yet
    if (!activeResolution && this.localScreenVideoTrack) {
      const s = this.localScreenVideoTrack.getSettings()
      if (s.width && s.height) {
        activeResolution = `${s.width}x${s.height}`
      }
      if (s.frameRate) {
        activeFps = Math.round(s.frameRate)
      }
    }

    this.callbacks.onDiagnosticsChange({
      overallStatus,
      totalBitrateKbps,
      activeResolution,
      activeFps,
      rttMs: maxRtt,
      isRelayed,
      bitrateThrottled: this.bitrateMultiplier < 1,
      peers: peerDiagnostics,
    })
  }
}
