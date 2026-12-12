import Foundation
import Capacitor
import ReplayKit
import UIKit

/**
 * Capacitor Plugin for iOS Native Screen Sharing via ReplayKit Broadcast Upload Extension.
 * Receives JPEG frames written by SampleHandler.swift inside the shared App Group container.
 */
@objc(NativeScreenSharePlugin)
public class NativeScreenSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeScreenSharePlugin"
    public let jsName = "NativeScreenShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQuality", returnType: CAPPluginReturnPromise)
    ]

    // Must match the App Group enabled in both App target and Broadcast Extension target
    private let appGroupId = "group.app.dissiew.voice"
    private let broadcastExtensionBundleId = "app.dissiew.voice.BroadcastUpload"
    private var pollTimer: Timer?
    private var lastFrameTimestamp: Double = 0

    @objc func start(_ call: CAPPluginCall) {
        let defaults = UserDefaults(suiteName: appGroupId)
        defaults?.set(call.getInt("maxHeight") ?? 720, forKey: "dissiew_max_height")
        defaults?.set(call.getInt("fps") ?? 20, forKey: "dissiew_fps")
        defaults?.set(call.getInt("jpegQuality") ?? 68, forKey: "dissiew_jpeg_quality")
        defaults?.set(false, forKey: "dissiew_stop_requested")

        DispatchQueue.main.async {
            // Trigger native iOS System Broadcast Picker (RPSystemBroadcastPickerView)
            let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
            picker.preferredExtension = self.broadcastExtensionBundleId
            picker.showsMicrophoneButton = false
            for subview in picker.subviews {
                if let button = subview as? UIButton {
                    button.sendActions(for: .allTouchEvents)
                    break
                }
            }
            self.startPollingSharedFrames()
            call.resolve(["started": true])
        }
    }

    @objc func setQuality(_ call: CAPPluginCall) {
        let defaults = UserDefaults(suiteName: appGroupId)
        defaults?.set(call.getInt("maxHeight") ?? 720, forKey: "dissiew_max_height")
        defaults?.set(call.getInt("fps") ?? 20, forKey: "dissiew_fps")
        defaults?.set(call.getInt("jpegQuality") ?? 68, forKey: "dissiew_jpeg_quality")
        call.resolve()
    }

    @objc func stop(_ call: CAPPluginCall) {
        let defaults = UserDefaults(suiteName: appGroupId)
        defaults?.set(true, forKey: "dissiew_stop_requested")
        stopPollingSharedFrames()
        call.resolve()
    }

    private func startPollingSharedFrames() {
        stopPollingSharedFrames()
        guard let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) else {
            return
        }
        let frameURL = containerURL.appendingPathComponent("latest_frame.jpg")

        pollTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 20.0, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            let defaults = UserDefaults(suiteName: self.appGroupId)
            let ts = defaults?.double(forKey: "dissiew_frame_ts") ?? 0
            guard ts > self.lastFrameTimestamp else { return }
            self.lastFrameTimestamp = ts

            if let data = try? Data(contentsOf: frameURL) {
                let w = defaults?.integer(forKey: "dissiew_frame_w") ?? 720
                let h = defaults?.integer(forKey: "dissiew_frame_h") ?? 1280
                self.notifyListeners("frame", data: [
                    "data": data.base64EncodedString(),
                    "width": w,
                    "height": h
                ])
            }
        }
    }

    private func stopPollingSharedFrames() {
        pollTimer?.invalidate()
        pollTimer = nil
    }
}
