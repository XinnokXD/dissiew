export interface FirebaseConfig {
  apiKey: string
  authDomain?: string
  databaseURL: string
  projectId: string
  storageBucket?: string
  messagingSenderId?: string
  appId?: string
}

export interface TurnServerConfig {
  urls: string[]
  username: string
  credential: string
}

export interface AppConfig {
  firebase: FirebaseConfig | null
  turn: TurnServerConfig | null
  useLocalDemoFallback: boolean
}

export interface UserProfile {
  name: string
  avatarEmoji: string
  avatarColor: string
  avatarImage?: string
}

export type StreamQuality = 'saver' | 'smooth' | 'hd' | 'hd60'

export interface QualityPresetMeta {
  id: StreamQuality
  label: string
  shortLabel: string
  thaiLabel: string
  resolutionLabel: string
  targetHeight: number
  maxFramerate: number
  maxBitrateBps: number
}

export const QUALITY_PRESETS: Record<StreamQuality, QualityPresetMeta> = {
  saver: {
    id: 'saver',
    label: 'ประหยัดเน็ต (480p 15fps)',
    shortLabel: '480p 15fps',
    thaiLabel: 'ลดการใช้ดาต้า 4G/5G',
    resolutionLabel: '480p @ 15fps',
    targetHeight: 480,
    maxFramerate: 15,
    maxBitrateBps: 450_000,
  },
  smooth: {
    id: 'smooth',
    label: 'ลื่นไหลสมดุล (720p 30fps)',
    shortLabel: '720p 30fps',
    thaiLabel: 'แนะนำสำหรับทั่วไป',
    resolutionLabel: '720p @ 30fps',
    targetHeight: 720,
    maxFramerate: 30,
    maxBitrateBps: 2_500_000,
  },
  hd: {
    id: 'hd',
    label: 'คมชัด HD (1080p 30fps)',
    shortLabel: '1080p 30fps',
    thaiLabel: 'รายละเอียดคมชัด',
    resolutionLabel: '1080p @ 30fps',
    targetHeight: 1080,
    maxFramerate: 30,
    maxBitrateBps: 4_500_000,
  },
  hd60: {
    id: 'hd60',
    label: 'ลื่นพิเศษ (1080p 60fps)',
    shortLabel: '1080p 60fps',
    thaiLabel: 'เหมาะสำหรับเล่นเกม / Wi-Fi แรง',
    resolutionLabel: '1080p @ 60fps',
    targetHeight: 1080,
    maxFramerate: 60,
    maxBitrateBps: 7_000_000,
  },
}

export interface PeerInfo {
  id: string
  name: string
  avatarEmoji: string
  avatarColor: string
  avatarImage?: string
  micMuted: boolean
  isSharingScreen: boolean
  streamQuality: StreamQuality
  joinedAt: number
}

export interface PublicRoomListing {
  roomCode: string
  roomName: string
  hostName: string
  hostEmoji: string
  hostColor: string
  hostAvatarImage?: string
  peerCount: number
  maxPeers: number
  hasScreenShare: boolean
  updatedAt: number
}

export interface ChatMessage {
  id: string
  senderId: string
  senderName: string
  senderEmoji: string
  senderColor: string
  senderAvatarImage?: string
  text: string
  ts: number
}

export interface SignalPayload {
  from: string
  type: 'description' | 'ice' | 'ice-restart'
  description?: {
    type: RTCSdpType
    sdp?: string
  }
  candidate?: RTCIceCandidateInit
  ts: number
}

export type ConnectionStatus = 'idle' | 'checking' | 'connected' | 'relayed' | 'failed'

export interface PeerDiagnostics {
  peerId: string
  peerName: string
  iceState: RTCIceConnectionState
  connectionState: RTCPeerConnectionState
  candidateType: string
  rttMs: number | null
  packetLossPct: number | null
  videoBitrateKbps: number
  audioBitrateKbps: number
  resolution: string | null
  fps: number | null
  videoCodec?: string | null
}

export interface RoomDiagnostics {
  overallStatus: ConnectionStatus
  totalBitrateKbps: number
  activeResolution: string | null
  activeFps: number | null
  rttMs: number | null
  isRelayed: boolean
  bitrateThrottled: boolean
  peers: PeerDiagnostics[]
}

export interface AudioLevelInfo {
  level: number
  speaking: boolean
}

export interface ToastItem {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  title: string
  message?: string
}

export const AVATAR_EMOJIS = [
  '🦊',
  '🎧',
  '🔥',
  '⚡',
  '👾',
  '🐯',
  '🚀',
  '🌙',
  '🎮',
  '🦉',
  '🐉',
  '✨',
] as const

export const AVATAR_COLORS = [
  '#FF6B1A',
  '#FF9F1C',
  '#F43F5E',
  '#10B981',
  '#06B6D4',
  '#3B82F6',
  '#EC4899',
  '#EAB308',
] as const
