import { Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

interface RemoteAudioElementProps {
  peerId: string
  stream: MediaStream
  volume: number
  deafened: boolean
  sinkId: string
  onAutoplayBlocked: () => void
}

function RemoteAudioElement({
  stream,
  volume,
  deafened,
  sinkId,
  onAutoplayBlocked,
}: RemoteAudioElementProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.srcObject = stream
    el.play().catch(() => {
      onAutoplayBlocked()
    })
  }, [stream, onAutoplayBlocked])

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.volume = deafened ? 0 : Math.min(1, Math.max(0, volume))
    el.muted = deafened
  }, [volume, deafened])

  useEffect(() => {
    const el = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null
    if (!el || !sinkId || typeof el.setSinkId !== 'function') return
    el.setSinkId(sinkId).catch(() => undefined)
  }, [sinkId])

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />
}

interface RemoteAudioPoolProps {
  audioStreams: Map<string, MediaStream>
  volume: number
  deafened: boolean
  sinkId: string
  onResumeAudioContext: () => Promise<void>
}

export function RemoteAudioPool({
  audioStreams,
  volume,
  deafened,
  sinkId,
  onResumeAudioContext,
}: RemoteAudioPoolProps) {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)

  const handleEnableAudio = async () => {
    await onResumeAudioContext()
    const audioEls = Array.from(document.querySelectorAll('audio'))
    await Promise.all(audioEls.map((el) => el.play().catch(() => undefined)))
    setAutoplayBlocked(false)
  }

  const entries = Array.from(audioStreams.entries())

  return (
    <>
      {entries.map(([peerId, stream]) => (
        <RemoteAudioElement
          key={peerId}
          peerId={peerId}
          stream={stream}
          volume={volume}
          deafened={deafened}
          sinkId={sinkId}
          onAutoplayBlocked={() => setAutoplayBlocked(true)}
        />
      ))}

      {autoplayBlocked && entries.length > 0 && (
        <div className="mx-auto mb-2 flex max-w-md items-center justify-between gap-3 rounded-xl border border-[#FF9F1C]/40 bg-[#FF6B1A]/15 px-3.5 py-2 text-xs">
          <span className="text-[#FFE0C2]">
            เบราว์เซอร์หยุดเสียงชั่วคราว · แตะเพื่อเปิดเสียงห้องสนทนา
          </span>
          <button
            type="button"
            onClick={handleEnableAudio}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#FF6B1A] px-2.5 py-1.5 font-semibold text-black hover:bg-[#FF9F1C]"
          >
            <Volume2 className="h-3.5 w-3.5" />
            เปิดเสียง
          </button>
        </div>
      )}
    </>
  )
}
