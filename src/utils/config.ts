import type {
  AppConfig,
  FirebaseConfig,
  TurnServerConfig,
  UserProfile,
} from '../types'
import { AVATAR_COLORS, AVATAR_EMOJIS } from '../types'

const CONFIG_STORAGE_KEY = 'dissiew_config_v1'
const PROFILE_STORAGE_KEY = 'dissiew_profile_v1'

export const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun2.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
]

// Free public OpenRelay TURN fallback so mobile 4G/5G & Chrome Symmetric NAT connect reliably out-of-the-box
const DEFAULT_FALLBACK_TURN_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
]

export function getEnvFirebaseConfig(): FirebaseConfig | null {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim()
  const databaseURL = (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim()
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim()

  if (!apiKey || !databaseURL || !projectId) {
    return null
  }

  return {
    apiKey,
    databaseURL,
    projectId,
    authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() || undefined,
    storageBucket:
      (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() || undefined,
    messagingSenderId:
      (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() || undefined,
    appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() || undefined,
  }
}

export function getEnvTurnConfig(): TurnServerConfig | null {
  const rawUrls = (import.meta.env.VITE_TURN_URLS as string | undefined)?.trim()
  const username = (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim() || ''
  const credential = (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim() || ''

  if (!rawUrls) return null
  const urls = rawUrls
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)

  if (urls.length === 0) return null
  return { urls, username, credential }
}

export function loadConfig(): AppConfig {
  const envFirebase = getEnvFirebaseConfig()
  const envTurn = getEnvTurnConfig()

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY)
    if (!raw) {
      return {
        firebase: envFirebase,
        turn: envTurn,
        useLocalDemoFallback: envFirebase === null,
      }
    }

    const parsed = JSON.parse(raw) as Partial<AppConfig>
    const firebase = parsed.firebase ?? envFirebase
    const turn = parsed.turn ?? envTurn
    return {
      firebase,
      turn,
      useLocalDemoFallback: parsed.useLocalDemoFallback ?? firebase === null,
    }
  } catch {
    return {
      firebase: envFirebase,
      turn: envTurn,
      useLocalDemoFallback: envFirebase === null,
    }
  }
}

export function saveConfig(config: AppConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config))
}

export function clearLocalConfig(): AppConfig {
  localStorage.removeItem(CONFIG_STORAGE_KEY)
  const envFirebase = getEnvFirebaseConfig()
  const envTurn = getEnvTurnConfig()
  return {
    firebase: envFirebase,
    turn: envTurn,
    useLocalDemoFallback: envFirebase === null,
  }
}

export function resetConfigToLocalDemo(): AppConfig {
  const next: AppConfig = {
    firebase: null,
    turn: getEnvTurnConfig(),
    useLocalDemoFallback: true,
  }
  saveConfig(next)
  return next
}

export function parseFirebaseConfigInput(
  raw: string,
): { config: FirebaseConfig | null; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { config: null }
  }

  try {
    // Strip JS comments and extract the first { ... } object literal if a Firebase SDK snippet was pasted
    let body = trimmed
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .trim()

    const firstBrace = body.indexOf('{')
    const lastBrace = body.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      body = body.slice(firstBrace, lastBrace + 1)
    }

    // Attempt strict JSON parse first
    let parsed: Record<string, unknown> | null = null
    try {
      parsed = JSON.parse(body) as Record<string, unknown>
    } catch {
      // Forgiving JS object literal normalization (unquoted keys, single quotes, trailing commas)
      const normalized = body
        .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
        .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, inner: string) => {
          const escaped = inner.replace(/"/g, '\\"')
          return `"${escaped}"`
        })
        .replace(/,\s*([}\]])/g, '$1')

      parsed = JSON.parse(normalized) as Record<string, unknown>
    }

    if (!parsed || typeof parsed !== 'object') {
      return { config: null, error: 'ไม่สามารถแปลงข้อมูลเป็นออบเจ็กต์ Firebase Config ได้' }
    }

    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : ''
    const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : ''
    const databaseURL = typeof parsed.databaseURL === 'string' ? parsed.databaseURL.trim() : ''

    if (!apiKey) {
      return { config: null, error: 'ไม่พบค่าที่จำเป็น: apiKey' }
    }
    if (!projectId) {
      return { config: null, error: 'ไม่พบค่าที่จำเป็น: projectId' }
    }
    if (!databaseURL) {
      return {
        config: null,
        error:
          'ไม่พบค่า databaseURL (เช่น https://your-project-default-rtdb.firebaseio.com) กรุณาเปิดใช้ Realtime Database ใน Firebase Console',
      }
    }

    let validDbUrl = false
    try {
      const u = new URL(databaseURL)
      validDbUrl =
        u.protocol === 'https:' &&
        (u.hostname.endsWith('firebaseio.com') || u.hostname.endsWith('firebasedatabase.app'))
    } catch {
      validDbUrl = false
    }

    if (!validDbUrl) {
      return {
        config: null,
        error:
          'databaseURL ต้องขึ้นต้นด้วย https:// และลงท้ายด้วย firebaseio.com หรือ firebasedatabase.app',
      }
    }

    const config: FirebaseConfig = {
      apiKey,
      projectId,
      databaseURL: databaseURL.replace(/\/+$/, ''),
      authDomain:
        typeof parsed.authDomain === 'string' && parsed.authDomain.trim()
          ? parsed.authDomain.trim()
          : undefined,
      storageBucket:
        typeof parsed.storageBucket === 'string' && parsed.storageBucket.trim()
          ? parsed.storageBucket.trim()
          : undefined,
      messagingSenderId:
        typeof parsed.messagingSenderId === 'string' && parsed.messagingSenderId.trim()
          ? parsed.messagingSenderId.trim()
          : undefined,
      appId:
        typeof parsed.appId === 'string' && parsed.appId.trim() ? parsed.appId.trim() : undefined,
    }

    return { config }
  } catch {
    return {
      config: null,
      error: 'รูปแบบ Firebase config ไม่ถูกต้อง กรุณาวาง JSON หรือโค้ด `const firebaseConfig = { ... }`',
    }
  }
}

