import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  MonitorUp,
  PictureInPicture2,
  RotateCcw,
  Share2,
  Smartphone,
  SwitchCamera,
  Video,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { QUALITY_PRESETS, type AudioLevelInfo, type PeerInfo, type StreamQuality } from '../types'
import { AvatarBadge } from './AvatarBadge'
import type { EnvironmentCapabilities } from '../utils/environment'

export interface ScreenStreamEntry {
  peerId: string
  peer: PeerInfo
  stream: MediaStream
  isLocal: boolean
}

interface ScreenStageProps {
  streams: ScreenStreamEntry[]
  activePeerId: string | null
  watchingLive: boolean
  isNativePip: boolean
  streamVolume: number
  onSelectPeer: (peerId: string) => void
  onToggleWatchLive: (watch: boolean) => void
  onChangeStreamVolume: (vol: number) => void
  onRequestNativePip?: () => Promise<boolean>
  peers: PeerInfo[]
  localPeerId: string
  audioLevels: Record<string, AudioLevelInfo>
  roomCode: string
  inviteUrl: string
  env: EnvironmentCapabilities
  canShareScreen: boolean
  localIsSharing: boolean
  localShareMode: 'none' | 'screen' | 'camera'
  cameraFacing: 'user' | 'environment'
  streamQuality: StreamQuality
  onStartScreenShare: () => void
  onStartCameraShare: () => void
  onFlipCamera: () => void
  onChangeQuality: (quality: StreamQuality) => void
  onCopyInvite: () => Promise<boolean>
  onNotify: (title: string, message?: string, type?: 'info' | 'warning' | 'success') => void
}

