/**
 * Center-crops and compresses an uploaded image file to a crisp 96x96 data URL (~3-5 KB)
 * so it syncs reliably over localStorage, Firebase RTDB, and Quick Relay MQTT.
 */
export async function compressAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP)')
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้'))
      el.src = objectUrl
    })

    const size = 96
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('ไม่สามารถประมวลผลรูปภาพได้')
    }

    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    const cropSize = Math.min(srcW, srcH)
    const sx = Math.max(0, (srcW - cropSize) / 2)
    const sy = Math.max(0, (srcH - cropSize) / 2)

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, size, size)

    // Prefer WebP for tiny size; fallback to JPEG for older Safari
    let dataUrl = canvas.toDataURL('image/webp', 0.8)
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.78)
    }

    if (dataUrl.length > 24_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65)
    }
    return dataUrl
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
