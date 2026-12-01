// Background time for sending queued changes when the app leaves the
// foreground (PLAN.md §3, "Save on leave"). iOS suspends an app a few seconds
// after it goes to the background; a background task asks for more (about
// 30 s), ended as soon as the outbox is sent, or by iOS when time runs out.
import ExpoModulesCore
import UIKit

public class BackgroundTimeModule: Module {
  private var tasks: [String: UIBackgroundTaskIdentifier] = [:]
  private var seq = 0

  public func definition() -> ModuleDefinition {
    Name("BackgroundTime")

    AsyncFunction("begin") { (name: String) -> String in
      self.seq += 1
      let key = "\(name)-\(self.seq)"
      var id: UIBackgroundTaskIdentifier = .invalid
      id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
        // Out of time: end it, or iOS kills the app.
        UIApplication.shared.endBackgroundTask(id)
        self?.tasks.removeValue(forKey: key)
      }
      if id != .invalid { self.tasks[key] = id }
      return key
    }.runOnQueue(.main)

    AsyncFunction("end") { (key: String) in
      if let id = self.tasks.removeValue(forKey: key) {
        UIApplication.shared.endBackgroundTask(id)
      }
    }.runOnQueue(.main)
  }
}
