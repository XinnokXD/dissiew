import { Check, Copy, ExternalLink, ShieldAlert, X } from 'lucide-react'
import { useState } from 'react'
import type { EnvironmentCapabilities } from '../utils/environment'
import { copyToClipboard } from '../utils/roomCode'

interface EnvAlertsProps {
  env: EnvironmentCapabilities
  compact?: boolean
}

export function EnvAlerts({ env }: EnvAlertsProps) {
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  if (dismissed || (env.isSecureContext && !env.isInAppBrowser)) {
    return null
  }

  const handleCopyCurrentLink = async () => {
    const ok = await copyToClipboard(window.location.href)
    if (ok) {
      setCopiedUrl(true)
      setTimeout(() => setCopiedUrl(false), 2500)
    }
  }

  return (
    <div className="space-y-2">
      {!env.isSecureContext && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <p className="leading-relaxed text-rose-200/90">
              <span className="font-semibold text-rose-100">ต้องเปิดผ่าน HTTPS:</span>{' '}
              เบราว์เซอร์มือถือบล็อกไมค์และแชร์จอบน HTTP ธรรมดา
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="rounded-lg p-1 text-rose-300/70 hover:bg-white/5 hover:text-white"
            aria-label="ปิดการแจ้งเตือน"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {env.isInAppBrowser && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#FF9F1C]/35 bg-[#FF6B1A]/10 px-3 py-2.5 text-xs"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ExternalLink className="h-4 w-4 shrink-0 text-[#FF9F1C]" />
            <p className="truncate text-[#FFE0C2]">
              เปิดผ่าน {env.inAppBrowserName} — แนะนำให้เปิดใน Chrome/Safari
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyCurrentLink}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#FF6B1A] px-2.5 py-1.5 text-[11px] font-bold text-black hover:bg-[#FF9F1C]"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-3 w-3" />
                  <span>คัดลอกแล้ว</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>คัดลอกลิงก์</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="rounded-lg p-1 text-[#FFE0C2]/70 hover:bg-white/5 hover:text-white"
              aria-label="ปิดการแจ้งเตือน"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
