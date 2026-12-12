import ReplayKit
import CoreImage
import UIKit

/**
 * ReplayKit Broadcast Upload Extension sample handler for iOS.
 * Add a "Broadcast Upload Extension" target in Xcode (Bundle ID: app.dissiew.voice.BroadcastUpload)
 * with App Group "group.app.dissiew.voice" enabled, and replace its SampleHandler.swift with this file.
 */
class SampleHandler: RPBroadcastSampleHandler {
    private let appGroupId = "group.app.dissiew.voice"
    private let ciContext = CIContext(options: nil)
    private var lastSentTime: CFTimeInterval = 0

    override func broadcastStarted(withSetupInfo setupInfo: [String : NSObject]?) {
        let defaults = UserDefaults(suiteName: appGroupId)
        defaults?.set(false, forKey: "dissiew_stop_requested")
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }

        let defaults = UserDefaults(suiteName: appGroupId)
        if defaults?.bool(forKey: "dissiew_stop_requested") == true {
            finishBroadcastWithError(NSError(domain: "app.dissiew.voice", code: 0, userInfo: [
                NSLocalizedDescriptionKey: "หยุดแชร์หน้าจอจากแอป Dissiew"
            ]))
            return
        }

        let fps = max(5, min(24, defaults?.integer(forKey: "dissiew_fps") ?? 18))
        let now = CACurrentMediaTime()
        if now - lastSentTime < (1.0 / Double(fps)) {
            return
        }
        lastSentTime = now

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer),
              let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) else {
            return
        }

        let maxHeight = CGFloat(max(480, min(1280, defaults?.integer(forKey: "dissiew_max_height") ?? 720)))
        let jpegQuality = CGFloat(max(35, min(90, defaults?.integer(forKey: "dissiew_jpeg_quality") ?? 68))) / 100.0

        var ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        let extent = ciImage.extent
        let longSide = max(extent.width, extent.height)
        if longSide > maxHeight {
            let scale = maxHeight / longSide
            ciImage = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        }

        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent) else { return }
        let uiImage = UIImage(cgImage: cgImage)
        guard let jpegData = uiImage.jpegData(compressionQuality: jpegQuality) else { return }

        let frameURL = containerURL.appendingPathComponent("latest_frame.jpg")
        try? jpegData.write(to: frameURL, options: .atomic)
        defaults?.set(Int(ciImage.extent.width), forKey: "dissiew_frame_w")
        defaults?.set(Int(ciImage.extent.height), forKey: "dissiew_frame_h")
        defaults?.set(Date().timeIntervalSince1970, forKey: "dissiew_frame_ts")
    }
}
