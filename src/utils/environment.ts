import { Capacitor } from '@capacitor/core'

export interface EnvironmentCapabilities {
  isSecureContext: boolean
  isLocalhost: boolean
  isMobile: boolean
  isIOS: boolean
  isAndroid: boolean
  isNativeApp: boolean
  isInAppBrowser: boolean
  inAppBrowserName: string | null
  supportsGetDisplayMedia: boolean
  supportsGetUserMedia: boolean
  supportsPiP: boolean
  supportsOrientationLock: boolean
  supportsSetSinkId: boolean
}

export function detectEnvironment(): EnvironmentCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : ''
  const hostname = typeof window !== 'undefined' ? window.location.hostname : ''
  const isNativeApp = Capacitor.isNativePlatform()
  const isLocalhost =
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'

  const isSecureContext =
    isNativeApp ||
    (typeof window !== 'undefined'
      ? Boolean(window.isSecureContext || window.location.protocol === 'https:' || isLocalhost)
      : false)

  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator !== 'undefined' &&
      navigator.platform === 'MacIntel' &&
      navigator.maxTouchPoints > 1)
  const isAndroid = /Android/i.test(ua)
  const isMobile = isIOS || isAndroid || /Mobi|Mobile/i.test(ua)

  let inAppBrowserName: string | null = null
  if (!isNativeApp) {
    if (/\bLine\//i.test(ua)) {
      inAppBrowserName = 'LINE'
    } else if (/Messenger/i.test(ua)) {
      inAppBrowserName = 'Messenger'
    } else if (/FBAN|FBAV|FB_IAB/i.test(ua)) {
      inAppBrowserName = 'Facebook'
    } else if (/Instagram/i.test(ua)) {
      inAppBrowserName = 'Instagram'
    } else if (/TikTok|BytedanceWebview/i.test(ua)) {
      inAppBrowserName = 'TikTok'
    } else if (/MicroMessenger/i.test(ua)) {
      inAppBrowserName = 'WeChat'
    } else if (isAndroid && /; wv\)/i.test(ua)) {
      inAppBrowserName = 'In-App WebView'
    }
  }

  const isInAppBrowser = inAppBrowserName !== null

  const hasMediaDevices = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices)
  const supportsGetDisplayMedia =
    hasMediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
  const supportsGetUserMedia =
    hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'

  const doc = typeof document !== 'undefined' ? (document as Document & { pictureInPictureEnabled?: boolean }) : null
  const testVideo = typeof document !== 'undefined' ? document.createElement('video') : null
  const supportsPiP = Boolean(
    doc?.pictureInPictureEnabled ||
      (testVideo &&
        'webkitSupportsPresentationMode' in testVideo &&
        typeof (testVideo as HTMLVideoElement & { webkitSupportsPresentationMode?: (mode: string) => boolean })
          .webkitSupportsPresentationMode === 'function'),
  )

  const supportsOrientationLock =
    typeof screen !== 'undefined' &&
    Boolean(screen.orientation) &&
    typeof (screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> }).lock ===
      'function'

  const supportsSetSinkId =
    typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype

  return {
    isSecureContext,
    isLocalhost,
    isMobile,
    isIOS,
    isAndroid,
    isNativeApp,
    isInAppBrowser,
    inAppBrowserName,
    supportsGetDisplayMedia,
    supportsGetUserMedia,
    supportsPiP,
    supportsOrientationLock,
    supportsSetSinkId,
  }
}
