import type { ChatMessage, PeerInfo, SignalPayload } from '../../types'

export const MAX_ROOM_PEERS = 6

export interface SignalingCallbacks {
  onPeersChange: (peers: PeerInfo[]) => void
  onSignal: (signal: SignalPayload) => void
  onChatMessage: (message: ChatMessage) => void
  onError?: (error: Error) => void
}

export interface SignalingAdapter {
  readonly mode: 'firebase' | 'relay' | 'local'
  joinRoom(
    roomCode: string,
    localPeer: PeerInfo,
    callbacks: SignalingCallbacks,
  ): Promise<void>
  updateLocalPeer(partial: Partial<PeerInfo>): Promise<void>
  sendSignal(targetPeerId: string, payload: Omit<SignalPayload, 'ts'>): Promise<void>
  sendChatMessage(msg: Omit<ChatMessage, 'id' | 'ts'>): Promise<void>
  leaveRoom(): Promise<void>
}
