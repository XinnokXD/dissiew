import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Link2,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Sparkles,
  Users,
} from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  type AppConfig,
  type UserProfile,
} from '../types'
import type { EnvironmentCapabilities } from '../utils/environment'
import {
  buildInviteUrl,
  copyToClipboard,
  generateRoomCode,
  normalizeRoomCode,
} from '../utils/roomCode'
import { EnvAlerts } from './EnvAlerts'

interface LobbyViewProps {
  config: AppConfig
  env: EnvironmentCapabilities
  profile: UserProfile
  inviteRoomCode: string
  onUpdateProfile: (next: UserProfile) => void
  onEnterRoom: (roomCode: string, initialMuted: boolean) => void
  onOpenSettings: () => void
  onNotify: (title: string, message?: string, type?: 'info' | 'warning' | 'success') => void
}

export function LobbyView({
  config,
  env,
  profile,
  inviteRoomCode,
  onUpdateProfile,
  onEnterRoom,
  onOpenSettings,
  onNotify,
}: LobbyViewProps) {
  const [joinCode, setJoinCode] = useState(inviteRoomCode)
  const [createdCode, setCreatedCode] = useState(() => generateRoomCode())
  const [copiedCreateLink, setCopiedCreateLink] = useState(false)
  const [initialMuted, setInitialMuted] = useState(false)
  const [nameError, setNameError] = useState(false)

  const displayName = profile.name.trim()

  const ensureValidName = (): boolean => {
    if (!displayName) {
      setNameError(true)
      onNotify('กรุณาใส่ชื่อเล่น', 'ตั้งชื่อของคุณก่อนสร้างหรือเข้าห้อง', 'warning')
      return false
    }
    setNameError(false)
    return true
  }

  const handleCreateRoom = () => {
    if (!ensureValidName()) return
    onEnterRoom(createdCode, initialMuted)
  }

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!ensureValidName()) return
    const normalized = normalizeRoomCode(joinCode)
    if (normalized.length < 4) {
      onNotify('รหัสห้องไม่ถูกต้อง', 'กรุณากรอกรหัสห้อง 6 หลักให้ครบก่อนเข้าร่วม', 'warning')
      return
    }
    onEnterRoom(normalized, initialMuted)
  }

  const handleJoinInputChange = (val: string) => {
    // Support pasting full ?room=CODE URLs into the code box
    const match = val.match(/[?&]room=([A-Za-z0-9]{4,8})/i)
    if (match?.[1]) {
      setJoinCode(normalizeRoomCode(match[1]))
      return
    }
    setJoinCode(normalizeRoomCode(val))
  }

  const handleCopyCreateInvite = async () => {
    const url = buildInviteUrl(createdCode)
    const ok = await copyToClipboard(url)
    if (ok) {
      setCopiedCreateLink(true)
      onNotify('คัดลอกลิงก์เชิญแล้ว', `ส่งรหัสห้อง ${createdCode} ให้เพื่อนเข้าร่วมได้ทันที (สูงสุด 6 คน)`, 'success')
      setTimeout(() => setCopiedCreateLink(false), 2000)
    }
  }

  const isFirebaseConfigured = Boolean(config.firebase)

  return (
    <div className="min-h-[100dvh] bg-[#090A0D] text-[#F5F7FA]">
      <div className="mx-auto flex max-w-4xl flex-col gap-5 px-4 py-5 sm:px-6 sm:py-8">
        {/* Top bar */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="./favicon.svg"
              alt="โลโก้ Dissiew"
              className="h-10 w-10 rounded-xl border border-white/10 shadow-lg shadow-[#FF6B1A]/15"
            />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                Dissiew
              </h1>
              <p className="text-xs text-[#9CA3AF]">
                คุยเสียงและแชร์หน้าจอเรียลไทม์
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                isFirebaseConfigured
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-[#FF9F1C]/30 bg-[#FF6B1A]/10 text-[#FFD18C]'
              }`}
            >
              <Database className="h-3 w-3" />
              <span>{isFirebaseConfigured ? 'Firebase RTDB' : 'โหมดเชื่อมต่อด่วน'}</span>
            </span>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#161920] px-3 py-2 text-xs font-semibold text-[#F5F7FA] transition hover:border-[#FF6B1A]/60 hover:bg-[#1C2029]"
            >
              <Settings className="h-3.5 w-3.5 text-[#FF9F1C]" />
              <span>ตั้งค่าเซิร์ฟเวอร์</span>
            </button>
          </div>
        </header>

        {/* Security / In-App Browser Warnings */}
        <EnvAlerts env={env} />

        {/* Quick Relay Mode notice when Firebase is not configured */}
        {!isFirebaseConfigured && (
          <div className="flex flex-col gap-3 rounded-2xl border border-white/8 bg-[#111318] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs">
              <Server className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9F1C]" />
              <p className="leading-relaxed text-[#9CA3AF]">
                <span className="font-semibold text-[#F5F7FA]">โหมดเชื่อมต่อด่วนพร้อมใช้งานข้าม 2 เครื่องทันที:</span>{' '}
                สร้างห้องแล้วส่งลิงก์ให้อีกเครื่องเข้าได้เลยไม่ต้องตั้งค่า หรือใส่ Firebase ส่วนตัวและ TURN ได้ที่{' '}
                <span className="text-[#FF9F1C]">ตั้งค่าเซิร์ฟเวอร์</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 rounded-xl border border-[#FF6B1A]/40 bg-[#FF6B1A]/15 px-3 py-1.5 text-xs font-semibold text-[#FF9F1C] transition hover:bg-[#FF6B1A]/25"
            >
              ตั้งค่า Firebase
            </button>
          </div>
        )}

        {/* ?room=CODE invite callout */}
        {inviteRoomCode && (
          <div className="flex flex-col gap-3 rounded-2xl border border-[#FF6B1A]/45 bg-[#FF6B1A]/12 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF6B1A] text-black">
                <Link2 className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs font-semibold tracking-wide text-[#FF9F1C]">
                  พบคำเชิญเข้าห้อง
                </p>
                <p className="text-sm font-bold text-white">
                  พร้อมเข้าร่วมห้อง <span className="font-mono">{inviteRoomCode}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (ensureValidName()) {
                  onEnterRoom(inviteRoomCode, initialMuted)
                }
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6B1A] px-4 py-2.5 text-xs font-bold text-black shadow-lg shadow-[#FF6B1A]/25 transition hover:bg-[#FF9F1C] active:scale-[0.98]"
            >
              <span>เข้าห้อง {inviteRoomCode}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Identity / Avatar Card */}
        <section className="rounded-3xl border border-white/8 bg-[#111318] p-4 shadow-xl sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            {/* Avatar preview */}
            <div className="flex items-center gap-4 sm:flex-col sm:items-center">
              <div
                className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl border border-white/15 text-4xl shadow-inner transition"
                style={{ backgroundColor: `${profile.avatarColor}2E` }}
              >
                {profile.avatarEmoji}
              </div>
              <div className="sm:text-center">
                <p className="text-xs font-semibold text-[#D1D5DB]">โปรไฟล์ของคุณ</p>
                <p className="text-[11px] text-[#6B7280]">แสดงให้เพื่อนในห้องเห็น</p>
              </div>
            </div>

            {/* Nickname & pickers */}
            <div className="min-w-0 flex-1 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <div>
                  <label
                    htmlFor="nickname-input"
                    className="mb-1.5 block text-xs font-semibold text-[#D1D5DB]"
                  >
                    ชื่อเล่น
                  </label>
                  <input
                    id="nickname-input"
                    type="text"
                    maxLength={24}
                    value={profile.name}
                    onChange={(e) => {
                      setNameError(false)
                      onUpdateProfile({ ...profile, name: e.target.value })
                    }}
                    placeholder="พิมพ์ชื่อเล่นของคุณ..."
                    className={`h-11 w-full rounded-xl border bg-[#090A0D] px-3.5 text-sm text-white placeholder-[#4B5563] focus:outline-none ${
                      nameError
                        ? 'border-rose-500 focus:border-rose-400'
                        : 'border-white/10 focus:border-[#FF6B1A]'
                    }`}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setInitialMuted((m) => !m)}
                  className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
                    initialMuted
                      ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                      : 'border-white/10 bg-[#161920] text-[#D1D5DB] hover:border-white/20'
                  }`}
                >
                  {initialMuted ? (
                    <>
                      <MicOff className="h-4 w-4" />
                      <span>ปิดไมค์ก่อนเข้า</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4 text-[#FF9F1C]" />
                      <span>เปิดไมค์พร้อมคุย</span>
                    </>
                  )}
                </button>
              </div>

              {/* Emoji picker */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[#9CA3AF]">
                  อิโมจิประจำตัว
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {AVATAR_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => onUpdateProfile({ ...profile, avatarEmoji: emoji })}
                      className={`flex h-9 w-9 items-center justify-center rounded-xl border text-lg transition ${
                        profile.avatarEmoji === emoji
                          ? 'border-[#FF6B1A] bg-[#FF6B1A]/20 scale-105'
                          : 'border-white/6 bg-[#161920] hover:border-white/20'
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>

              {/* Accent color picker */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[#9CA3AF]">
                  สีประจำตัว
                </span>
                <div className="flex flex-wrap gap-2">
                  {AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => onUpdateProfile({ ...profile, avatarColor: color })}
                      className={`h-7 w-7 rounded-full transition ${
                        profile.avatarColor === color
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#111318] scale-110'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: color }}
                      aria-label={`เลือกสี ${color}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Create vs Join Actions */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Create Room Card */}
          <section className="flex flex-col justify-between rounded-3xl border border-white/8 bg-[#111318] p-5 shadow-xl">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FF6B1A]/15 text-[#FF6B1A]">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <h2 className="text-base font-bold text-white">สร้างห้องใหม่</h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#9CA3AF]">
                  <Users className="h-3.5 w-3.5" />
                  สูงสุด 6 คน
                </span>
              </div>

              <p className="text-xs leading-relaxed text-[#9CA3AF]">
                สร้างห้องคุยเสียงและแชร์หน้าจอส่วนตัว แล้วคัดลอกลิงก์เชิญส่งให้เพื่อนคลิกเดียว
              </p>

              {/* Generated 6-char room code + Copy Invite Link */}
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#090A0D] px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-[#6B7280]">รหัส</span>
                  <span className="font-mono text-lg font-bold tracking-[0.2em] text-[#FF9F1C]">
                    {createdCode}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCreatedCode(generateRoomCode())}
                    className="rounded-lg p-2 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
                    aria-label="สุ่มรหัสห้องใหม่"
                    title="สุ่มรหัสใหม่"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyCreateInvite}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#161920] px-2.5 py-1.5 text-xs font-semibold text-[#F5F7FA] transition hover:border-[#FF6B1A]/50"
                  >
                    {copiedCreateLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[#FF9F1C]" />
                        <span>คัดลอกลิงก์</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCreateRoom}
              className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#FF6B1A] px-4 text-sm font-bold text-black shadow-lg shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              <span>สร้างและเข้าห้องเลย</span>
            </button>
          </section>

          {/* Join Room Card */}
          <form
            onSubmit={handleJoinSubmit}
            className="flex flex-col justify-between rounded-3xl border border-white/8 bg-[#111318] p-5 shadow-xl"
          >
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/8 text-[#FF9F1C]">
                  <ArrowRight className="h-4 w-4" />
                </div>
                <h2 className="text-base font-bold text-white">เข้าร่วมห้อง</h2>
              </div>

              <p className="text-xs leading-relaxed text-[#9CA3AF]">
                กรอกรหัสห้อง 6 หลัก หรือวางลิงก์คำเชิญจากเพื่อน
              </p>

              <div>
                <label htmlFor="join-code-input" className="sr-only">
                  รหัสห้อง
                </label>
                <input
                  id="join-code-input"
                  type="text"
                  value={joinCode}
                  onChange={(e) => handleJoinInputChange(e.target.value)}
                  placeholder="K7M9P2"
                  className="h-12 w-full rounded-2xl border border-white/10 bg-[#090A0D] px-4 text-center font-mono text-lg font-bold tracking-[0.25em] text-white uppercase placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={normalizeRoomCode(joinCode).length < 4}
              className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-[#1C2029] px-4 text-sm font-bold text-white transition hover:border-[#FF6B1A] hover:bg-[#262B36] disabled:cursor-not-allowed disabled:opacity-45 active:scale-[0.98]"
            >
              <span>เข้าห้อง</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>

        {/* Footer capabilities hint */}
        <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-[11px] text-[#6B7280]">
          <span>WebRTC Mesh · Google STUN + รองรับ TURN · ติดตั้งเป็นแอป PWA ได้</span>
          <span>แชร์หน้าจอปรับระดับ 480p / 720p / 1080p</span>
        </footer>
      </div>
    </div>
  )
}
