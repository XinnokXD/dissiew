import { Volume2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

interface RemoteTrackAudioProps {
  track: MediaStreamTrack
  volume: number
  deafened: boolean
  sinkId: string
  onAutoplayBlocked: () => void
}

/**
 * HTML <audio> elements only render the first audio track of a MediaStream.
 * Rendering one <audio> element per remote MediaStreamTrack guarantees that
 * BOTH microphone voice AND screen-share system audio play simultaneously.
 */
function RemoteTrackAudio({
  track,
  volume,
  deafened,
  sinkId,
  onAutoplayBlocked,
}: RemoteTrackAudioProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const onBlockedRef = useRef(onAutoplayBlocked)
  onBlockedRef.current = onAutoplayBlocked

  const singleTrackStream = useMemo(() => new MediaStream([track]), [track])

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.srcObject = singleTrackStream
    el.play().catch(() => {
      onBlockedRef.current()
    })
    return () => {
      el.srcObject = null
    }
  }, [singleTrackStream])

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
  screenAudioStreams: Map<string, MediaStream>
  volume: number
  streamVolume: number
  watchingLive: boolean
  activeScreenPeerId: string | null
  deafened: boolean
  sinkId: string
  onResumeAudioContext: () => Promise<void>
}

export function RemoteAudioPool({
  audioStreams,
  screenAudioStreams,
  volume,
  streamVolume,
  watchingLive,
  activeScreenPeerId,
  deafened,
  sinkId,
  onResumeAudioContext,
}: RemoteAudioPoolProps) {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const handleAutoplayBlocked = useCallback(() => {
    setAutoplayBlocked(true)
  }, [])

  const handleEnableAudio = async () => {
    await onResumeAudioContext()
    const audioEls = Array.from(document.querySelectorAll('audio'))
    await Promise.all(audioEls.map((el) => el.play().catch(() => undefined)))
    setAutoplayBlocked(false)
  }

  const audioTrackItems: {
    key: string
    track: MediaStreamTrack
    targetVolume: number
    targetMuted: boolean
  }[] = []

  // Voice chat tracks (always audible unless deafened)
  for (const [peerId, stream] of audioStreams.entries()) {
    for (const track of stream.getAudioTracks()) {
      if (track.readyState === 'live') {
        audioTrackItems.push({
          key: `voice:${peerId}:${track.id}`,
          track,
          targetVolume: volume,
          targetMuted: deafened,
        })
      }
    }
  }

  // Screen-share / live stream audio tracks (controlled by streamVolume & watchingLive)
  for (const [peerId, stream] of screenAudioStreams.entries()) {
    const isWatchedStream =
      watchingLive && (activeScreenPeerId === null || activeScreenPeerId === peerId)
    for (const track of stream.getAudioTracks()) {
      if (track.readyState === 'live') {
        audioTrackItems.push({
          key: `screen:${peerId}:${track.id}`,
          track,
          targetVolume: streamVolume,
          targetMuted: deafened || !isWatchedStream || streamVolume <= 0,
        })
      }
    }
  }

  return (
    <>
      {audioTrackItems.map(({ key, track, targetVolume, targetMuted }) => (
        <RemoteTrackAudio
          key={key}
          track={track}
          volume={targetVolume}
          deafened={targetMuted}
          sinkId={sinkId}
          onAutoplayBlocked={handleAutoplayBlocked}
        />
      ))}

      {autoplayBlocked && audioTrackItems.length > 0 && (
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
