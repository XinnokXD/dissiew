import type { ChatMessage, PeerInfo, SignalPayload } from '../../types'
import { MAX_ROOM_PEERS, type SignalingAdapter, type SignalingCallbacks } from './SignalingAdapter'

type LocalChannelPacket =
  | { kind: 'hello'; peer: PeerInfo }
  | { kind: 'announce'; targetId?: string; peer: PeerInfo }
  | { kind: 'heartbeat'; peer: PeerInfo }
  | { kind: 'update'; peer: PeerInfo }
  | { kind: 'leave'; peerId: string }
  | { kind: 'signal'; targetId: string; signal: SignalPayload }
  | { kind: 'chat'; message: ChatMessage }

const HEARTBEAT_MS = 2500
const STALE_PEER_MS = 8000

export class LocalSignaling implements SignalingAdapter {
  readonly mode = 'local' as const
  private channel: BroadcastChannel | null = null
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
    this.localPeer = { ...localPeer }
    this.callbacks = callbacks
    this.peers.clear()
    this.lastSeen.clear()

    this.peers.set(localPeer.id, this.localPeer)
    this.lastSeen.set(localPeer.id, Date.now())

    if (typeof BroadcastChannel === 'undefined') {
      this.emitPeers()
      return
    }

    this.channel = new BroadcastChannel(`dissiew_room_${roomCode}`)
    this.channel.onmessage = (event: MessageEvent<LocalChannelPacket>) => {
      if (this.left) return
      const data = event.data
      if (!data || typeof data !== 'object') return

      switch (data.kind) {
        case 'hello': {
          if (data.peer.id === this.localPeer?.id) return
          if (
            !this.peers.has(data.peer.id) &&
            this.peers.size >= MAX_ROOM_PEERS
          ) {
            return
          }
          this.upsertPeer(data.peer)
          if (this.localPeer) {
            this.post({ kind: 'announce', targetId: data.peer.id, peer: this.localPeer })
          }
          break
        }
        case 'announce': {
          if (data.peer.id === this.localPeer?.id) return
          if (data.targetId && data.targetId !== this.localPeer?.id) return
          if (!this.peers.has(data.peer.id) && this.peers.size >= MAX_ROOM_PEERS) {
            return
          }
          this.upsertPeer(data.peer)
          break
        }
        case 'heartbeat':
        case 'update': {
          if (data.peer.id === this.localPeer?.id) return
          if (!this.peers.has(data.peer.id) && this.peers.size >= MAX_ROOM_PEERS) {
            return
          }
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
        case 'signal': {
          if (data.targetId === this.localPeer?.id) {
            this.callbacks?.onSignal(data.signal)
          }
          break
        }
        case 'chat': {
          this.callbacks?.onChatMessage(data.message)
          break
        }
      }
    }

    this.emitPeers()
    this.post({ kind: 'hello', peer: this.localPeer })

    this.heartbeatTimer = setInterval(() => {
      if (this.left || !this.localPeer) return
      this.post({ kind: 'heartbeat', peer: this.localPeer })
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
        this.post({ kind: 'leave', peerId: this.localPeer.id })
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
    this.post({ kind: 'update', peer: this.localPeer })
  }

  async sendSignal(targetPeerId: string, payload: Omit<SignalPayload, 'ts'>): Promise<void> {
    if (this.left) return
    this.post({
      kind: 'signal',
      targetId: targetPeerId,
      signal: {
        ...payload,
        ts: Date.now(),
      },
    })
  }

  async sendChatMessage(msg: Omit<ChatMessage, 'id' | 'ts'>): Promise<void> {
    if (this.left) return
    const fullMessage: ChatMessage = {
      ...msg,
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      ts: Date.now(),
    }
    // Deliver locally immediately because BroadcastChannel omits sender tab
    this.callbacks?.onChatMessage(fullMessage)
    this.post({ kind: 'chat', message: fullMessage })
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
    if (this.localPeer) {
      this.post({ kind: 'leave', peerId: this.localPeer.id })
    }
    if (this.channel) {
      this.channel.close()
      this.channel = null
    }
    this.peers.clear()
    this.lastSeen.clear()
    this.callbacks = null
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

  private post(packet: LocalChannelPacket): void {
    try {
      this.channel?.postMessage(packet)
    } catch {
      // ignore closed channel
    }
  }
}
