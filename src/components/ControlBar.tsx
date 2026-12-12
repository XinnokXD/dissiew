import {
  Check,
  ChevronUp,
  Headphones,
  HeadphoneOff,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  SlidersHorizontal,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { QUALITY_PRESETS, type StreamQuality } from '../types'
import type { EnvironmentCapabilities } from '../utils/environment'

interface ControlBarProps {
  micMuted: boolean
  isSharingScreen: boolean
  isSharingCamera: boolean
  streamQuality: StreamQuality
  volume: number
  streamVolume: number
  deafened: boolean
  sinkId: string
  unreadChatCount: number
  env: EnvironmentCapabilities
  onToggleMic: () => void
  onToggleScreenShare: () => void
  onToggleCameraShare: () => void
  onChangeQuality: (quality: StreamQuality) => void
  onChangeVolume: (vol: number) => void
  onChangeStreamVolume: (vol: number) => void
  onToggleDeafen: () => void
  onChangeSinkId: (sinkId: string) => void
  onOpenChat: () => void
  onLeaveRoom: () => void
}

export function ControlBar({
  micMuted,
  isSharingScreen,
  isSharingCamera,
  streamQuality,
  volume,
  streamVolume,
  deafened,
  sinkId,
  unreadChatCount,
  env,
  onToggleMic,
  onToggleScreenShare,
  onToggleCameraShare,
  onChangeQuality,
  onChangeVolume,
  onChangeStreamVolume,
  onToggleDeafen,
  onChangeSinkId,
  onOpenChat,
  onLeaveRoom,
}: ControlBarProps) {
  const [openMenu, setOpenMenu] = useState<'quality' | 'audio' | null>(null)
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([])
  const dockRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!openMenu) return
    const handleOutside = (e: MouseEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setOpenMenu(null)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [openMenu])

  useEffect(() => {
    if (openMenu !== 'audio' || !env.supportsSetSinkId || !navigator.mediaDevices?.enumerateDevices) {
      return
    }
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'))
      })
      .catch(() => undefined)
  }, [openMenu, env.supportsSetSinkId])

  return (
    <div ref={dockRef} className="pb-safe relative z-30 flex justify-center px-3 pt-1 sm:px-4">
      {/* Quality Selector Popover */}
      {openMenu === 'quality' && (
        <div className="absolute bottom-full mb-3 w-72 rounded-2xl border border-white/10 bg-[#111318]/95 p-3 shadow-2xl backdrop-blur-xl">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-[#F5F7FA]">
              ความคมชัดการแชร์หน้าจอ
            </span>
            <span className="font-mono text-[10px] text-[#FF9F1C]">
              {isSharingScreen ? 'ปรับได้ทันที' : 'ตั้งค่าก่อนแชร์'}
            </span>
          </div>
          <div className="space-y-1.5">
            {(['saver', 'smooth', 'hd', 'hd60'] as StreamQuality[]).map((q) => {
              const preset = QUALITY_PRESETS[q]
              const selected = streamQuality === q
              return (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    onChangeQuality(q)
                    setOpenMenu(null)
                  }}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                    selected
                      ? 'border-[#FF6B1A]/70 bg-[#FF6B1A]/15 text-white'
                      : 'border-white/6 bg-[#161920] text-[#D1D5DB] hover:border-white/15'
                  }`}
                >
                  <div>
                    <p className="text-xs font-semibold">{preset.label}</p>
                    <p className="text-[11px] text-[#9CA3AF]">
                      {preset.thaiLabel} · สูงสุด {Math.round(preset.maxBitrateBps / 1000)} kbps
                    </p>
                  </div>
                  {selected && <Check className="h-4 w-4 shrink-0 text-[#FF6B1A]" />}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Audio Output / Volume Popover */}
      {openMenu === 'audio' && (
        <div className="absolute bottom-full mb-3 w-72 rounded-2xl border border-white/10 bg-[#111318]/95 p-3.5 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#F5F7FA]">เสียงออกและระดับเสียง</span>
            <button
              type="button"
              onClick={onToggleDeafen}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                deafened
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-white/8 text-[#D1D5DB] hover:bg-white/15'
              }`}
            >
              {deafened ? (
                <>
                  <HeadphoneOff className="h-3.5 w-3.5" />
                  <span>ปิดเสียงทั้งหมด</span>
                </>
              ) : (
                <>
                  <Headphones className="h-3.5 w-3.5 text-emerald-400" />
                  <span>เปิดเสียงอยู่</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-3 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                <span>เสียงเพื่อนคุย (ไมค์)</span>
                <span className="font-mono text-[#F5F7FA]">
                  {deafened ? '0%' : `${Math.round(volume * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={deafened ? 0 : Math.round(volume * 100)}
                onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                className="h-2 w-full cursor-pointer accent-[#FF6B1A]"
                aria-label="ระดับเสียงเพื่อนคุย"
              />
            </div>

            <div className="space-y-1.5 border-t border-white/8 pt-2.5">
              <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                <span>เสียงไลฟ์สด / แชร์จอ</span>
                <span className="font-mono text-[#FF9F1C]">
                  {deafened ? '0%' : `${Math.round(streamVolume * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={deafened ? 0 : Math.round(streamVolume * 100)}
                onChange={(e) => onChangeStreamVolume(Number(e.target.value) / 100)}
                className="h-2 w-full cursor-pointer accent-[#FF9F1C]"
                aria-label="ระดับเสียงไลฟ์สด"
              />
            </div>
          </div>

          {env.supportsSetSinkId && audioOutputs.length > 0 && (
            <div className="mt-3 border-t border-white/8 pt-3">
              <label
                htmlFor="audio-sink-select"
                className="mb-1 block text-[11px] font-medium text-[#9CA3AF]"
              >
                อุปกรณ์ลำโพง / เสียงออก
              </label>
              <select
                id="audio-sink-select"
                value={sinkId}
                onChange={(e) => onChangeSinkId(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#090A0D] px-2.5 py-2 text-xs text-[#F5F7FA] focus:border-[#FF6B1A] focus:outline-none"
              >
                <option value="">ค่าเริ่มต้นของระบบ</option>
                {audioOutputs.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || `ลำโพง (${dev.deviceId.slice(0, 6)})`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Floating thumb-friendly bottom bar — guaranteed fit on 360px+ screens */}
      <div className="flex w-full max-w-xl items-center justify-between gap-1 rounded-3xl border border-white/10 bg-[#111318]/92 px-2 py-2 shadow-2xl backdrop-blur-xl sm:gap-2 sm:px-3">
        {/* Mic Mute/Unmute */}
        <button
          type="button"
          onClick={onToggleMic}
          className={`flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition active:scale-95 sm:h-12 sm:w-auto sm:flex-1 sm:px-3 ${
            micMuted
              ? 'border border-rose-500/35 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
              : 'border border-white/10 bg-[#1C2029] text-[#F5F7FA] hover:border-[#FF6B1A]/60'
          }`}
          aria-label={micMuted ? 'เปิดไมโครโฟน' : 'ปิดไมโครโฟน'}
          title={micMuted ? 'เปิดไมค์' : 'ปิดไมค์'}
        >
          {micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5 text-[#FF9F1C]" />}
          <span className="hidden sm:inline">{micMuted ? 'เปิดไมค์' : 'ไมค์เปิด'}</span>
        </button>

        {/* Share Screen + Quality Split Button */}
        <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:flex-[1.3] sm:gap-1">
          <button
            type="button"
            onClick={onToggleScreenShare}
            className={`flex h-11 min-w-10 flex-1 items-center justify-center gap-1.5 rounded-l-2xl px-2 text-xs font-bold transition active:scale-95 sm:h-12 sm:px-3 ${
              isSharingScreen
                ? 'bg-[#FF6B1A] text-black shadow-lg shadow-[#FF6B1A]/25 hover:bg-[#FF9F1C]'
                : 'border border-white/10 bg-[#1C2029] text-[#F5F7FA] hover:border-[#FF6B1A]/60'
            }`}
            aria-label={isSharingScreen ? 'หยุดแชร์หน้าจอ' : 'แชร์หน้าจอ'}
            title={isSharingScreen ? 'หยุดแชร์หน้าจอ' : 'แชร์หน้าจอ'}
          >
            {isSharingScreen ? (
              <MonitorOff className="h-5 w-5 shrink-0" />
            ) : (
              <MonitorUp className="h-5 w-5 shrink-0 text-[#FF6B1A]" />
            )}
            <span className="hidden truncate sm:inline">
              {isSharingScreen ? 'หยุดแชร์' : 'แชร์จอ'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
            className={`flex h-11 w-7 shrink-0 items-center justify-center gap-1 rounded-r-2xl border text-[11px] font-mono font-semibold transition sm:h-12 sm:w-auto sm:px-2.5 ${
              openMenu === 'quality'
                ? 'border-[#FF6B1A] bg-[#FF6B1A]/20 text-[#FF9F1C]'
                : 'border-white/10 bg-[#161920] text-[#D1D5DB] hover:border-white/20'
            }`}
            aria-label="ตั้งค่าความคมชัดการแชร์จอ"
            title="เลือกความละเอียดและเฟรมเรต"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 sm:hidden" />
            <span className="hidden sm:inline">
              {streamQuality === 'saver'
                ? '480p'
                : streamQuality === 'smooth'
                  ? '720p'
                  : streamQuality === 'hd'
                    ? '1080p'
                    : '60fps'}
            </span>
            <ChevronUp className="hidden h-3.5 w-3.5 text-[#6B7280] sm:inline" />
          </button>
        </div>

        {/* Camera Share (Works on Android Chrome, iOS Safari & Desktop) */}
        <button
          type="button"
          onClick={onToggleCameraShare}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition active:scale-95 sm:h-12 sm:w-12 ${
            isSharingCamera
              ? 'border-[#FF6B1A] bg-[#FF6B1A] text-black shadow-lg shadow-[#FF6B1A]/25 hover:bg-[#FF9F1C]'
              : 'border-white/10 bg-[#1C2029] text-[#F5F7FA] hover:border-[#FF6B1A]/60'
          }`}
          aria-label={isSharingCamera ? 'ปิดกล้อง' : 'แชร์กล้อง'}
          title={isSharingCamera ? 'ปิดกล้อง' : 'แชร์กล้อง'}
        >
          {isSharingCamera ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5 text-[#FF9F1C]" />}
        </button>

        {/* Audio Output / Volume */}
        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === 'audio' ? null : 'audio'))}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition active:scale-95 sm:h-12 sm:w-12 ${
            deafened
              ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
              : openMenu === 'audio'
                ? 'border-[#FF6B1A] bg-[#FF6B1A]/15 text-[#FF9F1C]'
                : 'border-white/10 bg-[#1C2029] text-[#F5F7FA] hover:border-white/20'
          }`}
          aria-label="เสียงออกและระดับเสียง"
          title="เสียงออกและระดับเสียง"
        >
          {deafened ? <HeadphoneOff className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>

        {/* Slide-over Text Chat */}
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null)
            onOpenChat()
          }}
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-[#1C2029] text-[#F5F7FA] transition hover:border-[#FF6B1A]/60 active:scale-95 sm:h-12 sm:w-12"
          aria-label="เปิดแชทในห้อง"
          title="แชทในห้อง"
        >
          <MessageSquare className="h-5 w-5" />
          {unreadChatCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF6B1A] px-1 font-mono text-[10px] font-bold text-black">
              {unreadChatCount > 9 ? '9+' : unreadChatCount}
            </span>
          )}
        </button>

        {/* Leave Call */}
        <button
          type="button"
          onClick={onLeaveRoom}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-rose-950/50 transition hover:bg-rose-500 active:scale-95 sm:h-12 sm:w-12"
          aria-label="ออกจากสาย"
          title="ออกจากห้อง"
        >
          <PhoneOff className="h-5 w-5" />
        </button>
      </div>
    </div>
  )
}
