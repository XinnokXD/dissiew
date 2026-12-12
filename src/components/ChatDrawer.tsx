import { Send, Smile, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import type { ChatMessage } from '../types'
import { AvatarBadge } from './AvatarBadge'

interface ChatDrawerProps {
  isOpen: boolean
  messages: ChatMessage[]
  localPeerId: string
  onClose: () => void
  onSendMessage: (text: string) => Promise<void>
}

const QUICK_EMOJIS = ['👍', '🔥', '😂', '❤️', '👀', '🎉', '🚀', '🙌']
const URL_REGEX = /(https?:\/\/[^\s<>"']+)/g

function renderRichMessage(text: string) {
  const parts = text.split(URL_REGEX)
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all font-medium text-[#FF9F1C] underline decoration-[#FF6B1A]/60 underline-offset-2 hover:text-white"
        >
          {part}
        </a>
      )
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function ChatDrawer({
  isOpen,
  messages,
  localPeerId,
  onClose,
  onSendMessage,
}: ChatDrawerProps) {
  const [draft, setDraft] = useState('')
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (isOpen) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [isOpen, messages.length])

  if (!isOpen) return null

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = draft.trim()
    if (!trimmed || sending) return
    setSending(true)
    try {
      await onSendMessage(trimmed)
      setDraft('')
      setShowEmojiPicker(false)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-xs">
      <div className="flex h-full w-full flex-col border-l border-white/10 bg-[#111318] shadow-2xl sm:max-w-md">
        {/* Header */}
        <div className="pt-safe flex items-center justify-between border-b border-white/8 px-4 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-[#F5F7FA]">แชทในห้อง</h2>
            <p className="text-[11px] text-[#9CA3AF]">
              ส่งลิงก์และอิโมจิแบบเรียลไทม์
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            aria-label="ปิดแชท"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Messages */}
        <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-[#9CA3AF]">ยังไม่มีข้อความ</p>
              <p className="mt-1 text-xs text-[#6B7280]">
                ส่งข้อความ วางลิงก์ หรืออิโมจิทักทายเพื่อนในห้องได้เลย
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.senderId === localPeerId
              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 ${isMine ? 'flex-row-reverse' : ''}`}
                >
                  <AvatarBadge
                    name={msg.senderName}
                    emoji={msg.senderEmoji}
                    color={msg.senderColor}
                    image={msg.senderAvatarImage}
                    className="h-8 w-8 rounded-xl"
                    emojiClassName="text-sm"
                  />
                  <div className={`max-w-[78%] space-y-1 ${isMine ? 'items-end text-right' : ''}`}>
                    <div
                      className={`flex items-center gap-2 text-[11px] ${
                        isMine ? 'justify-end' : ''
                      }`}
                    >
                      <span className="font-semibold text-[#D1D5DB]">{msg.senderName}</span>
                      <span className="font-mono text-[10px] text-[#6B7280]">
                        {formatTime(msg.ts)}
                      </span>
                    </div>
                    <div
                      className={`inline-block rounded-2xl px-3.5 py-2 text-left text-xs leading-relaxed sm:text-sm ${
                        isMine
                          ? 'bg-[#FF6B1A]/18 text-[#F5F7FA] border border-[#FF6B1A]/35'
                          : 'bg-[#161920] text-[#E5E7EB] border border-white/8'
                      }`}
                    >
                      <p className="whitespace-pre-wrap break-words">{renderRichMessage(msg.text)}</p>
                    </div>
                  </div>
                </div>
              )
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Quick Emoji Strip */}
        {showEmojiPicker && (
          <div className="flex flex-wrap gap-1.5 border-t border-white/8 bg-[#161920] px-4 py-2.5">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => setDraft((d) => `${d}${emoji}`)}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#090A0D] text-lg transition hover:scale-110 hover:bg-white/10"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="pb-safe flex items-center gap-2 border-t border-white/8 bg-[#0E1015] px-3 py-3"
        >
          <button
            type="button"
            onClick={() => setShowEmojiPicker((v) => !v)}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              showEmojiPicker
                ? 'border-[#FF6B1A] bg-[#FF6B1A]/15 text-[#FF9F1C]'
                : 'border-white/10 bg-[#161920] text-[#9CA3AF] hover:text-white'
            }`}
            aria-label="เลือกอิโมจิ"
          >
            <Smile className="h-4 w-4" />
          </button>

          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="พิมพ์ข้อความ หรือวางลิงก์ https:// ..."
            className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-[#161920] px-3 text-xs text-[#F5F7FA] placeholder-[#6B7280] focus:border-[#FF6B1A] focus:outline-none sm:text-sm"
          />

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF6B1A] text-black transition hover:bg-[#FF9F1C] disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="ส่งข้อความ"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  )
}
