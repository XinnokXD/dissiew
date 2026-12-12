import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  getDatabase,
  onDisconnect,
  onValue,
  ref,
  remove,
  set,
  type Database,
  type Unsubscribe,
} from 'firebase/database'
import mqtt, { type MqttClient } from 'mqtt'
import type { FirebaseConfig, PublicRoomListing } from '../../types'

const DIRECTORY_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
] as const

const DIRECTORY_PREFIX = 'dissiew/v1/directory'
const DIRECTORY_FIREBASE_APP = 'dissiew-directory-rtdb'
const STALE_ROOM_MS = 28_000
const LOCAL_BC_NAME = 'dissiew_public_directory_v1'

type LocalDirPacket =
  | { kind: 'upsert'; room: PublicRoomListing }
  | { kind: 'remove'; roomCode: string }

function filterFreshRooms(map: Map<string, PublicRoomListing>): PublicRoomListing[] {
  const now = Date.now()
  const fresh: PublicRoomListing[] = []
  for (const [code, room] of map.entries()) {
    if (now - room.updatedAt > STALE_ROOM_MS || room.peerCount <= 0) {
      map.delete(code)
    } else {
      fresh.push(room)
    }
  }
  return fresh.sort((a, b) => b.peerCount - a.peerCount || b.updatedAt - a.updatedAt)
}

function connectDirectoryMqtt(): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    let idx = 0

    const tryNext = () => {
      if (idx >= DIRECTORY_BROKERS.length) {
        reject(new Error('No public directory broker reachable'))
        return
      }
      const url = DIRECTORY_BROKERS[idx++]
      let settled = false
      const client = mqtt.connect(url, {
        clientId: `dissiew_dir_${Math.random().toString(36).slice(2, 10)}`,
        clean: true,
        connectTimeout: 5500,
        reconnectPeriod: 3000,
        keepalive: 25,
      })

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          client.end(true)
          tryNext()
        }
      }, 5500)

      client.once('connect', () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(client)
        }
      })

      client.once('error', () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          client.end(true)
          tryNext()
        }
      })
    }

    tryNext()
  })
}

async function getDirectoryFirebaseDb(config: FirebaseConfig): Promise<{ app: FirebaseApp; db: Database }> {
  const existing = getApps().find((a) => a.name === DIRECTORY_FIREBASE_APP)
  if (existing) {
    return { app: existing, db: getDatabase(existing) }
  }
  const app = initializeApp(config, DIRECTORY_FIREBASE_APP)
  return { app, db: getDatabase(app) }
}

/**
 * Subscribe to live public rooms in the Lobby (works with Firebase RTDB,
 * Public MQTT WSS retained topics, and same-browser BroadcastChannel).
 */
export function subscribePublicRooms(
  firebaseConfig: FirebaseConfig | null,
  onRoomsChange: (rooms: PublicRoomListing[]) => void,
  onLoadingChange?: (loading: boolean) => void,
): () => void {
  let disposed = false
  const roomsMap = new Map<string, PublicRoomListing>()

  const emit = () => {
    if (!disposed) {
      onRoomsChange(filterFreshRooms(roomsMap))
    }
  }

  const pruneTimer = setInterval(emit, 5000)

  // Always also listen to same-browser BroadcastChannel for instant local tab visibility
  let bc: BroadcastChannel | null = null
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(LOCAL_BC_NAME)
    bc.onmessage = (ev: MessageEvent<LocalDirPacket>) => {
      const data = ev.data
      if (!data || typeof data !== 'object') return
      if (data.kind === 'upsert' && data.room?.roomCode) {
        roomsMap.set(data.room.roomCode, data.room)
        emit()
      } else if (data.kind === 'remove' && data.roomCode) {
        roomsMap.delete(data.roomCode)
        emit()
      }
    }
  }

  if (firebaseConfig) {
    onLoadingChange?.(true)
    let unsub: Unsubscribe | null = null
    void getDirectoryFirebaseDb(firebaseConfig)
      .then(({ db }) => {
        if (disposed) return
        const dirRef = ref(db, 'publicRooms')
        unsub = onValue(
          dirRef,
          (snap) => {
            if (disposed) return
            roomsMap.clear()
            const val = (snap.val() as Record<string, PublicRoomListing> | null) || {}
            for (const room of Object.values(val)) {
              if (room && room.roomCode) {
                roomsMap.set(room.roomCode, room)
              }
            }
            onLoadingChange?.(false)
            emit()
          },
          () => {
            onLoadingChange?.(false)
          },
        )
      })
      .catch(() => {
        onLoadingChange?.(false)
      })

    return () => {
      disposed = true
      clearInterval(pruneTimer)
      unsub?.()
      bc?.close()
    }
  }

  // Public WSS MQTT retained directory
  onLoadingChange?.(true)
  let mqttClient: MqttClient | null = null
  void connectDirectoryMqtt()
    .then((client) => {
      if (disposed) {
        client.end(true)
        return
      }
      mqttClient = client
      client.on('message', (topic: string, buf: Uint8Array) => {
        if (disposed) return
        const code = topic.slice(`${DIRECTORY_PREFIX}/`.length).trim()
        if (!code) return
        const text = new TextDecoder().decode(buf).trim()
        if (!text) {
          roomsMap.delete(code)
          emit()
          return
        }
        try {
          const parsed = JSON.parse(text) as PublicRoomListing
          if (parsed && parsed.roomCode) {
            roomsMap.set(parsed.roomCode, parsed)
            emit()
          }
        } catch {
          // ignore invalid JSON
        }
      })

      client.subscribe(`${DIRECTORY_PREFIX}/+`, { qos: 0 }, () => {
        // Give retained messages ~700ms to arrive before clearing loading spinner
        setTimeout(() => {
          if (!disposed) {
            onLoadingChange?.(false)
            emit()
          }
        }, 700)
      })
    })
    .catch(() => {
      if (!disposed) {
        onLoadingChange?.(false)
        emit()
      }
    })

  return () => {
    disposed = true
    clearInterval(pruneTimer)
    bc?.close()
    if (mqttClient) {
      mqttClient.end(true)
      mqttClient = null
    }
  }
}

