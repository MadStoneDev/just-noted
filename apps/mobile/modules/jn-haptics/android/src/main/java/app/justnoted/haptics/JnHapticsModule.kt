// JustNoted's haptics on Android (src/lib/haptics.ts): the phone's vibrator,
// directly. View.performHapticFeedback (expo-haptics'
// performAndroidHapticsAsync, through the window's decor view) can be dropped
// silently (some Samsung builds do, with touch vibration on), and expo-haptics'
// impactAsync is a raw 50 ms vibration at amplitude 30 of 255, too faint to
// feel on many phones. So:
//   - Android 10+: the predefined effects (EFFECT_CLICK / TICK / DOUBLE_CLICK),
//     tuned by the maker for its motor; Android plays a built-in fallback
//     pattern where a phone lacks one. Marked as touch feedback (Android 13+),
//     so they follow the phone's touch-vibration setting like any app's taps.
//   - Older: a short pulse at full strength (20 ms).
// play() returns how it played, for Settings → Testing.
package app.justnoted.haptics

import android.content.Context
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class JnHapticsModule : Module() {
  private fun vibrator(): Vibrator? {
    val ctx = appContext.reactContext ?: return null
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
  }

  override fun definition() = ModuleDefinition {
    Name("JnHaptics")

    Function("play") { kind: String -> play(kind) }
  }

  private fun play(kind: String): String {
    val v = vibrator() ?: return "no-vibrator"
    if (!v.hasVibrator()) return "no-vibrator"
    return try {
      val (effect, how) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val id = when (kind) {
          "select" -> VibrationEffect.EFFECT_TICK
          "warn" -> VibrationEffect.EFFECT_DOUBLE_CLICK
          else -> VibrationEffect.EFFECT_CLICK
        }
        Pair(VibrationEffect.createPredefined(id), "predefined")
      } else {
        Pair(pulse(v, kind), "pulse")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
      } else {
        v.vibrate(effect)
      }
      how
    } catch (e: Exception) {
      // A predefined effect refused: a plain pulse instead.
      try {
        v.vibrate(pulse(v, kind))
        "pulse"
      } catch (e2: Exception) {
        "failed: ${e2.message}"
      }
    }
  }

  private fun pulse(v: Vibrator, kind: String): VibrationEffect {
    val strong = if (v.hasAmplitudeControl()) 255 else VibrationEffect.DEFAULT_AMPLITUDE
    return when (kind) {
      "warn" -> VibrationEffect.createWaveform(longArrayOf(0, 30, 70, 30), intArrayOf(0, strong, 0, strong), -1)
      "select" -> VibrationEffect.createOneShot(12, strong)
      else -> VibrationEffect.createOneShot(20, strong)
    }
  }
}
