import { Mic, MicOff, MonitorUp } from 'lucide-react'
import type { AudioLevelInfo, PeerInfo } from '../types'
import { AvatarBadge } from './AvatarBadge'

interface ParticipantStripProps {
  peers: PeerInfo[]
  localPeerId: string
  audioLevels: Record<string, AudioLevelInfo>
  activeScreenPeerId: string | null
  onSelectScreenPeer: (peerId: string) => void
}

export function ParticipantStrip({
  peers,
  localPeerId,
  audioLevels,
  activeScreenPeerId,
  onSelectScreenPeer,
}: ParticipantStripProps) {
  return (
    <div className="w-full overflow-x-auto no-scrollbar px-3 py-2 sm:px-4">
      <div className="flex snap-x items-center gap-2.5">
        {peers.map((peer) => {
          const isLocal = peer.id === localPeerId
          const levelInfo = audioLevels[peer.id]
          const isSpeaking = !peer.micMuted && Boolean(levelInfo?.speaking)
          const level = !peer.micMuted ? (levelInfo?.level ?? 0) : 0
          const isWatchingStream = peer.isSharingScreen && activeScreenPeerId === peer.id

          return (
            <div
              key={peer.id}
              className={`flex shrink-0 snap-start items-center gap-2.5 rounded-2xl border px-3 py-2 transition ${
                isSpeaking
                  ? 'border-[#FF6B1A]/75 bg-[#1C2029] shadow-[0_0_20px_-6px_rgba(255,107,26,0.55)]'
                  : 'border-white/8 bg-[#111318]/90'
              }`}
            >
              {/* Avatar with speaking ring */}
              <div className="relative">
                <AvatarBadge
                  name={peer.name}
                  emoji={peer.avatarEmoji}
                  color={peer.avatarColor}
                  image={peer.avatarImage}
                  className={`h-9 w-9 rounded-xl transition ${
                    isSpeaking ? 'speaking-pulse ring-2 ring-[#FF6B1A]' : 'ring-1 ring-white/10'
                  }`}
                  emojiClassName="text-lg"
                />
                <span
                  className={`absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-[#090A0D] ${
                    peer.micMuted
                      ? 'bg-rose-500/90 text-white'
                      : isSpeaking
                        ? 'bg-[#FF6B1A] text-black'
                        : 'bg-emerald-500/90 text-black'
                  }`}
                >
                  {peer.micMuted ? (
                    <MicOff className="h-2.5 w-2.5" />
                  ) : (
                    <Mic className="h-2.5 w-2.5" />
                  )}
                </span>
              </div>

              {/* Name & badges */}
              <div className="min-w-0 max-w-36">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-[#F5F7FA]">
                    {peer.name}
                  </span>
                  {isLocal && (
                    <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-[#9CA3AF]">
                      คุณ
                    </span>
                  )}
                </div>

                <div className="mt-1 flex items-center gap-1.5">
                  {peer.isSharingScreen ? (
                    <button
                      type="button"
                      onClick={() => onSelectScreenPeer(peer.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                        isWatchingStream
                          ? 'bg-[#FF6B1A] text-black'
                          : 'bg-[#FF6B1A]/18 text-[#FF9F1C] hover:bg-[#FF6B1A]/30'
                      }`}
                    >
                      <MonitorUp className="h-2.5 w-2.5" />
                      <span>กำลังแชร์</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <div className="flex h-2.5 items-end gap-0.5">
                        {[0.35, 0.7, 0.5].map((scale, idx) => (
                          <span
                            key={idx}
                            className={`w-0.5 rounded-full transition-all duration-100 ${
                              isSpeaking ? 'bg-[#FF9F1C]' : 'bg-white/15'
                            }`}
                            style={{
                              height: isSpeaking
                                ? `${Math.max(3, Math.round((4 + level * 7) * scale))}px`
                                : '3px',
                            }}
                          />
                        ))}
                      </div>
                      <span className="text-[10px] text-[#6B7280]">
                        {peer.micMuted ? 'ปิดไมค์' : isSpeaking ? 'กำลังพูด' : 'กำลังฟัง'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
