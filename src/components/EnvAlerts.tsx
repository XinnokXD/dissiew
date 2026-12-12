import { Check, Copy, ExternalLink, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import type { EnvironmentCapabilities } from '../utils/environment'
import { copyToClipboard } from '../utils/roomCode'

interface EnvAlertsProps {
  env: EnvironmentCapabilities
  compact?: boolean
}

export function EnvAlerts({ env, compact = false }: EnvAlertsProps) {
  const [copiedUrl, setCopiedUrl] = useState(false)

  if (env.isSecureContext && !env.isInAppBrowser) {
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
    <div className="space-y-2.5">
      {!env.isSecureContext && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs sm:text-sm"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="space-y-1">
              <p className="font-semibold text-rose-200">
                ต้องเปิดผ่าน HTTPS · HTTPS Required for Mic &amp; Screen Share
              </p>
              <p className="leading-relaxed text-rose-200/85">
                เบราว์เซอร์มือถือบล็อกการใช้ไมโครโฟนและการแชร์หน้าจอ (
                <code className="rounded bg-black/30 px-1 py-0.5 font-mono text-[11px]">
                  getDisplayMedia
                </code>
                ) บน HTTP ธรรมดา กรุณา Deploy ผ่าน HTTPS (เช่น Vercel/Cloudflare) หรือเข้าผ่าน{' '}
                <code className="rounded bg-black/30 px-1 py-0.5 font-mono text-[11px]">
                  localhost
                </code>
              </p>
              {!compact && (
                <p className="text-[11px] text-rose-200/70">
                  Mobile browsers block microphone and screen capture on insecure HTTP origins.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {env.isInAppBrowser && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FF9F1C]/40 bg-[#FF6B1A]/10 p-3.5 text-xs sm:text-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9F1C]" />
              <div className="space-y-1">
                <p className="font-semibold text-[#FFE0C2]">
                  ตรวจพบเบราว์เซอร์ภายในแอป ({env.inAppBrowserName}) · In-App Browser Detected
                </p>
                <p className="leading-relaxed text-[#F5D0B0]/90">
                  เบราว์เซอร์ใน {env.inAppBrowserName} ไม่รองรับการแชร์หน้าจอและอาจตัดเสียงเมื่อสลับแอป
                  กรุณาเปิดลิงก์นี้ใน <span className="font-semibold text-white">Chrome</span> หรือ{' '}
                  <span className="font-semibold text-white">Safari</span> แทน
                </p>
                {!compact && (
                  <p className="text-[11px] text-[#F5D0B0]/70">
                    {env.inAppBrowserName} blocks WebRTC screen sharing — copy the link and open in
                    Chrome or Safari.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyCurrentLink}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#FF6B1A] px-3.5 py-2 text-xs font-semibold text-black shadow-lg shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C] active:scale-[0.98]"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>คัดลอกแล้ว!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>คัดลอกลิงก์ไปเปิดใน Chrome/Safari</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
