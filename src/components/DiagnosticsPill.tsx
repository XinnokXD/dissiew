import { Activity, ChevronDown, RefreshCw, ShieldCheck, Wifi } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RoomDiagnostics } from '../types'

interface DiagnosticsPillProps {
  diagnostics: RoomDiagnostics
  onRestartIce: () => void
}

function formatBitrate(kbps: number): string {
  if (kbps >= 1000) {
    return `${(kbps / 1000).toFixed(1)} Mbps`
  }
  return `${kbps} kbps`
}

export function DiagnosticsPill({ diagnostics, onRestartIce }: DiagnosticsPillProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  const statusMeta = (() => {
    switch (diagnostics.overallStatus) {
      case 'connected':
        return {
          label: 'เชื่อมต่อแล้ว',
          dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]',
          textClass: 'text-emerald-300',
        }
      case 'relayed':
        return {
          label: 'ผ่าน TURN',
          dotClass: 'bg-[#FF9F1C] shadow-[0_0_8px_rgba(255,159,28,0.7)]',
          textClass: 'text-[#FFD18C]',
        }
      case 'checking':
        return {
          label: 'กำลังเชื่อมต่อ ICE',
          dotClass: 'bg-amber-400 animate-pulse',
          textClass: 'text-amber-300',
        }
      case 'failed':
        return {
          label: 'เชื่อมต่อล้มเหลว',
          dotClass: 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]',
          textClass: 'text-rose-300',
        }
      default:
        return {
          label: 'พร้อมใช้งาน',
          dotClass: 'bg-[#6B7280]',
          textClass: 'text-[#9CA3AF]',
        }
    }
  })()

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#161920]/90 px-2.5 py-1.5 text-xs transition hover:border-white/20 hover:bg-[#1C2029]"
        title="ตรวจสอบสถานะการเชื่อมต่อ"
      >
        <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
        <span className={`font-medium ${statusMeta.textClass}`}>{statusMeta.label}</span>

        {(diagnostics.totalBitrateKbps > 0 || diagnostics.activeResolution) && (
          <span className="hidden items-center gap-1.5 border-l border-white/10 pl-2 font-mono text-[11px] text-[#9CA3AF] sm:inline-flex">
            {diagnostics.totalBitrateKbps > 0 && (
              <span>{formatBitrate(diagnostics.totalBitrateKbps)}</span>
            )}
            {diagnostics.activeResolution && (
              <span>
                {diagnostics.activeResolution}
                {diagnostics.activeFps ? `@${diagnostics.activeFps}` : ''}
              </span>
            )}
          </span>
        )}
        <ChevronDown className="h-3 w-3 text-[#6B7280]" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[92vw] rounded-2xl border border-white/10 bg-[#111318]/95 p-3.5 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/8 pb-2.5">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#FF6B1A]" />
              <span className="text-xs font-semibold tracking-wide text-[#F5F7FA]">
                สถานะการเชื่อมต่อ WebRTC
              </span>
            </div>
            <button
              type="button"
              onClick={onRestartIce}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-[#F5F7FA] transition hover:border-[#FF6B1A]/50 hover:text-[#FF9F1C]"
            >
              <RefreshCw className="h-3 w-3" />
              รีสตาร์ท ICE
            </button>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-white/6 bg-[#161920] p-2">
              <p className="text-[10px] text-[#6B7280]">บิตเรตรวม</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#F5F7FA]">
                {formatBitrate(diagnostics.totalBitrateKbps)}
              </p>
            </div>
            <div className="rounded-xl border border-white/6 bg-[#161920] p-2">
              <p className="text-[10px] text-[#6B7280]">ความหน่วง RTT</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#F5F7FA]">
                {diagnostics.rttMs !== null ? `${diagnostics.rttMs} ms` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-white/6 bg-[#161920] p-2">
              <p className="text-[10px] text-[#6B7280]">วิดีโอ</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#F5F7FA]">
                {diagnostics.activeResolution || 'เฉพาะเสียง'}
              </p>
              {diagnostics.activeFps !== null && (
                <p className="font-mono text-[10px] font-semibold text-[#FF9F1C]">
                  {diagnostics.activeFps} fps
                </p>
              )}
            </div>
          </div>

          {diagnostics.bitrateThrottled && (
            <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-[#FF9F1C]/30 bg-[#FF6B1A]/10 px-2.5 py-1.5 text-[11px] text-[#FFD18C]">
              <Wifi className="h-3.5 w-3.5 shrink-0" />
              <span>ปรับลดบิตเรตอัตโนมัติเพื่อความลื่นไหลเมื่อเน็ตช้า</span>
            </div>
          )}

          <div className="mt-3 space-y-2">
            {diagnostics.peers.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/6 bg-[#161920] px-3 py-2.5 text-xs text-[#9CA3AF]">
                <ShieldCheck className="h-4 w-4 text-[#FF6B1A]" />
                <span>รอเพื่อนเข้าร่วมห้องเพื่อเริ่มเชื่อมต่อ WebRTC</span>
              </div>
            ) : (
              diagnostics.peers.map((peer) => (
                <div
                  key={peer.peerId}
                  className="rounded-xl border border-white/6 bg-[#161920] px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[#F5F7FA]">{peer.peerName}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {peer.videoCodec && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-300">
                          {peer.videoCodec}
                        </span>
                      )}
                      <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#FF9F1C]">
                        {peer.candidateType}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono text-[11px] text-[#9CA3AF]">
                    <span>
                      ICE: {peer.iceState}
                      {peer.fps !== null ? ` · ${peer.fps}fps` : ''}
                    </span>
                    <span>
                      {peer.videoBitrateKbps + peer.audioBitrateKbps} kbps
                      {peer.rttMs !== null ? ` · ${peer.rttMs}ms` : ''}
                      {peer.packetLossPct !== null ? ` · สูญหาย ${peer.packetLossPct}%` : ''}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