export function ScreenStage({
  streams,
  activePeerId,
  watchingLive,
  isNativePip,
  streamVolume,
  onSelectPeer,
  onToggleWatchLive,
  onChangeStreamVolume,
  onRequestNativePip,
  peers,
  localPeerId,
  audioLevels,
  roomCode,
  inviteUrl,
  env,
  canShareScreen,
  localIsSharing,
  localShareMode,
  cameraFacing,
  streamQuality,
  onStartScreenShare,
  onStartCameraShare,
  onFlipCamera,
  onChangeQuality,
  onCopyInvite,
  onNotify,
}: ScreenStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [landscapeLocked, setLandscapeLocked] = useState(false)
  const [copiedInvite, setCopiedInvite] = useState(false)
  const [showVolumeSlider, setShowVolumeSlider] = useState(false)

  // Pointer tracking for pinch-to-zoom & pan
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const lastPinchDistRef = useRef<number | null>(null)
  const lastTapRef = useRef<{ ts: number; x: number; y: number } | null>(null)

  const activeEntry = watchingLive
    ? streams.find((s) => s.peerId === activePeerId) ?? streams[0] ?? null
    : null

  // Attach MediaStream to video element
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (!activeEntry) {
      video.srcObject = null
      return
    }
    video.srcObject = activeEntry.stream
    video.play().catch(() => undefined)
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [activeEntry?.peerId, activeEntry?.stream])

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement
      setIsFullscreen(Boolean(fsEl))
      if (!fsEl && landscapeLocked) {
        try {
          screen.orientation?.unlock?.()
        } catch {
          // ignore
        }
        setLandscapeLocked(false)
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
    }
  }, [landscapeLocked])

  const resetZoom = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const adjustZoom = (delta: number) => {
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, Number((prev + delta).toFixed(2))))
      if (next === 1) setPan({ x: 0, y: 0 })
      return next
    })
  }

  const toggleFullscreen = async () => {
    const container = stageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> })
      | null
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null

    try {
      const currentFs =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement

      if (currentFs) {
        if (document.exitFullscreen) {
          await document.exitFullscreen()
        } else {
          await (
            document as Document & { webkitExitFullscreen?: () => Promise<void> }
          ).webkitExitFullscreen?.()
        }
        return
      }

      if (container?.requestFullscreen) {
        await container.requestFullscreen()
      } else if (container?.webkitRequestFullscreen) {
        await container.webkitRequestFullscreen()
      } else if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen()
      } else {
        onNotify('ไม่รองรับโหมดเต็มจอ', 'เบราว์เซอร์นี้ไม่อนุญาตให้ขยายเต็มจอในส่วนนี้', 'info')
      }
    } catch {
      if (video?.webkitEnterFullscreen) {
        try {
          video.webkitEnterFullscreen()
        } catch {
          // ignore
        }
      }
    }
  }

  const toggleLandscapeLock = async () => {
    const orientation = screen.orientation as
      | (ScreenOrientation & { lock?: (mode: string) => Promise<void>; unlock?: () => void })
      | undefined

    if (!orientation || typeof orientation.lock !== 'function') {
      onNotify(
        'หมุนหน้าจอด้วยตนเอง',
        'iOS Safari และเบราว์เซอร์เดสก์ท็อปไม่รองรับการล็อกแนวนอนอัตโนมัติ',
        'info',
      )
      return
    }

    if (landscapeLocked) {
      try {
        orientation.unlock?.()
      } catch {
        // ignore
      }
      setLandscapeLocked(false)
      return
    }

    try {
      if (!document.fullscreenElement && stageRef.current?.requestFullscreen) {
        await stageRef.current.requestFullscreen().catch(() => undefined)
      }
      await orientation.lock('landscape')
      setLandscapeLocked(true)
    } catch {
      onNotify(
        'ล็อกแนวนอนไม่ได้',
        'กรุณาหมุนโทรศัพท์เป็นแนวนอนเพื่อรับชมเต็มตา',
        'info',
      )
    }
  }

  const togglePiP = async () => {
    if (onRequestNativePip) {
      const entered = await onRequestNativePip().catch(() => false)
      if (entered) return
    }

    const video = videoRef.current as
      | (HTMLVideoElement & {
          webkitPresentationMode?: string
          webkitSetPresentationMode?: (mode: string) => void
        })
      | null
    if (!video) return

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
        return
      }
      if (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture()
        return
      }
      if (typeof video.webkitSetPresentationMode === 'function') {
        const nextMode =
          video.webkitPresentationMode === 'picture-in-picture'
            ? 'inline'
            : 'picture-in-picture'
        video.webkitSetPresentationMode(nextMode)
        return
      }
      onNotify(
        'ไม่รองรับหน้าต่างลอย (PiP)',
        'เบราว์เซอร์นี้ไม่รองรับ Picture-in-Picture สำหรับสตรีม WebRTC',
        'info',
      )
    } catch {
      onNotify(
        'เปิดหน้าต่างลอยไม่สำเร็จ',
        'กรุณารอให้ภาพวิดีโอแสดงผลก่อนแล้วลองแตะอีกครั้ง',
        'warning',
      )
    }
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      lastPinchDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    }
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return

    const curr = { x: e.clientX, y: e.clientY }
    pointersRef.current.set(e.pointerId, curr)

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      if (lastPinchDistRef.current && lastPinchDistRef.current > 0) {
        const scaleRatio = dist / lastPinchDistRef.current
        setZoom((z) => {
          const next = Math.min(4, Math.max(1, z * scaleRatio))
          if (next === 1) setPan({ x: 0, y: 0 })
          return next
        })
      }
      lastPinchDistRef.current = dist
    } else if (pointersRef.current.size === 1 && zoom > 1) {
      const dx = curr.x - prev.x
      const dy = curr.y - prev.y
      setPan((p) => ({
        x: Math.max(-420, Math.min(420, p.x + dx)),
        y: Math.max(-320, Math.min(320, p.y + dy)),
      }))
    }
  }

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!(e.target as HTMLElement).closest('button') && pointersRef.current.size === 1) {
      if (e.pointerType === 'touch') {
        const now = Date.now()
        const last = lastTapRef.current
        if (
          last &&
          now - last.ts < 300 &&
          Math.hypot(e.clientX - last.x, e.clientY - last.y) < 28
        ) {
          lastTapRef.current = null
          void toggleFullscreen()
        } else {
          lastTapRef.current = { ts: now, x: e.clientX, y: e.clientY }
        }
      }
    }
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) {
      lastPinchDistRef.current = null
    }
  }

  const handleCopyClick = async () => {
    const ok = await onCopyInvite()
    if (ok) {
      setCopiedInvite(true)
      setTimeout(() => setCopiedInvite(false), 2000)
    }
  }

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col ${
        isNativePip ? 'p-0' : 'px-3 pb-2 sm:px-4'
      }`}
    >
      {/* Multi-stream switcher pills (hidden in PiP) */}
      {!isNativePip && watchingLive && streams.length > 0 && (
        <div className="mb-2 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
          <span className="shrink-0 text-[11px] font-semibold tracking-wide text-[#6B7280]">
            กำลังแชร์ ({streams.length})
          </span>
          {streams.map((entry) => {
            const active = activeEntry?.peerId === entry.peerId
            return (
              <button
                key={entry.peerId}
                type="button"
                onClick={() => onSelectPeer(entry.peerId)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#FF6B1A] bg-[#FF6B1A]/18 text-white shadow-sm'
                    : 'border-white/10 bg-[#161920] text-[#9CA3AF] hover:border-white/20 hover:text-white'
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-[#FF6B1A]" />
                <AvatarBadge
                  name={entry.peer.name}
                  emoji={entry.peer.avatarEmoji}
                  color={entry.peer.avatarColor}
                  image={entry.peer.avatarImage}
                  className="h-5 w-5 rounded-md"
                  emojiClassName="text-xs"
                />
                <span className="max-w-28 truncate">
                  {entry.peer.name}
                  {entry.isLocal ? ' (คุณ)' : ''}
                </span>
                <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-[#FF9F1C]">
                  {QUALITY_PRESETS[entry.peer.streamQuality]?.shortLabel ?? '720p'}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Stage box */}
      {activeEntry ? (
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={(e) => {
            if (!(e.target as HTMLElement).closest('button')) {
              void toggleFullscreen()
            }
          }}
          className={`relative flex flex-1 touch-none items-center justify-center overflow-hidden bg-[#050608] select-none ${
            isNativePip
              ? 'h-full w-full min-h-0 rounded-none border-0'
              : 'min-h-56 rounded-3xl border border-white/10 shadow-2xl'
          }`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              void e.currentTarget.play().catch(() => undefined)
            }}
            style={{
              transform: isNativePip
                ? 'none'
                : `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
            className="h-full w-full object-contain transition-transform duration-75 will-change-transform"
          />

          {!isNativePip && (
            <>
              {/* Top-left sharer badge */}
              <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full border border-white/10 bg-black/65 px-3 py-1.5 text-xs backdrop-blur-md">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF6B1A]" />
                <AvatarBadge
                  name={activeEntry.peer.name}
                  emoji={activeEntry.peer.avatarEmoji}
                  color={activeEntry.peer.avatarColor}
                  image={activeEntry.peer.avatarImage}
                  className="h-5 w-5 rounded-md"
                  emojiClassName="text-xs"
                />
                <span className="max-w-32 truncate font-semibold text-white">
                  {activeEntry.peer.name}
                  {activeEntry.isLocal ? ' (คุณ)' : ''}
                </span>
              </div>

              {/* Top-right: Zoom reset + Stop Watching Live (Voice-only) */}
              <div className="absolute right-3 top-3 flex items-center gap-1.5">
                {zoom > 1.02 && (
                  <button
                    type="button"
                    onClick={resetZoom}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/75 px-2.5 py-1.5 font-mono text-[11px] text-[#FF9F1C] backdrop-blur-md hover:bg-black"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{zoom.toFixed(1)}x</span>
                  </button>
                )}

                {!activeEntry.isLocal && (
                  <button
                    type="button"
                    onClick={() => onToggleWatchLive(false)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1.5 text-[11px] font-semibold text-[#F5F7FA] backdrop-blur-md transition hover:border-rose-400/60 hover:text-rose-200"
                    title="ปิดหน้าจอไลฟ์สดเพื่อคุยเสียงอย่างเดียว"
                  >
                    <EyeOff className="h-3.5 w-3.5 text-[#FF9F1C]" />
                    <span>คุยอย่างเดียว</span>
                  </button>
                )}
              </div>

              {/* Bottom-left: Quality pills (for local sharer) OR Live Stream Volume (for viewer) */}
              {localIsSharing && activeEntry.isLocal ? (
                <div className="absolute bottom-3 left-3 flex items-center gap-1.5">
                  <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/70 p-1 backdrop-blur-md">
                    {(['saver', 'smooth', 'hd', 'hd60'] as StreamQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onChangeQuality(q)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                          streamQuality === q
                            ? 'bg-[#FF6B1A] text-black'
                            : 'text-[#D1D5DB] hover:bg-white/10'
                        }`}
                      >
                        {q === 'saver'
                          ? '480p'
                          : q === 'smooth'
                            ? '720p'
                            : q === 'hd'
                              ? '1080p'
                              : '60fps'}
                      </button>
                    ))}
                  </div>

                  {localShareMode === 'camera' && (
                    <button
                      type="button"
                      onClick={onFlipCamera}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md transition hover:border-[#FF6B1A] hover:text-[#FF9F1C]"
                      title="สลับกล้องหน้า/หลัง"
                    >
                      <SwitchCamera className="h-3.5 w-3.5 text-[#FF9F1C]" />
                      <span>{cameraFacing === 'user' ? 'กล้องหน้า' : 'กล้องหลัง'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-2xl border border-white/10 bg-black/75 px-2 py-1.5 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => {
                      if (showVolumeSlider) {
                        onChangeStreamVolume(streamVolume > 0 ? 0 : 1)
                      } else {
                        setShowVolumeSlider(true)
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl p-1 text-[#FF9F1C] transition hover:bg-white/10"
                    title="ปรับระดับเสียงไลฟ์สด"
                    aria-label="ปรับระดับเสียงไลฟ์สด"
                  >
                    {streamVolume <= 0 ? (
                      <VolumeX className="h-4 w-4 text-rose-400" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                    <span className="font-mono text-[11px] text-white">
                      {Math.round(streamVolume * 100)}%
                    </span>
                  </button>
                  {showVolumeSlider && (
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(streamVolume * 100)}
                      onChange={(e) => onChangeStreamVolume(Number(e.target.value) / 100)}
                      onMouseUp={() => setShowVolumeSlider(false)}
                      onTouchEnd={() => setShowVolumeSlider(false)}
                      className="h-1.5 w-24 cursor-pointer accent-[#FF9F1C]"
                      aria-label="ระดับเสียงไลฟ์สด"
                    />
                  )}
                </div>
              )}

              {/* Bottom-right overlay controls */}
              <div className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-2xl border border-white/10 bg-black/70 p-1.5 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => adjustZoom(-0.5)}
                  disabled={zoom <= 1}
                  className="hidden rounded-xl p-2 text-[#D1D5DB] transition hover:bg-white/10 hover:text-white disabled:opacity-35 sm:inline-flex"
                  aria-label="ซูมออก"
                  title="ซูมออก"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => adjustZoom(0.5)}
                  disabled={zoom >= 4}
                  className="hidden rounded-xl p-2 text-[#D1D5DB] transition hover:bg-white/10 hover:text-white disabled:opacity-35 sm:inline-flex"
                  aria-label="ซูมเข้า"
                  title="ซูมเข้า"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={toggleLandscapeLock}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                    landscapeLocked
                      ? 'bg-[#FF6B1A] text-black'
                      : 'text-[#D1D5DB] hover:bg-white/10 hover:text-white'
                  }`}
                  aria-label="ล็อกหน้าจอแนวนอน"
                  title="ล็อกแนวนอน"
                >
                  <Smartphone className="h-4 w-4 rotate-90" />
                  <span className="hidden md:inline">แนวนอน</span>
                </button>

                <button
                  type="button"
                  onClick={togglePiP}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium text-[#D1D5DB] transition hover:bg-white/10 hover:text-white"
                  aria-label="เปิดหน้าต่างลอย PiP"
                  title="หน้าต่างลอย (PiP)"
                >
                  <PictureInPicture2 className="h-4 w-4" />
                  <span className="hidden md:inline">PiP</span>
                </button>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium text-[#D1D5DB] transition hover:bg-white/10 hover:text-white"
                  aria-label={isFullscreen ? 'ออกจากเต็มจอ' : 'ขยายเต็มจอ'}
                  title="เต็มจอ (แตะสองครั้ง)"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        /* Voice-only / Invite Stage when no active screen share or user chose Voice-only */
        <div className="stage-surface relative flex min-h-60 flex-1 flex-col items-center justify-center overflow-hidden rounded-3xl border border-white/8 px-5 py-8 text-center">
          {/* Banner when someone is live-streaming but user chose Voice-only */}
          {streams.length > 0 && !watchingLive && (
            <div className="mb-5 flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-[#FF6B1A]/40 bg-[#FF6B1A]/12 px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FFE0C2]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF6B1A]" />
                <span>
                  {streams[0].peer.name}
                  {streams.length > 1 ? ` และอีก ${streams.length - 1} คน` : ''} กำลังไลฟ์สดอยู่
                </span>
              </div>
              <button
                type="button"
                onClick={() => onToggleWatchLive(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF6B1A] px-3 py-1.5 text-xs font-bold text-black shadow-md shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C]"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>เข้าดูไลฟ์</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-4">
            {peers.map((p) => {
              const info = audioLevels[p.id]
              const speaking = !p.micMuted && Boolean(info?.speaking)
              return (
                <div key={p.id} className="flex flex-col items-center gap-2">
                  <AvatarBadge
                    name={p.name}
                    emoji={p.avatarEmoji}
                    color={p.avatarColor}
                    image={p.avatarImage}
                    className={`h-16 w-16 rounded-2xl transition sm:h-20 sm:w-20 ${
                      speaking
                        ? 'speaking-pulse ring-2 ring-[#FF6B1A] scale-105'
                        : 'ring-1 ring-white/12'
                    }`}
                    emojiClassName="text-3xl sm:text-4xl"
                  />
                  <span className="max-w-28 truncate text-xs font-medium text-[#D1D5DB]">
                    {p.name}
                    {p.id === localPeerId ? ' (คุณ)' : ''}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="mt-6 max-w-md space-y-3">
            <p className="text-sm font-semibold text-[#F5F7FA]">
              {streams.length > 0 && !watchingLive
                ? 'กำลังอยู่ในโหมดคุยเสียงอย่างเดียว'
                : peers.length <= 1
                  ? 'กำลังรอเพื่อนเข้าห้องมาคุยเสียงและดูจอด้วยกัน'
                  : 'ห้องเสียงพร้อมแล้ว — ยังไม่มีใครแชร์หน้าจอ'}
            </p>
            <p className="text-xs leading-relaxed text-[#9CA3AF]">
              {canShareScreen
                ? 'กด "แชร์หน้าจอ" หรือ "แชร์กล้อง" เพื่อส่งภาพสดพร้อมปรับความคมชัดได้ตลอดเวลา'
                : 'เบราว์เซอร์มือถือนี้ยังไม่รองรับการส่งภาพหน้าจอตรงๆ — คุณสามารถกด "แชร์กล้อง" เพื่อส่งภาพสด หรือใช้แอป Dissiew Android APK เพื่อแชร์หน้าจอมือถือได้ครับ'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {canShareScreen && (
                <button
                  type="button"
                  onClick={onStartScreenShare}
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#FF6B1A] px-4 py-2.5 text-xs font-bold text-black shadow-lg shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C] active:scale-[0.98]"
                >
                  <MonitorUp className="h-4 w-4" />
                  <span>แชร์หน้าจอ</span>
                </button>
              )}

              {env.supportsGetUserMedia && (
                <button
                  type="button"
                  onClick={onStartCameraShare}
                  className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition active:scale-[0.98] ${
                    canShareScreen
                      ? 'border border-white/12 bg-[#161920] text-[#F5F7FA] hover:border-[#FF6B1A]/60'
                      : 'bg-[#FF6B1A] text-black shadow-lg shadow-[#FF6B1A]/20 hover:bg-[#FF9F1C]'
                  }`}
                >
                  <Video className="h-4 w-4" />
                  <span>แชร์กล้อง</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyClick}
                className="inline-flex items-center gap-2 rounded-2xl border border-white/12 bg-[#161920] px-4 py-2.5 text-xs font-semibold text-[#F5F7FA] transition hover:border-[#FF6B1A]/50 hover:bg-[#1C2029]"
              >
                {copiedInvite ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-400" />
                    <span>คัดลอกลิงก์แล้ว ({roomCode})</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-4 w-4 text-[#FF9F1C]" />
                    <span>คัดลอกลิงก์เชิญ</span>
                    <Copy className="h-3 w-3 text-[#6B7280]" />
                  </>
                )}
              </button>
            </div>

            {peers.length <= 1 && (
              <p className="truncate font-mono text-[11px] text-[#6B7280]">{inviteUrl}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
