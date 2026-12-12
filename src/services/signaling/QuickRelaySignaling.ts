import mqtt, { type MqttClient } from 'mqtt'
import type { ChatMessage, PeerInfo, SignalPayload } from '../../types'
import { MAX_ROOM_PEERS, type SignalingAdapter, type SignalingCallbacks } from './SignalingAdapter'

type RelayPacket =
  | { kind: 'hello'; peer: PeerInfo }
  | { kind: 'announce'; targetId?: string; peer: PeerInfo }
  | { kind: 'heartbeat'; peer: PeerInfo }
  | { kind: 'update'; peer: PeerInfo }
  | { kind: 'leave'; peerId: string }
  | { kind: 'chat'; message: ChatMessage }

const RELAY_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
] as const

const HEARTBEAT_MS = 3500
const STALE_PEER_MS = 12000
const CONNECT_TIMEOUT_MS = 6000

/**
 * Zero-setup cross-device signaling over public TLS WebSocket (WSS) MQTT relays.
 * Allows two separate devices (e.g. mobile 4G/5G + PC) to discover each other,
 * exchange WebRTC SDP/ICE, and chat immediately without configuring Firebase.
 */
export class QuickRelaySignaling implements SignalingAdapter {
  readonly mode = 'relay' as const
  private client: MqttClient | null = null
  private roomTopic = ''
  private mySignalTopic = ''
  private roomCode = ''
  private localPeer: PeerInfo | null = null
  private callbacks: SignalingCallbacks | null = null
  private peers = new Map<string, PeerInfo>()
  private lastSeen = new Map<string, number>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private unloadHandler: (() => void) | null = null
  private left = false

