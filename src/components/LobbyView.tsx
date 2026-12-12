import {
  ArrowRight,
  Camera,
  Check,
  Copy,
  Database,
  Globe,
  Link2,
  Loader2,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Plus,
  Radio,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type { EnterRoomOptions } from '../App'
import { subscribePublicRooms } from '../services/directory/RoomDirectoryService'
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  type AppConfig,
  type PublicRoomListing,
  type UserProfile,
} from '../types'
import { compressAvatarFile } from '../utils/avatarImage'
import type { EnvironmentCapabilities } from '../utils/environment'
import {
  buildInviteUrl,
  copyToClipboard,
  generateRoomCode,
  normalizeRoomCode,
} from '../utils/roomCode'
import { AvatarBadge } from './AvatarBadge'
import { EnvAlerts } from './EnvAlerts'

interface LobbyViewProps {
  config: AppConfig
  env: EnvironmentCapabilities
  profile: UserProfile
  inviteRoomCode: string
  onUpdateProfile: (next: UserProfile) => void
  onEnterRoom: (options: EnterRoomOptions) => void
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
  const [roomNameInput, setRoomNameInput] = useState('')
  const [createAsPublic, setCreateAsPublic] = useState(true)
  const [copiedCreateLink, setCopiedCreateLink] = useState(false)
  const [initialMuted, setInitialMuted] = useState(false)
  const [nameError, setNameError] = useState(false)

  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([])
  const [loadingRooms, setLoadingRooms] = useState(true)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handleAvatarFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setUploadingAvatar(true)
    try {
      const dataUrl = await compressAvatarFile(file)
      onUpdateProfile({ ...profile, avatarImage: dataUrl })
      onNotify('อัปเดตรูปโปรไฟล์แล้ว', 'รูปจะแสดงให้เพื่อนในห้องเห็นทันที', 'success')
    } catch (err) {
      onNotify(
        'อัปโหลดรูปไม่สำเร็จ',
        err instanceof Error ? err.message : 'กรุณาลองเลือกไฟล์รูปอื่น',
        'warning',
      )
    } finally {
      setUploadingAvatar(false)
    }
  }

  useEffect(() => {
    const unsubscribe = subscribePublicRooms(
      config.firebase,
      (rooms) => setPublicRooms(rooms),
      (loading) => setLoadingRooms(loading),
    )
    return unsubscribe
  }, [config.firebase])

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
    onEnterRoom({
      roomCode: createdCode,
      initialMuted,
      isPublic: createAsPublic,
      roomName: roomNameInput.trim() || `ห้องของ ${displayName}`,
    })
  }

  const handleJoinPublicRoom = (room: PublicRoomListing) => {
    if (!ensureValidName()) return
    if (room.peerCount >= room.maxPeers) {
      onNotify('ห้องเต็มแล้ว', `ห้อง ${room.roomName} มีผู้เข้าร่วมครบ ${room.maxPeers} คนแล้ว`, 'warning')
      return
    }
    onEnterRoom({
      roomCode: room.roomCode,
      initialMuted,
      isPublic: true,
      roomName: room.roomName,
    })
  }

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!ensureValidName()) return
    const normalized = normalizeRoomCode(joinCode)
    if (normalized.length < 4) {
      onNotify('รหัสห้องไม่ถูกต้อง', 'กรุณากรอกรหัสห้อง 6 หลักให้ครบก่อนเข้าร่วม', 'warning')
      return
    }
    onEnterRoom({
      roomCode: normalized,
      initialMuted,
      isPublic: false,
    })
  }

  const handleJoinInputChange = (val: string) => {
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
      onNotify(
        'คัดลอกลิงก์เชิญแล้ว',
        `ส่งรหัสห้อง ${createdCode} ให้เพื่อนเข้าร่วมได้ทันที (สูงสุด 6 คน)`,
        'success',
      )
      setTimeout(() => setCopiedCreateLink(false), 2000)
    }
  }

  const isFirebaseConfigured = Boolean(config.firebase)

  return (
    <div className="min-h-[100dvh] bg-[#090A0D] text-[#F5F7FA]">
      <div className="pt-safe mx-auto flex max-w-4xl flex-col gap-4 px-4 pb-10 sm:gap-5 sm:px-6 sm:py-8">
        {/* Top bar */}
        <header className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <img
              src="./favicon.svg"
              alt="โลโก้ Dissiew"
              className="h-9 w-9 rounded-xl border border-white/10 shadow-lg shadow-[#FF6B1A]/15 sm:h-10 sm:w-10"
            />
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white sm:text-2xl">
                Dissiew
              </h1>
              <p className="text-[11px] text-[#9CA3AF] sm:text-xs">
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
              <span>{isFirebaseConfigured ? 'Firebase RTDB' : 'เชื่อมต่อด่วน'}</span>
            </span>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#161920] px-3 py-1.5 text-xs font-semibold text-[#F5F7FA] transition hover:border-[#FF6B1A]/60 hover:bg-[#1C2029]"
            >
              <Settings className="h-3.5 w-3.5 text-[#FF9F1C]" />
              <span>ตั้งค่า</span>
            </button>
          </div>
        </header>

        {/* Compact Security / In-App Browser Warnings (hidden inside native APK) */}
        <EnvAlerts env={env} />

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
                  onEnterRoom({ roomCode: inviteRoomCode, initialMuted, isPublic: false })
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
            {/* Avatar preview + photo upload */}
            <div className="flex items-center gap-4 sm:flex-col sm:items-center">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="group relative block rounded-3xl border border-white/15 shadow-inner transition hover:border-[#FF6B1A]/70 focus:outline-none"
                  title="แตะเพื่ออัปโหลดรูปโปรไฟล์"
                  aria-label="อัปโหลดรูปโปรไฟล์"
                >
                  <AvatarBadge
                    name={profile.name || 'โปรไฟล์ของคุณ'}
                    emoji={profile.avatarEmoji}
                    color={profile.avatarColor}
                    image={profile.avatarImage}
                    className="h-20 w-20 rounded-3xl"
                    emojiClassName="text-4xl"
                  />
                  <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-xl border border-[#090A0D] bg-[#FF6B1A] text-black shadow-md transition group-hover:scale-105 group-hover:bg-[#FF9F1C]">
                    <Camera className="h-3.5 w-3.5" />
                  </span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarFileChange}
                  className="hidden"
                />
              </div>

              <div className="space-y-1.5 sm:text-center">
                <p className="text-xs font-semibold text-[#D1D5DB]">โปรไฟล์ของคุณ</p>
                <div className="flex flex-wrap items-center gap-1.5 sm:justify-center">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#161920] px-2.5 py-1 text-[11px] font-medium text-[#F5F7FA] transition hover:border-[#FF6B1A]/60 hover:text-[#FF9F1C] disabled:opacity-50"
                  >
                    <Camera className="h-3 w-3" />
                    <span>{uploadingAvatar ? 'กำลังย่อรูป...' : profile.avatarImage ? 'เปลี่ยนรูป' : 'อัปโหลดรูป'}</span>
                  </button>
                  {profile.avatarImage && (
                    <button
                      type="button"
                      onClick={() => onUpdateProfile({ ...profile, avatarImage: undefined })}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20"
                      title="ลบรูปและกลับไปใช้อิโมจิ"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>ลบรูป</span>
                    </button>
                  )}
                </div>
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

        {/* Live Public Rooms Directory */}
        <section className="rounded-3xl border border-white/8 bg-[#111318] p-4 shadow-xl sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Radio className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white sm:text-base">
                  ห้องสาธารณะที่เปิดอยู่
                  {publicRooms.length > 0 && (
                    <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-xs text-emerald-300">
                      {publicRooms.length}
                    </span>
                  )}
                </h2>
                <p className="text-[11px] text-[#9CA3AF]">
                  กดเข้าร่วมได้ทันทีไม่ต้องกรอกรหัส · อัปเดตสดอัตโนมัติ
                </p>
              </div>
            </div>

            {loadingRooms && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF9F1C]" />
                <span>กำลังค้นหา...</span>
              </span>
            )}
          </div>

          <div className="mt-3.5">
            {publicRooms.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#090A0D]/70 px-4 py-5 text-center">
                <p className="text-xs font-medium text-[#9CA3AF]">
                  ยังไม่มีห้องสาธารณะที่เปิดอยู่ในตอนนี้
                </p>
                <p className="mt-1 text-[11px] text-[#6B7280]">
                  สร้างห้องใหม่แบบ <span className="text-[#FF9F1C]">สาธารณะ</span> ด้านล่าง
                  เพื่อให้เพื่อนเห็นและกดเข้ามาได้ทันที
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {publicRooms.map((room) => {
                  const isFull = room.peerCount >= room.maxPeers
                  return (
                    <div
                      key={room.roomCode}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-[#161920] p-3 transition hover:border-[#FF6B1A]/45"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <AvatarBadge
                          name={room.hostName}
                          emoji={room.hostEmoji}
                          color={room.hostColor}
                          image={room.hostAvatarImage}
                          className="h-11 w-11 rounded-2xl border border-white/10"
                          emojiClassName="text-xl"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">{room.roomName}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                            <span className="inline-flex items-center gap-1">
                              <Users className="h-3 w-3 text-emerald-400" />
                              {room.peerCount}/{room.maxPeers} คน
                            </span>
                            {room.hasScreenShare && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-[#FF6B1A]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF9F1C]">
                                <MonitorUp className="h-2.5 w-2.5" />
                                แชร์จออยู่
                              </span>
                            )}
                            <span className="font-mono text-[10px] text-[#6B7280]">
                              #{room.roomCode}
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isFull}
                        onClick={() => handleJoinPublicRoom(room)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#FF6B1A] px-3.5 py-2 text-xs font-bold text-black shadow-md shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-[#6B7280] active:scale-95"
                      >
                        <span>{isFull ? 'เต็ม' : 'เข้าห้อง'}</span>
                        {!isFull && <ArrowRight className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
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

              {/* Room name input */}
              <div>
                <label
                  htmlFor="room-name-input"
                  className="mb-1 block text-[11px] font-medium text-[#9CA3AF]"
                >
                  ชื่อห้อง (ไม่บังคับ)
                </label>
                <input
                  id="room-name-input"
                  type="text"
                  maxLength={32}
                  value={roomNameInput}
                  onChange={(e) => setRoomNameInput(e.target.value)}
                  placeholder="เช่น ห้องคุยเล่น, ดูหนัง, เล่นเกม..."
                  className="h-10 w-full rounded-xl border border-white/10 bg-[#090A0D] px-3 text-xs text-white placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
                />
              </div>

              {/* Public vs Private toggle */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/8 bg-[#090A0D] p-1">
                <button
                  type="button"
                  onClick={() => setCreateAsPublic(true)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                    createAsPublic
                      ? 'bg-[#FF6B1A] text-black shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>สาธารณะ</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreateAsPublic(false)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                    !createAsPublic
                      ? 'bg-[#262B36] text-white shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>ส่วนตัว</span>
                </button>
              </div>

              <p className="text-[11px] leading-relaxed text-[#9CA3AF]">
                {createAsPublic
                  ? 'แสดงห้องบนหน้าแรกให้ทุกคนเห็นและกดเข้าได้ทันที (เปลี่ยนเป็นส่วนตัวทีหลังได้)'
                  : 'ซ่อนจากหน้าแรก เข้าได้เฉพาะคนที่มีรหัสห้องหรือลิงก์เชิญ'}
              </p>

              {/* Generated 6-char room code + Copy Invite Link */}
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#090A0D] px-3.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-[#6B7280]">รหัส</span>
                  <span className="font-mono text-base font-bold tracking-[0.2em] text-[#FF9F1C]">
                    {createdCode}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCreatedCode(generateRoomCode())}
                    className="rounded-lg p-1.5 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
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
              <span>{createAsPublic ? 'สร้างห้องสาธารณะ' : 'สร้างห้องส่วนตัว'}</span>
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
                <h2 className="text-base font-bold text-white">เข้าห้องด้วยรหัส</h2>
              </div>

              <p className="text-xs leading-relaxed text-[#9CA3AF]">
                สำหรับเข้าห้องส่วนตัว — กรอกรหัสห้อง 6 หลัก หรือวางลิงก์คำเชิญจากเพื่อน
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
