import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  get,
  getDatabase,
  limitToLast,
  onChildAdded,
  onDisconnect,
  onValue,
  push,
  query,
  ref,
  remove,
  serverTimestamp,
  set,
  update,
  type Database,
  type DatabaseReference,
  type Unsubscribe,
} from 'firebase/database'
import type { ChatMessage, FirebaseConfig, PeerInfo, SignalPayload } from '../../types'
import { MAX_ROOM_PEERS, type SignalingAdapter, type SignalingCallbacks } from './SignalingAdapter'

const FIREBASE_APP_NAME = 'dissiew-rtdb'

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v)
      }
    }
    return out as T
  }
  return value
}

async function initDissiewFirebaseApp(config: FirebaseConfig): Promise<FirebaseApp> {
  const existing = getApps().find((app) => app.name === FIREBASE_APP_NAME)
  if (existing) {
    await deleteApp(existing).catch(() => undefined)
  }
  return initializeApp(stripUndefined(config), FIREBASE_APP_NAME)
}

export async function testFirebaseConnection(
  config: FirebaseConfig,
): Promise<{ ok: boolean; warning?: string; error?: string }> {
  const testAppName = `dissiew-test-${Date.now()}`
  let app: FirebaseApp | null = null

  try {
    app = initializeApp(stripUndefined(config), testAppName)
    const db = getDatabase(app)

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          unsub()
          reject(
            new Error(
              'หมดเวลาการเชื่อมต่อ (6 วินาที) กรุณาตรวจสอบ databaseURL และการเชื่อมต่ออินเทอร์เน็ต',
            ),
          )
        }
      }, 6000)

      const connectedRef = ref(db, '.info/connected')
      const unsub = onValue(
        connectedRef,
        (snap) => {
          if (snap.val() === true && !settled) {
            settled = true
            clearTimeout(timer)
            unsub()
            resolve()
          }
        },
        (err) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            unsub()
            reject(err)
          }
        },
      )
    })

    // Probe read permissions on a synthetic room path
    try {
      await get(ref(db, 'rooms/__dissiew_probe__/meta'))
    } catch (permErr) {
      const msg = permErr instanceof Error ? permErr.message : String(permErr)
      if (/permission_denied|permission denied/i.test(msg)) {
        return {
          ok: true,
          warning:
            'เชื่อมต่อ Realtime Database ได้แล้ว แต่ Rules ยังไม่อนุญาตให้อ่านข้อมูล — กรุณาอัปเดต Firebase RTDB Rules สำหรับ /rooms',
        }
      }
    }

    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Firebase RTDB ได้',
    }
  } finally {
    if (app) {
      await deleteApp(app).catch(() => undefined)
    }
  }
}

export class FirebaseSignaling implements SignalingAdapter {
  readonly mode = 'firebase' as const
  private readonly config: FirebaseConfig
  private app: FirebaseApp | null = null
  private db: Database | null = null
  private roomCode = ''
  private localPeer: PeerInfo | null = null
  private myPeerRef: DatabaseReference | null = null
  private mySignalsRef: DatabaseReference | null = null
  private unsubscribes: Unsubscribe[] = []
  private left = false

  constructor(config: FirebaseConfig) {
    this.config = config
  }

