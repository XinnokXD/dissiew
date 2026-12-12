import { Check, Copy, Database, Globe, Lock, Settings, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { VoiceActivityDetector } from '../services/audio/VoiceActivityDetector'
import { RoomDirectoryPublisher } from '../services/directory/RoomDirectoryService'
import { FirebaseSignaling } from '../services/signaling/FirebaseSignaling'
import { LocalSignaling } from '../services/signaling/LocalSignaling'
import { QuickRelaySignaling } from '../services/signaling/QuickRelaySignaling'
import { MAX_ROOM_PEERS, type SignalingAdapter } from '../services/signaling/SignalingAdapter'
import {
  enterNativePip,
  isNativeScreenShareAvailable,
  setNativePipEligible,
  startNativeScreenShareSession,
  startNativeVoiceCallService,
  stopNativeVoiceCallService,
  type NativeScreenSession,
} from '../services/native/nativeScreenShare'
import {
  ScreenCaptureCancelledError,
  ScreenCaptureUnsupportedError,
  WebRTCManager,
  captureCameraMedia,
  captureScreenMedia,
} from '../services/webrtc/WebRTCManager'
import {
  QUALITY_PRESETS,
  type AppConfig,
  type AudioLevelInfo,
  type ChatMessage,
  type PeerInfo,
  type RoomDiagnostics,
  type StreamQuality,
  type UserProfile,
} from '../types'
import type { EnvironmentCapabilities } from '../utils/environment'
import {
  buildInviteUrl,
  copyToClipboard,
  generatePeerId,
  syncRoomCodeToUrl,
} from '../utils/roomCode'
import { ChatDrawer } from './ChatDrawer'
import { ControlBar } from './ControlBar'
import { DiagnosticsPill } from './DiagnosticsPill'
import { EnvAlerts } from './EnvAlerts'
import { ParticipantStrip } from './ParticipantStrip'
import { RemoteAudioPool } from './RemoteAudioPool'
import { ScreenStage, type ScreenStreamEntry } from './ScreenStage'

interface RoomViewProps {
  roomCode: string
  roomName: string
  initialIsPublic: boolean
  profile: UserProfile
  initialMuted: boolean
  config: AppConfig
  env: EnvironmentCapabilities
  onLeave: () => void
  onOpenSettings: () => void
  onNotify: (title: string, message?: string, type?: 'info' | 'warning' | 'success' | 'error') => void
}

const INITIAL_DIAGNOSTICS: RoomDiagnostics = {
  overallStatus: 'idle',
  totalBitrateKbps: 0,
  activeResolution: null,
  activeFps: null,
  rttMs: null,
  isRelayed: false,
  bitrateThrottled: false,
  peers: [],
}

export function RoomView({
  roomCode,
  roomName,
  initialIsPublic,
  profile,
  initialMuted,
  config,
  env,
  onLeave,
  onOpenSettings,
  onNotify,
}: RoomViewProps) {
  const localPeerId = useMemo(() => generatePeerId(), [])
  const inviteUrl = useMemo(() => buildInviteUrl(roomCode), [roomCode])

  const [peers, setPeers] = useState<PeerInfo[]>(() => [
    {
      id: localPeerId,
      name: profile.name,
      avatarEmoji: profile.avatarEmoji,
      avatarColor: profile.avatarColor,
      avatarImage: profile.avatarImage,
      micMuted: initialMuted,
      isSharingScreen: false,
      streamQuality: 'smooth',
      joinedAt: Date.now(),
    },
  ])
  const [isPublic, setIsPublic] = useState(initialIsPublic)
  const [micMuted, setMicMuted] = useState(initialMuted)
  const [localShareMode, setLocalShareMode] = useState<'none' | 'screen' | 'camera'>('none')
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('environment')
  const [streamQuality, setStreamQuality] = useState<StreamQuality>('smooth')
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null)
  const isSharingScreen = localShareMode !== 'none'
  const canShareScreen = env.supportsGetDisplayMedia || isNativeScreenShareAvailable()
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<Map<string, MediaStream>>(
    () => new Map(),
  )
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<Map<string, MediaStream>>(
    () => new Map(),
  )
  const [remoteScreenAudioStreams, setRemoteScreenAudioStreams] = useState<Map<string, MediaStream>>(
    () => new Map(),
  )
  const [activeScreenPeerId, setActiveScreenPeerId] = useState<string | null>(null)
  const [watchingLive, setWatchingLive] = useState(true)
  const [isNativePip, setIsNativePip] = useState(false)
  const [audioLevels, setAudioLevels] = useState<Record<string, AudioLevelInfo>>({})
  const [diagnostics, setDiagnostics] = useState<RoomDiagnostics>(INITIAL_DIAGNOSTICS)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [chatOpen, setChatOpen] = useState(false)
  const [unreadChatCount, setUnreadChatCount] = useState(0)
  const [volume, setVolume] = useState(1)
  const [streamVolume, setStreamVolume] = useState(1)
  const [deafened, setDeafened] = useState(false)
  const [sinkId, setSinkId] = useState('')
  const [copiedInvite, setCopiedInvite] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  const signalingRef = useRef<SignalingAdapter | null>(null)
  const rtcRef = useRef<WebRTCManager | null>(null)
  const vadRef = useRef<VoiceActivityDetector | null>(null)
  const nativeSessionRef = useRef<NativeScreenSession | null>(null)
  const directoryPublisherRef = useRef<RoomDirectoryPublisher | null>(null)
  const peersCountRef = useRef(1)
  const chatOpenRef = useRef(chatOpen)
  const seenMsgIdsRef = useRef<Set<string>>(new Set())

  // Keep Android background voice call alive while in room + listen for native PiP mode changes
  useEffect(() => {
    void startNativeVoiceCallService(roomCode)
    const onPipChange = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active)
      setIsNativePip(active)
    }
    window.addEventListener('dissiew-pip', onPipChange)
    return () => {
      window.removeEventListener('dissiew-pip', onPipChange)
      void setNativePipEligible(false)
      void stopNativeVoiceCallService()
    }
  }, [roomCode])

  useEffect(() => {
    peersCountRef.current = peers.length
  }, [peers.length])

  useEffect(() => {
    chatOpenRef.current = chatOpen
    if (chatOpen) setUnreadChatCount(0)
  }, [chatOpen])

  // Manage RoomDirectoryPublisher lifecycle
  useEffect(() => {
    const publisher = new RoomDirectoryPublisher(config.firebase)
    directoryPublisherRef.current = publisher
    return () => {
      void publisher.destroy(peersCountRef.current <= 1)
      directoryPublisherRef.current = null
    }
  }, [config.firebase, roomCode])

  // Publish or unpublish room in public directory whenever privacy or room state changes
  useEffect(() => {
    const publisher = directoryPublisherRef.current
    if (!publisher) return

    if (!isPublic) {
      void publisher.unpublish(roomCode)
      return
    }

    const host = peers[0]
    const publishNow = () => {
      void publisher.publish({
        roomCode,
        roomName,
        hostName: host?.name || profile.name,
        hostEmoji: host?.avatarEmoji || profile.avatarEmoji,
        hostColor: host?.avatarColor || profile.avatarColor,
        hostAvatarImage: host?.avatarImage || profile.avatarImage,
        peerCount: Math.max(1, peers.length),
        maxPeers: MAX_ROOM_PEERS,
        hasScreenShare: peers.some((p) => p.isSharingScreen) || isSharingScreen,
        updatedAt: Date.now(),
      })
    }

    publishNow()
    const timer = setInterval(publishNow, 9000)
    return () => clearInterval(timer)
  }, [
    isPublic,
    roomCode,
    roomName,
    peers,
    isSharingScreen,
    profile.name,
    profile.avatarEmoji,
    profile.avatarColor,
    profile.avatarImage,
  ])

  // Sync ?room=CODE URL while in room
  useEffect(() => {
    syncRoomCodeToUrl(roomCode)
    return () => {
      syncRoomCodeToUrl(null)
    }
  }, [roomCode])

  // Connect signaling, WebRTC mesh, and VoiceActivityDetector
  useEffect(() => {
    let cancelled = false
    setJoinError(null)
    seenMsgIdsRef.current.clear()
    setMessages([])

    const vad = new VoiceActivityDetector((levels) => {
      if (!cancelled) setAudioLevels(levels)
    })
    vadRef.current = vad

    const signaling: SignalingAdapter = config.firebase
      ? new FirebaseSignaling(config.firebase)
      : new QuickRelaySignaling()
    signalingRef.current = signaling

    const createRtc = (adapter: SignalingAdapter) =>
      new WebRTCManager({
        localPeerId,
        signaling: adapter,
        turnConfig: config.turn,
        initialQuality: 'smooth',
        callbacks: {
          onRemoteStreamsChange: (screens, audios, screenAudios) => {
            if (cancelled) return
            setRemoteScreenStreams(new Map(screens))
            setRemoteAudioStreams(new Map(audios))
            setRemoteScreenAudioStreams(new Map(screenAudios))

            // Sync VAD with active remote audio streams
            const activeIds = new Set(audios.keys())
            for (const [peerId, stream] of audios.entries()) {
              vad.trackStream(peerId, stream)
            }
            // Untrack peers no longer sending audio
            setPeers((currPeers) => {
              for (const p of currPeers) {
                if (p.id !== localPeerId && !activeIds.has(p.id)) {
                  vad.untrackStream(p.id)
                }
              }
              return currPeers
            })
          },
          onDiagnosticsChange: (diag) => {
            if (!cancelled) setDiagnostics(diag)
          },
          onScreenShareEndedLocally: () => {
            if (cancelled) return
            setLocalScreenStream(null)
            setLocalShareMode('none')
            void nativeSessionRef.current?.stop()
            nativeSessionRef.current = null
            onNotify('หยุดแชร์หน้าจอแล้ว', undefined, 'info')
          },
          onError: (msg) => {
            if (!cancelled) onNotify('แจ้งเตือน WebRTC', msg, 'warning')
          },
        },
      })

    let rtc = createRtc(signaling)
    rtcRef.current = rtc

    const localPeer: PeerInfo = {
      id: localPeerId,
      name: profile.name,
      avatarEmoji: profile.avatarEmoji,
      avatarColor: profile.avatarColor,
      avatarImage: profile.avatarImage,
      micMuted: initialMuted,
      isSharingScreen: false,
      streamQuality: 'smooth',
      joinedAt: Date.now(),
    }

    const start = async () => {
      const bindCallbacks = (targetRtc: WebRTCManager) => ({
        onPeersChange: (nextPeers: PeerInfo[]) => {
          if (cancelled) return
          setPeers(nextPeers)
          targetRtc.syncPeers(nextPeers)
        },
        onSignal: (signal: Parameters<WebRTCManager['handleSignal']>[0]) => {
          if (!cancelled) {
            void targetRtc.handleSignal(signal)
          }
        },
        onChatMessage: (msg: ChatMessage) => {
          if (cancelled || seenMsgIdsRef.current.has(msg.id)) return
          seenMsgIdsRef.current.add(msg.id)
          setMessages((prev) => [...prev, msg].slice(-120))
          if (!chatOpenRef.current && msg.senderId !== localPeerId) {
            setUnreadChatCount((c) => c + 1)
          }
        },
        onError: (err: Error) => {
          if (!cancelled) {
            onNotify('การเชื่อมต่อ Signaling ขัดข้อง', err.message, 'error')
          }
        },
      })

      try {
        let activeAdapter: SignalingAdapter = signaling
        try {
          await signaling.joinRoom(roomCode, localPeer, bindCallbacks(rtc))
        } catch (relayErr) {
          if (config.firebase || cancelled) {
            throw relayErr
          }
          // Fallback to LocalSignaling if public WSS relay is blocked by firewall/offline
          await signaling.leaveRoom().catch(() => undefined)
          await rtc.destroy()
          const fallback = new LocalSignaling()
          signalingRef.current = fallback
          activeAdapter = fallback
          rtc = createRtc(fallback)
          rtcRef.current = rtc
          await fallback.joinRoom(roomCode, localPeer, bindCallbacks(rtc))
          if (!cancelled) {
            onNotify(
              'สลับเป็นโหมดทดสอบในเครื่อง',
              'ไม่สามารถเชื่อมเซิร์ฟเวอร์เชื่อมต่อด่วนได้ (อาจติดไฟร์วอลล์) จึงสลับเป็นโหมดหลายแท็บในเครื่องแทน',
              'warning',
            )
          }
        }

        if (cancelled) return

        if (!initialMuted && env.supportsGetUserMedia) {
          try {
            const micStream = await rtc.enableMicrophone()
            if (!cancelled) {
              vad.trackStream(localPeerId, micStream)
            }
          } catch {
            if (!cancelled) {
              setMicMuted(true)
              await activeAdapter.updateLocalPeer({ micMuted: true }).catch(() => undefined)
              onNotify(
                'ปิดไมโครโฟนชั่วคราว',
                'กรุณาอนุญาตสิทธิ์ไมโครโฟนในเบราว์เซอร์เพื่อพูดคุย',
                'warning',
              )
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'ไม่สามารถเข้าห้องได้'
          setJoinError(msg)
          onNotify('เข้าห้องไม่สำเร็จ', msg, 'error')
        }
      }
    }

    void start()

    return () => {
      cancelled = true
      void nativeSessionRef.current?.stop()
      nativeSessionRef.current = null
      vad.destroy()
      vadRef.current = null
      void rtcRef.current?.destroy()
      rtcRef.current = null
      void signalingRef.current?.leaveRoom()
      signalingRef.current = null
    }
    // Reconnect cleanly if roomCode or Firebase/TURN config changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, config.firebase, config.turn])

  // Build unified active screen stream entries (remote + local)
  const screenStreams = useMemo<ScreenStreamEntry[]>(() => {
    const list: ScreenStreamEntry[] = []
    const peerById = new Map(peers.map((p) => [p.id, p]))

    for (const [peerId, stream] of remoteScreenStreams.entries()) {
      const peer = peerById.get(peerId) ?? {
        id: peerId,
        name: peerId.slice(0, 8),
        avatarEmoji: '🎧',
        avatarColor: '#FF6B1A',
        micMuted: false,
        isSharingScreen: true,
        streamQuality: 'smooth' as StreamQuality,
        joinedAt: Date.now(),
      }
      list.push({ peerId, peer, stream, isLocal: false })
    }

    if (localScreenStream && isSharingScreen) {
      const selfPeer = peerById.get(localPeerId) ?? {
        id: localPeerId,
        name: profile.name,
        avatarEmoji: profile.avatarEmoji,
        avatarColor: profile.avatarColor,
        avatarImage: profile.avatarImage,
        micMuted,
        isSharingScreen: true,
        streamQuality,
        joinedAt: Date.now(),
      }
      list.push({ peerId: localPeerId, peer: selfPeer, stream: localScreenStream, isLocal: true })
    }

    return list
  }, [
    peers,
    remoteScreenStreams,
    localScreenStream,
    isSharingScreen,
    localPeerId,
    profile.name,
    profile.avatarEmoji,
    profile.avatarColor,
    profile.avatarImage,
    micMuted,
    streamQuality,
  ])

  // Keep activeScreenPeerId valid when streams arrive/leave & sync Android PiP eligibility
  useEffect(() => {
    void setNativePipEligible(watchingLive && screenStreams.length > 0)
    if (screenStreams.length === 0) {
      if (activeScreenPeerId !== null) setActiveScreenPeerId(null)
      return
    }
    if (!activeScreenPeerId || !screenStreams.some((s) => s.peerId === activeScreenPeerId)) {
      // Prefer remote streams over local echo preview when both exist
      const preferred = screenStreams.find((s) => !s.isLocal) ?? screenStreams[0]
      setActiveScreenPeerId(preferred.peerId)
    }
  }, [screenStreams, activeScreenPeerId, watchingLive])

  const handleToggleMic = async () => {
    await vadRef.current?.ensureResumed()
    const rtc = rtcRef.current
    if (!rtc) return

    const nextMuted = !micMuted
    try {
      const stream = await rtc.setMicMuted(nextMuted)
      setMicMuted(nextMuted)
      if (!nextMuted && stream) {
        vadRef.current?.trackStream(localPeerId, stream)
      }
    } catch {
      onNotify(
        'ไม่สามารถเข้าถึงไมโครโฟนได้',
        'กรุณาเปิดสิทธิ์การใช้งานไมโครโฟนในการตั้งค่าเบราว์เซอร์',
        'error',
      )
    }
  }

  const stopCurrentVideoShare = async () => {
    const rtc = rtcRef.current
    if (nativeSessionRef.current) {
      await nativeSessionRef.current.stop()
      nativeSessionRef.current = null
    }
    if (rtc) {
      await rtc.stopScreenShare(false)
    }
    setLocalScreenStream(null)
    setLocalShareMode('none')
  }

  // Strictly calls captureScreenMedia() or native MediaProjection/ReplayKit inside direct user click handler!
  const handleToggleScreenShare = async () => {
    const rtc = rtcRef.current
    if (!rtc) return

    if (localShareMode === 'screen') {
      await stopCurrentVideoShare()
      return
    }

    // Stop camera first if currently sharing camera
    if (localShareMode === 'camera') {
      await stopCurrentVideoShare()
    }

    // 1. Native Android (MediaProjection) / iOS (ReplayKit) inside Capacitor App
    if (isNativeScreenShareAvailable()) {
      try {
        const session = await startNativeScreenShareSession(streamQuality, () => {
          void rtcRef.current?.stopScreenShare(false)
          nativeSessionRef.current = null
          setLocalScreenStream(null)
          setLocalShareMode('none')
          onNotify('หยุดแชร์หน้าจอแล้ว', undefined, 'info')
        })
        nativeSessionRef.current = session
        await rtc.attachLocalScreenStream(session.stream, streamQuality)
        setLocalScreenStream(session.stream)
        setLocalShareMode('screen')
        setActiveScreenPeerId((curr) => curr ?? localPeerId)
        onNotify('เริ่มแชร์หน้าจอมือถือแล้ว', 'กำลังถ่ายทอดหน้าจอของคุณแบบเรียลไทม์', 'success')
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ไม่สามารถเริ่มแชร์หน้าจอได้'
        if (!/ยกเลิก|cancel/i.test(msg)) {
          onNotify('แชร์หน้าจอไม่สำเร็จ', msg, 'error')
        }
      }
      return
    }

    // 2. Standard Web Browser getDisplayMedia (Desktop Chrome/Edge/Safari/Firefox)
    try {
      const result = await captureScreenMedia(QUALITY_PRESETS[streamQuality].maxFramerate)
      await rtc.attachLocalScreenStream(result.stream, streamQuality)
      setLocalScreenStream(result.stream)
      setLocalShareMode('screen')
      setActiveScreenPeerId((curr) => curr ?? localPeerId)

      if (result.fellBackNoAudio) {
        onNotify(
          'กำลังแชร์หน้าจอ (เฉพาะภาพ)',
          'ระบบมือถือไม่รองรับการส่งเสียงระบบ แต่เสียงไมโครโฟนยังใช้งานได้ตามปกติ',
          'info',
        )
      } else {
        onNotify(
          'เริ่มแชร์หน้าจอแล้ว',
          result.systemAudioIncluded
            ? 'กำลังส่งภาพหน้าจอพร้อมเสียงระบบ'
            : 'กำลังส่งภาพหน้าจอ',
          'success',
        )
      }
    } catch (err) {
      if (err instanceof ScreenCaptureCancelledError) {
        return
      }
      if (err instanceof ScreenCaptureUnsupportedError) {
        onNotify(
          'เบราว์เซอร์มือถือไม่รองรับแชร์จอ',
          'กดปุ่ม "แชร์กล้อง" ข้างๆ เพื่อส่งภาพสด หรือติดตั้งแอป Dissiew Android APK เพื่อแชร์หน้าจอมือถือได้จริง',
          'warning',
        )
        return
      }
      onNotify(
        'แชร์หน้าจอไม่สำเร็จ',
        err instanceof Error ? err.message : 'กรุณาลองใหม่หรือเปลี่ยนเบราว์เซอร์',
        'error',
      )
    }
  }

  const handleToggleCameraShare = async () => {
    const rtc = rtcRef.current
    if (!rtc) return

    if (localShareMode === 'camera') {
      await stopCurrentVideoShare()
      onNotify('ปิดกล้องแล้ว', undefined, 'info')
      return
    }

    if (localShareMode === 'screen') {
      await stopCurrentVideoShare()
    }

    try {
      const stream = await captureCameraMedia(cameraFacing)
      await rtc.attachLocalScreenStream(stream, streamQuality)
      setLocalScreenStream(stream)
      setLocalShareMode('camera')
      setActiveScreenPeerId((curr) => curr ?? localPeerId)
      onNotify(
        'เริ่มแชร์กล้องแล้ว',
        cameraFacing === 'user' ? 'กำลังถ่ายทอดจากกล้องหน้า' : 'กำลังถ่ายทอดจากกล้องหลัง',
        'success',
      )
    } catch (err) {
      onNotify(
        'เปิดกล้องไม่สำเร็จ',
        err instanceof Error ? err.message : 'กรุณาอนุญาตสิทธิ์กล้องในการตั้งค่าเบราว์เซอร์',
        'error',
      )
    }
  }

  const handleFlipCamera = async () => {
    const rtc = rtcRef.current
    if (!rtc || localShareMode !== 'camera') return
    const nextFacing = cameraFacing === 'user' ? 'environment' : 'user'
    try {
      const stream = await captureCameraMedia(nextFacing)
      await rtc.attachLocalScreenStream(stream, streamQuality)
      setCameraFacing(nextFacing)
      setLocalScreenStream(stream)
      onNotify(
        nextFacing === 'user' ? 'สลับเป็นกล้องหน้าแล้ว' : 'สลับเป็นกล้องหลังแล้ว',
        undefined,
        'info',
      )
    } catch {
      onNotify('สลับกล้องไม่สำเร็จ', 'อุปกรณ์นี้อาจมีกล้องเพียงตัวเดียว', 'warning')
    }
  }

  const handleChangeQuality = async (quality: StreamQuality) => {
    setStreamQuality(quality)
    if (nativeSessionRef.current) {
      await nativeSessionRef.current.updateQuality(quality)
    }
    if (rtcRef.current) {
      await rtcRef.current.setStreamQuality(quality)
    }
    onNotify('ปรับความคมชัดแล้ว', QUALITY_PRESETS[quality].label, 'info')
  }

  const handleCopyInvite = useCallback(async () => {
    const ok = await copyToClipboard(inviteUrl)
    if (ok) {
      setCopiedInvite(true)
      onNotify('คัดลอกลิงก์เชิญแล้ว', `ลิงก์ห้อง ${roomCode} พร้อมส่งต่อให้เพื่อน`, 'success')
      setTimeout(() => setCopiedInvite(false), 2000)
    }
    return ok
  }, [inviteUrl, roomCode, onNotify])

  const handleSendChat = async (text: string) => {
    if (!signalingRef.current) return
    await signalingRef.current.sendChatMessage({
      senderId: localPeerId,
      senderName: profile.name,
      senderEmoji: profile.avatarEmoji,
      senderColor: profile.avatarColor,
      senderAvatarImage: profile.avatarImage,
      text,
    })
  }

  const handleTogglePrivacy = () => {
    const next = !isPublic
    setIsPublic(next)
    if (next) {
      onNotify(
        'เปิดเป็นห้องสาธารณะแล้ว',
        'เพื่อนสามารถเห็นห้องนี้บนหน้าแรกและกดเข้ามาได้เลย',
        'success',
      )
    } else {
      onNotify(
        'เปลี่ยนเป็นห้องส่วนตัวแล้ว',
        'ซ่อนห้องจากหน้าแรกแล้ว เข้าได้เฉพาะผู้ที่มีรหัสหรือลิงก์',
        'info',
      )
    }
  }

  const handleLeave = async () => {
    if (peersCountRef.current <= 1) {
      await directoryPublisherRef.current?.unpublish(roomCode)
    }
    if (nativeSessionRef.current) {
      await nativeSessionRef.current.stop()
      nativeSessionRef.current = null
    }
    await rtcRef.current?.destroy()
    await signalingRef.current?.leaveRoom()
    onLeave()
  }

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#090A0D] text-[#F5F7FA]">
      {/* Header (hidden in Android floating PiP mode) */}
      {!isNativePip && (
      <header className="pt-safe relative z-30 flex shrink-0 items-center justify-between gap-2 border-b border-white/8 bg-[#111318]/90 px-3 py-2.5 backdrop-blur-md sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <img
            src="./favicon.svg"
            alt="Dissiew"
            className="h-8 w-8 shrink-0 rounded-lg border border-white/10"
          />

          <button
            type="button"
            onClick={handleCopyInvite}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#161920] px-2.5 py-1.5 text-xs transition hover:border-[#FF6B1A]/60"
            title="คัดลอกลิงก์เชิญเข้าห้อง"
          >
            <span className="font-mono font-bold tracking-widest text-[#FF9F1C]">
              {roomCode}
            </span>
            {copiedInvite ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#9CA3AF]" />
            )}
          </button>

          {/* Public / Private Live Toggle */}
          <button
            type="button"
            onClick={handleTogglePrivacy}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
              isPublic
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                : 'border-white/10 bg-[#161920] text-[#9CA3AF] hover:border-white/20 hover:text-white'
            }`}
            title={
              isPublic
                ? 'ห้องสาธารณะ — แตะเพื่อเปลี่ยนเป็นส่วนตัว'
                : 'ห้องส่วนตัว — แตะเพื่อเปิดเป็นสาธารณะ'
            }
          >
            {isPublic ? (
              <>
                <Globe className="h-3.5 w-3.5" />
                <span className="hidden xs:inline sm:inline">สาธารณะ</span>
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" />
                <span className="hidden xs:inline sm:inline">ส่วนตัว</span>
              </>
            )}
          </button>

          <span className="hidden items-center gap-1 rounded-full bg-white/5 px-2 py-1 text-[11px] text-[#9CA3AF] md:inline-flex">
            <Users className="h-3 w-3 text-[#FF9F1C]" />
            <span>{peers.length}/6</span>
          </span>

          <span className="hidden items-center gap-1 rounded-full bg-white/5 px-2 py-1 text-[11px] text-[#9CA3AF] lg:inline-flex">
            <Database className="h-3 w-3" />
            <span>{config.firebase ? 'Firebase' : 'เชื่อมต่อด่วน'}</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <DiagnosticsPill
            diagnostics={diagnostics}
            onRestartIce={() => {
              void rtcRef.current?.restartAllIce()
              onNotify('กำลังรีสตาร์ท ICE', 'กำลังเจรจาการเชื่อมต่อใหม่กับเพื่อนในห้อง...', 'info')
            }}
          />

          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-xl border border-white/10 bg-[#161920] p-2 text-[#9CA3AF] transition hover:border-white/20 hover:text-white"
            aria-label="ตั้งค่าเซิร์ฟเวอร์และ API"
            title="ตั้งค่าเซิร์ฟเวอร์ / API"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>
      )}

      {/* Compact inline environment alerts if relevant */}
      {!isNativePip && (!env.isSecureContext || env.isInAppBrowser) && (
        <div className="shrink-0 px-3 pt-2 sm:px-4">
          <EnvAlerts env={env} compact />
        </div>
      )}

      {!isNativePip && joinError && (
        <div className="mx-3 mt-2 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs text-rose-200 sm:mx-4">
          {joinError}
        </div>
      )}

      {/* Horizontal scrollable participant strip */}
      {!isNativePip && (
        <div className="shrink-0">
          <ParticipantStrip
            peers={peers}
            localPeerId={localPeerId}
            audioLevels={audioLevels}
            activeScreenPeerId={watchingLive ? activeScreenPeerId : null}
            onSelectScreenPeer={(peerId) => {
              setWatchingLive(true)
              setActiveScreenPeerId(peerId)
            }}
          />
        </div>
      )}

      {/* Main Stage */}
      <ScreenStage
        streams={screenStreams}
        activePeerId={activeScreenPeerId}
        watchingLive={watchingLive}
        isNativePip={isNativePip}
        streamVolume={streamVolume}
        onSelectPeer={(peerId) => {
          setWatchingLive(true)
          setActiveScreenPeerId(peerId)
        }}
        onToggleWatchLive={(watch) => setWatchingLive(watch)}
        onChangeStreamVolume={(v) => {
          setStreamVolume(v)
          if (v > 0 && deafened) setDeafened(false)
        }}
        onRequestNativePip={isNativeScreenShareAvailable() ? enterNativePip : undefined}
        peers={peers}
        localPeerId={localPeerId}
        audioLevels={audioLevels}
        roomCode={roomCode}
        inviteUrl={inviteUrl}
        env={env}
        canShareScreen={canShareScreen}
        localIsSharing={isSharingScreen}
        localShareMode={localShareMode}
        cameraFacing={cameraFacing}
        streamQuality={streamQuality}
        onStartScreenShare={() => void handleToggleScreenShare()}
        onStartCameraShare={() => void handleToggleCameraShare()}
        onFlipCamera={() => void handleFlipCamera()}
        onChangeQuality={(q) => void handleChangeQuality(q)}
        onCopyInvite={handleCopyInvite}
        onNotify={onNotify}
      />

      {/* Hidden remote peer audio elements + autoplay recovery */}
      <RemoteAudioPool
        audioStreams={remoteAudioStreams}
        screenAudioStreams={remoteScreenAudioStreams}
        volume={volume}
        streamVolume={streamVolume}
        watchingLive={watchingLive}
        activeScreenPeerId={activeScreenPeerId}
        deafened={deafened}
        sinkId={sinkId}
        onResumeAudioContext={() => vadRef.current?.ensureResumed() ?? Promise.resolve()}
      />

      {/* Floating bottom thumb-friendly dock */}
      {!isNativePip && (
        <ControlBar
          micMuted={micMuted}
          isSharingScreen={localShareMode === 'screen'}
          isSharingCamera={localShareMode === 'camera'}
          streamQuality={streamQuality}
          volume={volume}
          streamVolume={streamVolume}
          deafened={deafened}
          sinkId={sinkId}
          unreadChatCount={unreadChatCount}
          env={env}
          onToggleMic={() => void handleToggleMic()}
          onToggleScreenShare={() => void handleToggleScreenShare()}
          onToggleCameraShare={() => void handleToggleCameraShare()}
          onChangeQuality={(q) => void handleChangeQuality(q)}
          onChangeVolume={(v) => {
            setVolume(v)
            if (v > 0 && deafened) setDeafened(false)
          }}
          onChangeStreamVolume={(v) => {
            setStreamVolume(v)
            if (v > 0 && deafened) setDeafened(false)
          }}
          onToggleDeafen={() => setDeafened((d) => !d)}
          onChangeSinkId={setSinkId}
          onOpenChat={() => setChatOpen(true)}
          onLeaveRoom={() => void handleLeave()}
        />
      )}

      {/* Slide-over text chat */}
      {!isNativePip && (
        <ChatDrawer
          isOpen={chatOpen}
          messages={messages}
          localPeerId={localPeerId}
          onClose={() => setChatOpen(false)}
          onSendMessage={handleSendChat}
        />
      )}
    </div>
  )
}
