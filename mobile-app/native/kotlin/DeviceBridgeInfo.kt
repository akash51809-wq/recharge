// Kotlin Native Module bridge template for Android hardware/security extensions.
// Ready to wire into an Expo Local Module when custom native capabilities are added.
package com.easyrechargesolution.app.nativebridge

import android.os.Build

object DeviceBridgeInfo {
    fun getDeviceSummary(): Map<String, String> {
        return mapOf(
            "manufacturer" to (Build.MANUFACTURER ?: "unknown"),
            "model" to (Build.MODEL ?: "unknown"),
            "sdkInt" to Build.VERSION.SDK_INT.toString(),
            "platform" to "android-kotlin"
        )
    }
}
