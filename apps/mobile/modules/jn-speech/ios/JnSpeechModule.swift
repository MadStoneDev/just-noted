// Speak a note on iOS 26 and later: Apple's SpeechTranscriber, which only runs
// on the phone. The app picks it (src/speak/speech-engine.ts) where the phone
// has it and its model is installed; otherwise expo-speech-recognition's
// recogniser does the work. The events are the same as that library's, plus
// the audio each result is for (from / to, in seconds).
import ExpoModulesCore
import Foundation
import Speech

public class JnSpeechModule: Module {
  /// The TranscriberRun going on (a stored property can't have a type from iOS 26). Main thread only.
  private var run: AnyObject?

  public func definition() -> ModuleDefinition {
    Name("JnSpeech")

    Events("start", "result", "volumechange", "error", "end")

    OnDestroy {
      self.onMain { self.abortRun() }
    }

    // "ready": can be used now. "download": once its model is here. "unavailable": not on this phone, or not this language.
    AsyncFunction("check") { (language: String) async -> [String: String] in
      guard #available(iOS 26.0, *) else { return ["state": "unavailable"] }
      return await TranscriberModel.check(language)
    }

    // Has iOS fetch the language's model from Apple (nothing is sent but the request). True once it's installed.
    AsyncFunction("install") { (language: String) async -> Bool in
      guard #available(iOS 26.0, *) else { return false }
      return await TranscriberModel.install(language)
    }

    Function("start") { (language: String) -> Void in
      self.onMain { self.startRun(language) }
    }

    // The last words are settled first, then "end".
    Function("stop") { () -> Void in
      self.onMain {
        if #available(iOS 26.0, *), let run = self.run as? TranscriberRun {
          run.stop()
        } else {
          self.sendEvent("end", [:])
        }
      }
    }

    // The microphone is off now; nothing more is heard.
    Function("abort") { () -> Void in
      self.onMain { self.abortRun() }
    }
  }

  /// In the order they were asked for.
  private func onMain(_ work: @escaping @MainActor () -> Void) {
    DispatchQueue.main.async {
      MainActor.assumeIsolated { work() }
    }
  }

  @MainActor private func startRun(_ language: String) {
    abortRun()
    guard #available(iOS 26.0, *) else {
      sendEvent("error", ["error": "engine-failed", "message": "Needs iOS 26"])
      sendEvent("end", [:])
      return
    }
    let run = TranscriberRun(language: language) { [weak self] name, body in
      self?.sendEvent(name, body)
    }
    self.run = run
    run.start()
  }

  @MainActor private func abortRun() {
    if #available(iOS 26.0, *), let run = self.run as? TranscriberRun {
      run.abort()
    }
    run = nil
  }
}
