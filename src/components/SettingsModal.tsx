import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Server,
  Shield,
  X,
  XCircle,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { testFirebaseConnection } from '../services/signaling/FirebaseSignaling'
import type { AppConfig } from '../types'
import {
  clearLocalConfig,
  parseFirebaseConfigInput,
  parseTurnInput,
  resetConfigToLocalDemo,
  saveConfig,
} from '../utils/config'
import { copyToClipboard } from '../utils/roomCode'

interface SettingsModalProps {
  isOpen: boolean
  config: AppConfig
  onClose: () => void
  onSaveConfig: (next: AppConfig) => void
}

const RTDB_RULES_TEMPLATE = `{
  "rules": {
    "rooms": {
      "$roomId": {
        ".read": true,
        ".write": true
      }
    },
    "publicRooms": {
      ".read": true,
      "$roomId": {
        ".write": true
      }
    }
  }
}`

export function SettingsModal({
  isOpen,
  config,
  onClose,
  onSaveConfig,
}: SettingsModalProps) {
  const [firebaseRaw, setFirebaseRaw] = useState<string>(() =>
    config.firebase ? JSON.stringify(config.firebase, null, 2) : '',
  )
  const [turnUrlsRaw, setTurnUrlsRaw] = useState<string>(() =>
    config.turn ? config.turn.urls.join('\n') : '',
  )
  const [turnUsername, setTurnUsername] = useState<string>(() => config.turn?.username ?? '')
  const [turnCredential, setTurnCredential] = useState<string>(() => config.turn?.credential ?? '')
  const [showCredential, setShowCredential] = useState(false)
  const [showRules, setShowRules] = useState(false)
  const [copiedRules, setCopiedRules] = useState(false)

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    message: string
    warning?: boolean
  } | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const parsedFirebase = useMemo(() => parseFirebaseConfigInput(firebaseRaw), [firebaseRaw])

  if (!isOpen) return null

  const handleTurnUrlsChange = (val: string) => {
    setTurnUrlsRaw(val)
    const parsed = parseTurnInput(val, turnUsername, turnCredential)
    if (parsed.extractedCreds) {
      if (!turnUsername && parsed.extractedCreds.username) {
        setTurnUsername(parsed.extractedCreds.username)
      }
      if (!turnCredential && parsed.extractedCreds.credential) {
        setTurnCredential(parsed.extractedCreds.credential)
      }
    }
  }

  const handleTestFirebase = async () => {
    setTestResult(null)
    if (parsedFirebase.error || !parsedFirebase.config) {
      setTestResult({
        ok: false,
        message: parsedFirebase.error || 'กรุณาวาง Firebase Config ให้ถูกต้องก่อนทดสอบ',
      })
      return
    }
    setTesting(true)
    const res = await testFirebaseConnection(parsedFirebase.config)
    setTesting(false)
    if (res.ok) {
      setTestResult({
        ok: true,
        warning: Boolean(res.warning),
        message:
          res.warning ||
          `เชื่อมต่อโปรเจกต์ "${parsedFirebase.config.projectId}" สำเร็จแล้ว`,
      })
    } else {
      setTestResult({
        ok: false,
        message: res.error || 'ไม่สามารถเชื่อมต่อ Firebase Realtime Database ได้',
      })
    }
  }

  const handleSave = () => {
    setFormError(null)
    if (firebaseRaw.trim() && (parsedFirebase.error || !parsedFirebase.config)) {
      setFormError(parsedFirebase.error || 'การตั้งค่า Firebase ไม่ถูกต้อง')
      return
    }

    const parsedTurn = parseTurnInput(turnUrlsRaw, turnUsername, turnCredential)
    if (turnUrlsRaw.trim() && parsedTurn.error) {
      setFormError(parsedTurn.error)
      return
    }

    const next: AppConfig = {
      firebase: parsedFirebase.config,
      turn: parsedTurn.turn,
      useLocalDemoFallback: parsedFirebase.config === null,
    }
    saveConfig(next)
    onSaveConfig(next)
    onClose()
  }

  const handleResetEnv = () => {
    const next = clearLocalConfig()
    setFirebaseRaw(next.firebase ? JSON.stringify(next.firebase, null, 2) : '')
    setTurnUrlsRaw(next.turn ? next.turn.urls.join('\n') : '')
    setTurnUsername(next.turn?.username ?? '')
    setTurnCredential(next.turn?.credential ?? '')
    setTestResult(null)
    setFormError(null)
    onSaveConfig(next)
  }

  const handleUseLocalDemo = () => {
    const next = resetConfigToLocalDemo()
    setFirebaseRaw('')
    setTestResult(null)
    setFormError(null)
    onSaveConfig(next)
    onClose()
  }

  const handleCopyRules = async () => {
    const ok = await copyToClipboard(RTDB_RULES_TEMPLATE)
    if (ok) {
      setCopiedRules(true)
      setTimeout(() => setCopiedRules(false), 2000)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#111318] shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF6B1A]/15 text-[#FF6B1A]">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <h2 id="settings-modal-title" className="text-base font-bold text-[#F5F7FA]">
                ตั้งค่าเซิร์ฟเวอร์ / API
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                บันทึกใน localStorage ของเครื่อง · ใช้ค่า Env เป็นค่าสำรองอัตโนมัติ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            aria-label="ปิดหน้าต่างตั้งค่า"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Firebase Section */}
          <section className="space-y-3 rounded-2xl border border-white/8 bg-[#161920] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#F5F7FA]">
                  1. ค่าตั้งค่า Firebase Realtime Database
                </h3>
              </div>
              {parsedFirebase.config ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {parsedFirebase.config.projectId}
                </span>
              ) : (
                <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-[#9CA3AF]">
                  ไม่บังคับ (ว่างไว้ = ใช้โหมดเชื่อมต่อด่วนข้ามเครื่อง)
                </span>
              )}
            </div>

            <p className="text-xs leading-relaxed text-[#9CA3AF]">
              วางไฟล์ JSON หรือโค้ด{' '}
              <code className="rounded bg-black/40 px-1 py-0.5 font-mono text-[11px] text-[#FF9F1C]">
                const firebaseConfig = &#123; ... &#125;
              </code>{' '}
              จาก Firebase Console (ต้องมีค่า{' '}
              <code className="font-mono text-[11px] text-[#F5F7FA]">databaseURL</code>)
            </p>

            <textarea
              value={firebaseRaw}
              onChange={(e) => {
                setFirebaseRaw(e.target.value)
                setTestResult(null)
              }}
              rows={6}
              spellCheck={false}
              placeholder={`{\n  "apiKey": "AIzaSy...",\n  "databaseURL": "https://your-app-default-rtdb.firebaseio.com",\n  "projectId": "your-app"\n}`}
              className="w-full rounded-xl border border-white/10 bg-[#090A0D] p-3 font-mono text-xs text-[#F5F7FA] placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
            />

            {firebaseRaw.trim() && parsedFirebase.error && (
              <p className="flex items-start gap-1.5 text-xs text-rose-400">
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{parsedFirebase.error}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleTestFirebase}
                disabled={testing || !parsedFirebase.config}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#1C2029] px-3 py-1.5 text-xs font-medium text-[#F5F7FA] transition hover:border-[#FF6B1A]/60 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF6B1A]" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#FF6B1A]" />
                )}
                <span>ทดสอบการเชื่อมต่อ</span>
              </button>

              <button
                type="button"
                onClick={() => setShowRules((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9CA3AF] hover:text-[#FF9F1C]"
              >
                <span>ดูตัวอย่าง RTDB Rules</span>
                {showRules ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {testResult && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs ${
                  testResult.ok
                    ? testResult.warning
                      ? 'border-[#FF9F1C]/40 bg-[#FF6B1A]/10 text-[#FFD18C]'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                }`}
              >
                {testResult.message}
              </div>
            )}

            {showRules && (
              <div className="space-y-2 rounded-xl border border-white/8 bg-[#090A0D] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#9CA3AF]">
                    Firebase Realtime Database Rules
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyRules}
                    className="inline-flex items-center gap-1 rounded-md bg-white/5 px-2 py-1 text-[11px] text-[#F5F7FA] hover:bg-white/10"
                  >
                    {copiedRules ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>คัดลอก Rules</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[#D1D5DB]">
                  {RTDB_RULES_TEMPLATE}
                </pre>
              </div>
            )}
          </section>

          {/* STUN / TURN Section */}
          <section className="space-y-3 rounded-2xl border border-white/8 bg-[#161920] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#FF9F1C]" />
                <h3 className="text-sm font-semibold text-[#F5F7FA]">
                  2. เซิร์ฟเวอร์ STUN / TURN (ช่วยทะลุ NAT บน 4G/5G)
                </h3>
              </div>
              <span className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-[10px] text-[#9CA3AF]">
                มี Google STUN ในตัว
              </span>
            </div>

            <div className="rounded-xl border border-white/6 bg-[#090A0D] px-3 py-2 font-mono text-[11px] text-[#9CA3AF]">
              STUN เริ่มต้น: stun:stun.l.google.com:19302, stun:stun1.l.google.com:19302
            </div>

            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="turn-urls-input"
                  className="mb-1 block text-xs font-medium text-[#D1D5DB]"
                >
                  URL ของ TURN Server (ไม่บังคับ — รองรับลิงก์หรือ JSON Array จาก Metered.ca)
                </label>
                <textarea
                  id="turn-urls-input"
                  value={turnUrlsRaw}
                  onChange={(e) => handleTurnUrlsChange(e.target.value)}
                  rows={3}
                  spellCheck={false}
                  placeholder={`turn:global.relay.metered.ca:80\nturns:global.relay.metered.ca:443?transport=tcp`}
                  className="w-full rounded-xl border border-white/10 bg-[#090A0D] p-2.5 font-mono text-xs text-[#F5F7FA] placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="turn-username-input"
                    className="mb-1 block text-xs font-medium text-[#D1D5DB]"
                  >
                    TURN Username
                  </label>
                  <input
                    id="turn-username-input"
                    type="text"
                    value={turnUsername}
                    onChange={(e) => setTurnUsername(e.target.value)}
                    placeholder="username"
                    className="w-full rounded-xl border border-white/10 bg-[#090A0D] px-3 py-2 font-mono text-xs text-[#F5F7FA] placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="turn-credential-input"
                    className="mb-1 block text-xs font-medium text-[#D1D5DB]"
                  >
                    TURN Credential
                  </label>
                  <div className="relative">
                    <input
                      id="turn-credential-input"
                      type={showCredential ? 'text' : 'password'}
                      value={turnCredential}
                      onChange={(e) => setTurnCredential(e.target.value)}
                      placeholder="credential"
                      className="w-full rounded-xl border border-white/10 bg-[#090A0D] py-2 pl-3 pr-9 font-mono text-xs text-[#F5F7FA] placeholder-[#4B5563] focus:border-[#FF6B1A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCredential((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-white"
                      aria-label={showCredential ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                    >
                      {showCredential ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-[#6B7280]">
                แนะนำให้ใส่สำหรับมือถือ 4G/5G ที่อยู่หลัง Symmetric NAT เพื่อให้เชื่อมต่อกันได้เสมอไม่หลุด
              </p>
            </div>
          </section>

          {formError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {formError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pb-safe flex flex-wrap items-center justify-between gap-2 border-t border-white/8 bg-[#0E1015] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetEnv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs font-medium text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>รีเซ็ตเป็นค่า Env</span>
            </button>
            <button
              type="button"
              onClick={handleUseLocalDemo}
              className="rounded-xl border border-white/10 px-3 py-2 text-xs font-medium text-[#9CA3AF] transition hover:bg-white/5 hover:text-white"
            >
              โหมดเชื่อมต่อด่วน
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#9CA3AF] hover:bg-white/5 hover:text-white"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-xl bg-[#FF6B1A] px-4 py-2 text-xs font-bold text-black shadow-lg shadow-[#FF6B1A]/20 transition hover:bg-[#FF9F1C] active:scale-[0.98]"
            >
              บันทึกและใช้งาน
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