export function parseTurnInput(
  rawUrls: string,
  username: string,
  credential: string,
): { turn: TurnServerConfig | null; extractedCreds?: { username: string; credential: string }; error?: string } {
  const trimmed = rawUrls.trim()
  if (!trimmed) {
    return { turn: null }
  }

  // Support pasting Metered.ca ICE servers JSON array directly
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const normalized = trimmed.replace(/,\s*([}\]])/g, '$1')
      const parsed = JSON.parse(normalized) as unknown
      const items = Array.isArray(parsed) ? parsed : [parsed]
      const urls: string[] = []
      let foundUser = username.trim()
      let foundCred = credential.trim()

      for (const item of items) {
        if (typeof item === 'string') {
          if (/^turns?:/i.test(item.trim())) urls.push(item.trim())
        } else if (item && typeof item === 'object') {
          const obj = item as { urls?: string | string[]; username?: string; credential?: string }
          const entryUrls = Array.isArray(obj.urls)
            ? obj.urls
            : typeof obj.urls === 'string'
              ? [obj.urls]
              : []
          const turnEntries = entryUrls.filter((u) => /^turns?:/i.test(u.trim()))
          if (turnEntries.length > 0) {
            urls.push(...turnEntries.map((u) => u.trim()))
            if (!foundUser && typeof obj.username === 'string') foundUser = obj.username.trim()
            if (!foundCred && typeof obj.credential === 'string') foundCred = obj.credential.trim()
          }
        }
      }

      if (urls.length === 0) {
        return {
          turn: null,
          error: 'ไม่พบ URL ที่ขึ้นต้นด้วย turn: หรือ turns: ใน JSON ที่วางไว้',
        }
      }

      return {
        turn: {
          urls: Array.from(new Set(urls)),
          username: foundUser,
          credential: foundCred,
        },
        extractedCreds:
          foundUser || foundCred ? { username: foundUser, credential: foundCred } : undefined,
      }
    } catch {
      return { turn: null, error: 'รูปแบบ TURN JSON ไม่ถูกต้อง' }
    }
  }

  const urls = trimmed
    .split(/[\n,]+/)
    .map((u) => u.trim())
    .filter(Boolean)

  const invalid = urls.find((u) => !/^(turns?|stuns?):/i.test(u))
  if (invalid) {
    return {
      turn: null,
      error: `URL "${invalid}" ไม่ถูกต้อง ต้องขึ้นต้นด้วย turn:, turns: หรือ stun:`,
    }
  }

  return {
    turn: {
      urls: Array.from(new Set(urls)),
      username: username.trim(),
      credential: credential.trim(),
    },
  }
}

export function buildRtcIceServers(turn: TurnServerConfig | null): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS]
  if (turn && turn.urls.length > 0) {
    const entry: RTCIceServer = { urls: turn.urls }
    if (turn.username) entry.username = turn.username
    if (turn.credential) entry.credential = turn.credential
    servers.push(entry)
  } else {
    servers.push(...DEFAULT_FALLBACK_TURN_SERVERS)
  }
  return servers
}

export function loadUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>
      if (parsed.name || parsed.avatarEmoji || parsed.avatarColor || parsed.avatarImage) {
        return {
          name: typeof parsed.name === 'string' ? parsed.name : '',
          avatarEmoji:
            typeof parsed.avatarEmoji === 'string' ? parsed.avatarEmoji : AVATAR_EMOJIS[0],
          avatarColor:
            typeof parsed.avatarColor === 'string' ? parsed.avatarColor : AVATAR_COLORS[0],
          avatarImage:
            typeof parsed.avatarImage === 'string' && parsed.avatarImage.startsWith('data:image/')
              ? parsed.avatarImage
              : undefined,
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return {
    name: '',
    avatarEmoji: AVATAR_EMOJIS[0],
    avatarColor: AVATAR_COLORS[0],
  }
}

export function saveUserProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile))
  } catch {
    // ignore storage quota errors
  }
}