  async joinRoom(
    roomCode: string,
    localPeer: PeerInfo,
    callbacks: SignalingCallbacks,
  ): Promise<void> {
    this.left = false
    this.roomCode = roomCode
    this.localPeer = { ...localPeer }

    this.app = await initDissiewFirebaseApp(this.config)
    this.db = getDatabase(this.app)

    const roomRef = ref(this.db, `rooms/${roomCode}`)
    const metaRef = ref(this.db, `rooms/${roomCode}/meta`)
    const peersRef = ref(this.db, `rooms/${roomCode}/peers`)
    const chatRef = ref(this.db, `rooms/${roomCode}/chat`)

    this.myPeerRef = ref(this.db, `rooms/${roomCode}/peers/${localPeer.id}`)
    this.mySignalsRef = ref(this.db, `rooms/${roomCode}/signals/${localPeer.id}`)

    // Verify room capacity before joining
    const existingPeersSnap = await get(peersRef)
    if (existingPeersSnap.exists()) {
      const existing = existingPeersSnap.val() as Record<string, PeerInfo>
      const count = Object.keys(existing).filter((id) => id !== localPeer.id).length
      if (count >= MAX_ROOM_PEERS) {
        await this.cleanupApp()
        throw new Error(`ห้อง ${roomCode} เต็มแล้ว (รองรับสูงสุด ${MAX_ROOM_PEERS} คน)`)
      }
    }

    // Ensure room metadata exists
    const metaSnap = await get(metaRef)
    if (!metaSnap.exists()) {
      await set(metaRef, { createdAt: serverTimestamp(), roomCode })
    }

    // Register disconnect cleanup and local peer presence
    const registerPresence = async () => {
      if (this.left || !this.myPeerRef || !this.mySignalsRef || !this.localPeer) return
      await onDisconnect(this.myPeerRef).remove().catch(() => undefined)
      await onDisconnect(this.mySignalsRef).remove().catch(() => undefined)
      await set(this.myPeerRef, stripUndefined(this.localPeer))
    }

    await registerPresence()

    // Re-assert presence on brief mobile sleep/network reconnect
    const connectedRef = ref(this.db, '.info/connected')
    let initialConnectedSeen = false
    this.unsubscribes.push(
      onValue(connectedRef, (snap) => {
        if (snap.val() === true) {
          if (initialConnectedSeen && !this.left) {
            void registerPresence().catch((err) => {
              callbacks.onError?.(err instanceof Error ? err : new Error(String(err)))
            })
          }
          initialConnectedSeen = true
        }
      }),
    )

    // Subscribe to participants list
    this.unsubscribes.push(
      onValue(
        peersRef,
        (snap) => {
          const val = (snap.val() as Record<string, PeerInfo> | null) || {}
          const peers = Object.values(val).sort((a, b) => a.joinedAt - b.joinedAt)
          callbacks.onPeersChange(peers)
        },
        (err) => callbacks.onError?.(err),
      ),
    )

    // Subscribe to incoming WebRTC signals addressed to us
    this.unsubscribes.push(
      onChildAdded(
        this.mySignalsRef,
        (snap) => {
          const signal = snap.val() as SignalPayload | null
          if (signal && signal.from && signal.from !== this.localPeer?.id) {
            callbacks.onSignal(signal)
          }
          void remove(snap.ref).catch(() => undefined)
        },
        (err) => callbacks.onError?.(err),
      ),
    )

    // Subscribe to room chat messages (last 100)
    const chatQuery = query(chatRef, limitToLast(100))
    this.unsubscribes.push(
      onChildAdded(
        chatQuery,
        (snap) => {
          const raw = snap.val() as Partial<ChatMessage> | null
          if (!raw || !raw.text || !raw.senderId) return
          const msg: ChatMessage = {
            id: snap.key || `${raw.senderId}_${raw.ts || Date.now()}`,
            senderId: raw.senderId,
            senderName: raw.senderName || 'Guest',
            senderEmoji: raw.senderEmoji || '🎧',
            senderColor: raw.senderColor || '#FF6B1A',
            senderAvatarImage: raw.senderAvatarImage,
            text: raw.text,
            ts: typeof raw.ts === 'number' ? raw.ts : Date.now(),
          }
          callbacks.onChatMessage(msg)
        },
        (err) => callbacks.onError?.(err),
      ),
    )

    // Keep roomRef reference used by TypeScript clean
    void roomRef
  }

  async updateLocalPeer(partial: Partial<PeerInfo>): Promise<void> {
    if (this.left || !this.myPeerRef || !this.localPeer) return
    this.localPeer = { ...this.localPeer, ...partial }
    await update(this.myPeerRef, stripUndefined(partial))
  }

  async sendSignal(targetPeerId: string, payload: Omit<SignalPayload, 'ts'>): Promise<void> {
    if (this.left || !this.db || !this.roomCode) return
    const targetRef = ref(this.db, `rooms/${this.roomCode}/signals/${targetPeerId}`)
    const clean = stripUndefined({
      ...payload,
      ts: Date.now(),
    })
    await push(targetRef, clean)
  }

  async sendChatMessage(msg: Omit<ChatMessage, 'id' | 'ts'>): Promise<void> {
    if (this.left || !this.db || !this.roomCode) return
    const chatRef = ref(this.db, `rooms/${this.roomCode}/chat`)
    await push(
      chatRef,
      stripUndefined({
        ...msg,
        ts: Date.now(),
      }),
    )
  }

  async leaveRoom(): Promise<void> {
    this.left = true
    for (const unsub of this.unsubscribes) {
      try {
        unsub()
      } catch {
        // ignore unsubscribe errors
      }
    }
    this.unsubscribes = []

    if (this.myPeerRef) {
      await onDisconnect(this.myPeerRef).cancel().catch(() => undefined)
      await remove(this.myPeerRef).catch(() => undefined)
    }
    if (this.mySignalsRef) {
      await onDisconnect(this.mySignalsRef).cancel().catch(() => undefined)
      await remove(this.mySignalsRef).catch(() => undefined)
    }

    await this.cleanupApp()
  }

  private async cleanupApp(): Promise<void> {
    this.myPeerRef = null
    this.mySignalsRef = null
    this.db = null
    if (this.app) {
      const appToDelete = this.app
      this.app = null
      await deleteApp(appToDelete).catch(() => undefined)
    }
  }
}
