# คู่มือ Build แอป Dissiew บน iOS ให้แชร์หน้าจอได้จริง (ReplayKit)

> **ทำไม iPhone Safari แชร์จอผ่านเว็บไม่ได้?**
> Apple ปิด API `getDisplayMedia` บน iOS Safari และ WKWebView ทุกรุ่น แอปเดียวที่แชร์หน้าจอ iPhone ได้ (เช่น Discord, Zoom) ต้องเป็น **Native iOS App** ที่ใช้ **ReplayKit Broadcast Upload Extension** ซึ่งต้องคอมไพล์ด้วย **Xcode บน macOS** (หรือ Cloud Build อย่าง Codemagic / GitHub Actions `macos-latest`)

## ขั้นตอนตั้งค่าใน Xcode (ใช้เวลา ~5 นาที)

1. ซิงก์โปรเจกต์ iOS บนเครื่อง Mac:
   ```bash
   npm install
   npm run build
   npx cap sync ios
   npx cap open ios
   ```
2. ใน Xcode เลือก Target **App**:
   - เปิดแท็บ **Signing & Capabilities** → กด **+ Capability** → เพิ่ม **App Groups**
   - เพิ่ม Group ID: `group.app.dissiew.voice`
   - ลากไฟล์ `ios-replaykit/NativeScreenSharePlugin.swift` เข้าไปในโฟลเดอร์ `App` และลงทะเบียนปลั๊กอินใน `AppDelegate` / `CAPBridgeViewController`
   - ตรวจสอบ `Info.plist` ให้มี `NSMicrophoneUsageDescription` และ `NSCameraUsageDescription`
3. เพิ่ม **Broadcast Upload Extension** Target:
   - ไปที่เมนู **File → New → Target → Broadcast Upload Extension**
   - ตั้งชื่อ Product Name: `BroadcastUpload` (Bundle ID: `app.dissiew.voice.BroadcastUpload`) — ไม่ต้องติ๊ก Include UI Extension
   - เปิด **Signing & Capabilities** ของ Target `BroadcastUpload` → เพิ่ม **App Groups** → ติ๊ก `group.app.dissiew.voice` ให้ตรงกับแอปหลัก
   - นำโค้ดจาก `ios-replaykit/SampleHandler.swift` ไปแทนที่ไฟล์ `SampleHandler.swift` ของ Target `BroadcastUpload`
4. กด **Run (⌘R)** ลง iPhone — เมื่อกดปุ่ม **แชร์จอ** ในแอป Dissiew จะมีหน้าต่าง **Start Broadcast** ของ iOS เด้งขึ้นมาให้เริ่มแชร์หน้าจอได้ทันทีเหมือน Discord!