/**
 * Manages publishing, refreshing, and unpublishing a single room's public listing
 * while inside an active RoomView.
 */
export class RoomDirectoryPublisher {
  private readonly firebaseConfig: FirebaseConfig | null
  private mqttClient: MqttClient | null = null
  private mqttConnecting: Promise<MqttClient | null> | null = null
  private bc: BroadcastChannel | null = null
  private activeRoomCode: string | null = null
  private destroyed = false

  constructor(firebaseConfig: FirebaseConfig | null) {
    this.firebaseConfig = firebaseConfig
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(LOCAL_BC_NAME)
    }
  }

  private async ensureMqtt(): Promise<MqttClient | null> {
    if (this.destroyed || this.firebaseConfig) return null
    if (this.mqttClient?.connected) return this.mqttClient
    if (!this.mqttConnecting) {
      this.mqttConnecting = connectDirectoryMqtt()
        .then((client) => {
          if (this.destroyed) {
            client.end(true)
            return null
          }
          this.mqttClient = client
          return client
        })
        .catch(() => null)
        .finally(() => {
          this.mqttConnecting = null
        })
    }
    return this.mqttConnecting
  }

  async publish(listing: PublicRoomListing): Promise<void> {
    if (this.destroyed) return
    this.activeRoomCode = listing.roomCode

    try {
      this.bc?.postMessage({ kind: 'upsert', room: listing } satisfies LocalDirPacket)
    } catch {
      // ignore closed channel
    }

    if (this.firebaseConfig) {
      try {
        const { db } = await getDirectoryFirebaseDb(this.firebaseConfig)
        const roomRef = ref(db, `publicRooms/${listing.roomCode}`)
        await onDisconnect(roomRef).remove().catch(() => undefined)
        await set(roomRef, listing)
      } catch {
        // ignore Firebase rules error on optional directory
      }
      return
    }

    const client = await this.ensureMqtt()
    if (client && !this.destroyed) {
      client.publish(`${DIRECTORY_PREFIX}/${listing.roomCode}`, JSON.stringify(listing), {
        qos: 0,
        retain: true,
      })
    }
  }

  async unpublish(roomCode?: string): Promise<void> {
    const code = roomCode || this.activeRoomCode
    if (!code) return
    if (this.activeRoomCode === code) {
      this.activeRoomCode = null
    }

    try {
      this.bc?.postMessage({ kind: 'remove', roomCode: code } satisfies LocalDirPacket)
    } catch {
      // ignore
    }

    if (this.firebaseConfig) {
      try {
        const { db } = await getDirectoryFirebaseDb(this.firebaseConfig)
        const roomRef = ref(db, `publicRooms/${code}`)
        await onDisconnect(roomRef).cancel().catch(() => undefined)
        await remove(roomRef).catch(() => undefined)
      } catch {
        // ignore
      }
      return
    }

    const client = this.mqttClient ?? (await this.ensureMqtt())
    if (client) {
      // Empty retained payload clears the retained topic on the MQTT broker immediately
      client.publish(`${DIRECTORY_PREFIX}/${code}`, '', { qos: 0, retain: true })
    }
  }

  async destroy(shouldUnpublish = false): Promise<void> {
    if (shouldUnpublish && this.activeRoomCode) {
      await this.unpublish(this.activeRoomCode)
    }
    this.destroyed = true
    this.bc?.close()
    this.bc = null
    if (this.mqttClient) {
      this.mqttClient.end(true)
      this.mqttClient = null
    }
  }
}

export async function cleanupDirectoryFirebaseApp(): Promise<void> {
  const existing = getApps().find((a) => a.name === DIRECTORY_FIREBASE_APP)
  if (existing) {
    await deleteApp(existing).catch(() => undefined)
  }
}
