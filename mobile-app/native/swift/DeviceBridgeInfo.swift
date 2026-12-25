// Swift Native Module bridge template for iOS hardware/security extensions.
// Ready to wire into an Expo Local Module when custom native capabilities are added.
import Foundation
import UIKit

public enum DeviceBridgeInfo {
    public static func getDeviceSummary() -> [String: String] {
        return [
            "name": UIDevice.current.name,
            "systemVersion": UIDevice.current.systemVersion,
            "model": UIDevice.current.model,
            "platform": "ios-swift"
        ]
    }
}
