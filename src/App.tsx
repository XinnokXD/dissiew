import { useCallback, useMemo, useState } from 'react'
import { LobbyView } from './components/LobbyView'
import { RoomView } from './components/RoomView'
import { SettingsModal } from './components/SettingsModal'
import { ToastContainer } from './components/ToastContainer'
import type { AppConfig, ToastItem, UserProfile } from './types'
import { loadConfig, loadUserProfile, saveUserProfile } from './utils/config'
import { detectEnvironment } from './utils/environment'
import { getRoomCodeFromUrl } from './utils/roomCode'

export interface EnterRoomOptions {
  roomCode: string
  initialMuted: boolean
  isPublic?: boolean
  roomName?: string
}

interface ActiveRoomSession {
  roomCode: string
  initialMuted: boolean
  isPublic: boolean
  roomName: string
}

export default function App() {
  const env = useMemo(() => detectEnvironment(), [])
  const [config, setConfig] = useState<AppConfig>(() => loadConfig())
  const [profile, setProfile] = useState<UserProfile>(() => loadUserProfile())
  const [inviteRoomCode, setInviteRoomCode] = useState<string>(() => getRoomCodeFromUrl())
  const [activeRoom, setActiveRoom] = useState<ActiveRoomSession | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const notify = useCallback(
    (
      title: string,
      message?: string,
      type: 'info' | 'warning' | 'success' | 'error' = 'info',
    ) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      setToasts((prev) => [...prev.slice(-3), { id, type, title, message }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 4200)
    },
    [],
  )

  const handleUpdateProfile = (next: UserProfile) => {
    setProfile(next)
    saveUserProfile(next)
  }

  const handleEnterRoom = (options: EnterRoomOptions) => {
    setInviteRoomCode('')
    setActiveRoom({
      roomCode: options.roomCode,
      initialMuted: options.initialMuted,
      isPublic: options.isPublic ?? false,
      roomName: options.roomName?.trim() || `ห้องของ ${profile.name.trim() || 'Dissiew'}`,
    })
  }

  const handleSaveConfig = (next: AppConfig) => {
    setConfig(next)
    notify(
      'บันทึกการตั้งค่าแล้ว',
      next.firebase
        ? `ใช้งานโปรเจกต์ Firebase "${next.firebase.projectId}"`
        : 'ใช้งานโหมดเชื่อมต่อด่วนข้ามเครื่อง',
      'success',
    )
  }

  return (
    <>
      {activeRoom ? (
        <RoomView
          roomCode={activeRoom.roomCode}
          roomName={activeRoom.roomName}
          initialIsPublic={activeRoom.isPublic}
          profile={profile}
          initialMuted={activeRoom.initialMuted}
          config={config}
          env={env}
          onLeave={() => setActiveRoom(null)}
          onOpenSettings={() => setSettingsOpen(true)}
          onNotify={notify}
        />
      ) : (
        <LobbyView
          config={config}
          env={env}
          profile={profile}
          inviteRoomCode={inviteRoomCode}
          onUpdateProfile={handleUpdateProfile}
          onEnterRoom={handleEnterRoom}
          onOpenSettings={() => setSettingsOpen(true)}
          onNotify={notify}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          isOpen={settingsOpen}
          config={config}
          onClose={() => setSettingsOpen(false)}
          onSaveConfig={handleSaveConfig}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  )
}