  async joinRoom(
    roomCode: string,
    localPeer: PeerInfo,
    callbacks: SignalingCallbacks,
  ): Promise<void> {
    this.left = false
    this.roomCode = roomCode
    this.localPeer = { ...localPeer }
    this.callbacks = callbacks
    this.peers.clear()
    this.lastSeen.clear()

    this.roomTopic = `dissiew/v1/${roomCode}/room`
    this.mySignalTopic = `dissiew/v1/${roomCode}/sig/${localPeer.id}`

    this.peers.set(localPeer.id, this.localPeer)
    this.lastSeen.set(localPeer.id, Date.now())
    this.emitPeers()

    const client = await this.connectWithFallback(localPeer.id)
    if (this.left) {
      client.end(true)
      return
    }
    this.client = client

    client.on('message', (topic: string, payloadBuf: Uint8Array) => {
      if (this.left) return
      try {
        const text = new TextDecoder().decode(payloadBuf)
        if (topic === this.mySignalTopic) {
          const signal = JSON.parse(text) as SignalPayload
          if (signal && signal.from && signal.from !== this.localPeer?.id) {
            this.callbacks?.onSignal(signal)
          }
          return
        }

        if (topic === this.roomTopic) {
          const packet = JSON.parse(text) as RelayPacket
          this.handleRoomPacket(packet)
        }
      } catch {
        // ignore malformed relay packets
      }
    })

    client.on('reconnect', () => {
      if (!this.left && this.localPeer) {
        this.publishRoom({ kind: 'hello', peer: this.localPeer })
      }
    })

    await new Promise<void>((resolve, reject) => {
      client.subscribe([this.roomTopic, this.mySignalTopic], { qos: 0 }, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })

    if (this.left) return

    this.publishRoom({ kind: 'hello', peer: this.localPeer })

    this.heartbeatTimer = setInterval(() => {
      if (this.left || !this.localPeer) return
      this.publishRoom({ kind: 'heartbeat', peer: this.localPeer })

      const now = Date.now()
      let changed = false
      for (const [peerId, seenAt] of this.lastSeen.entries()) {
        if (peerId !== this.localPeer.id && now - seenAt > STALE_PEER_MS) {
          this.peers.delete(peerId)
          this.lastSeen.delete(peerId)
          changed = true
        }
      }
      if (changed) {
        this.emitPeers()
      }
    }, HEARTBEAT_MS)

    this.unloadHandler = () => {
      if (this.localPeer) {
        this.publishRoom({ kind: 'leave', peerId: this.localPeer.id })
      }
    }
    window.addEventListener('pagehide', this.unloadHandler)
    window.addEventListener('beforeunload', this.unloadHandler)
  }

  async updateLocalPeer(partial: Partial<PeerInfo>): Promise<void> {
    if (this.left || !this.localPeer) return
    this.localPeer = { ...this.localPeer, ...partial }
    this.peers.set(this.localPeer.id, this.localPeer)
    this.lastSeen.set(this.localPeer.id, Date.now())
    this.emitPeers()
    this.publishRoom({ kind: 'update', peer: this.localPeer })
  }

  async sendSignal(targetPeerId: string, payload: Omit<SignalPayload, 'ts'>): Promise<void> {
    if (this.left || !this.client || !this.roomCode) return
    const topic = `dissiew/v1/${this.roomCode}/sig/${targetPeerId}`
    const full: SignalPayload = { ...payload, ts: Date.now() }
    this.client.publish(topic, JSON.stringify(full), { qos: 0 })
  }

  async sendChatMessage(msg: Omit<ChatMessage, 'id' | 'ts'>): Promise<void> {
    if (this.left || !this.client) return
    const fullMessage: ChatMessage = {
      ...msg,
      id: `relay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      ts: Date.now(),
    }
    this.callbacks?.onChatMessage(fullMessage)
    this.publishRoom({ kind: 'chat', message: fullMessage })
  }

  async leaveRoom(): Promise<void> {
    this.left = true
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    if (this.unloadHandler) {
      window.removeEventListener('pagehide', this.unloadHandler)
      window.removeEventListener('beforeunload', this.unloadHandler)
      this.unloadHandler = null
    }
    if (this.client && this.localPeer) {
      try {
        this.publishRoom({ kind: 'leave', peerId: this.localPeer.id })
      } catch {
        // ignore publish errors during teardown
      }
      this.client.end(true)
      this.client = null
    }
    this.peers.clear()
    this.lastSeen.clear()
    this.callbacks = null
  }

  private async connectWithFallback(peerId: string): Promise<MqttClient> {
    let lastErr: Error | null = null

    for (const brokerUrl of RELAY_BROKERS) {
      try {
        const client = await this.connectSingle(brokerUrl, peerId)
        return client
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err))
      }
    }

    throw new Error(
      lastErr?.message ||
        'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เชื่อมต่อด่วนได้ กรุณาตรวจสอบอินเทอร์เน็ตหรือตั้งค่า Firebase',
    )
  }

  private connectSingle(brokerUrl: string, peerId: string): Promise<MqttClient> {
    return new Promise((resolve, reject) => {
      let settled = false
      const client = mqtt.connect(brokerUrl, {
        clientId: `dissiew_${peerId}_${Math.random().toString(36).slice(2, 6)}`,
        clean: true,
        connectTimeout: CONNECT_TIMEOUT_MS,
        reconnectPeriod: 2500,
        keepalive: 25,
        will: {
          topic: this.roomTopic,
          payload: JSON.stringify({ kind: 'leave', peerId }) as unknown as Buffer,
          qos: 0,
          retain: false,
        },
      })

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          client.end(true)
          reject(new Error(`หมดเวลาเชื่อมต่อ ${brokerUrl}`))
        }
      }, CONNECT_TIMEOUT_MS)

      client.once('connect', () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(client)
        }
      })

      client.once('error', (err) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          client.end(true)
          reject(err)
        }
      })
    })
  }

  private handleRoomPacket(data: RelayPacket): void {
    if (!data || typeof data !== 'object') return

    switch (data.kind) {
      case 'hello': {
        if (data.peer.id === this.localPeer?.id) return
        if (!this.peers.has(data.peer.id) && this.peers.size >= MAX_ROOM_PEERS) return
        this.upsertPeer(data.peer)
        if (this.localPeer) {
          this.publishRoom({ kind: 'announce', targetId: data.peer.id, peer: this.localPeer })
        }
        break
      }
      case 'announce': {
        if (data.peer.id === this.localPeer?.id) return
        if (data.targetId && data.targetId !== this.localPeer?.id) return
        if (!this.peers.has(data.peer.id) && this.peers.size >= MAX_ROOM_PEERS) return
        this.upsertPeer(data.peer)
        break
      }
      case 'heartbeat':
      case 'update': {
        if (data.peer.id === this.localPeer?.id) return
        if (!this.peers.has(data.peer.id) && this.peers.size >= MAX_ROOM_PEERS) return
        this.upsertPeer(data.peer)
        break
      }
      case 'leave': {
        if (data.peerId === this.localPeer?.id) return
        if (this.peers.delete(data.peerId)) {
          this.lastSeen.delete(data.peerId)
          this.emitPeers()
        }
        break
      }
      case 'chat': {
        if (data.message.senderId !== this.localPeer?.id) {
          this.callbacks?.onChatMessage(data.message)
        }
        break
      }
    }
  }

  private upsertPeer(peer: PeerInfo): void {
    const prev = this.peers.get(peer.id)
    this.peers.set(peer.id, peer)
    this.lastSeen.set(peer.id, Date.now())
    if (
      !prev ||
      prev.name !== peer.name ||
      prev.avatarEmoji !== peer.avatarEmoji ||
      prev.avatarColor !== peer.avatarColor ||
      prev.micMuted !== peer.micMuted ||
      prev.isSharingScreen !== peer.isSharingScreen ||
      prev.streamQuality !== peer.streamQuality
    ) {
      this.emitPeers()
    }
  }

  private emitPeers(): void {
    const sorted = Array.from(this.peers.values()).sort((a, b) => a.joinedAt - b.joinedAt)
    this.callbacks?.onPeersChange(sorted)
  }

  private publishRoom(packet: RelayPacket): void {
    if (!this.client || !this.roomTopic) return
    this.client.publish(this.roomTopic, JSON.stringify(packet), { qos: 0 })
  }
}
