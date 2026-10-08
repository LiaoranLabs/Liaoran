import ExpoModulesCore
import SwiftUI
#if canImport(AlarmKit)
import AlarmKit
#endif

struct TaskAlarmRecord: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var triggerAt: Double = 0
  @Field var stopLabel: String = "Stop"
  @Field var snoozeLabel: String = "Later"
}

public class LiaoranTaskAlarmsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LiaoranTaskAlarms")

    AsyncFunction("getStatus") { () async -> String in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return await TaskAlarmScheduler.status() }
      #endif
      return "unsupported"
    }
    AsyncFunction("requestAuthorization") { () async throws -> Bool in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return try await TaskAlarmScheduler.authorize() }
      #endif
      return false
    }
    AsyncFunction("syncAlarms") { (alarms: [TaskAlarmRecord]) async throws in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { try await TaskAlarmScheduler.sync(alarms) }
      #endif
    }
  }
}

#if canImport(AlarmKit)
@available(iOS 26.0, *)
private struct TaskAlarmMetadata: AlarmMetadata {}

@available(iOS 26.0, *)
@MainActor
private enum TaskAlarmScheduler {
  static let storageKey = "liaoran.task-alarms"

  static func status() -> String {
    switch AlarmManager.shared.authorizationState {
    case .authorized: return "granted"
    case .denied: return "denied"
    case .notDetermined: return "notDetermined"
    @unknown default: return "unsupported"
    }
  }

  static func authorize() async throws -> Bool {
    try await AlarmManager.shared.requestAuthorization() == .authorized
  }

  static func sync(_ desired: [TaskAlarmRecord]) async throws {
    let manager = AlarmManager.shared
    var stored = UserDefaults.standard.dictionary(forKey: storageKey) as? [String: [String: Any]] ?? [:]
    if stored.isEmpty && desired.isEmpty { return }
    let desiredIDs = Set(desired.map(\.id))
    let existingIDs = Set(try manager.alarms.map(\.id))
    for id in stored.keys.filter({ !desiredIDs.contains($0) }) {
      if let uuid = UUID(uuidString: id), existingIDs.contains(uuid) {
        try manager.cancel(id: uuid)
      }
      stored.removeValue(forKey: id)
      UserDefaults.standard.set(stored, forKey: storageKey)
    }
    for alarm in desired {
      guard let id = UUID(uuidString: alarm.id) else { continue }
      let isPast = alarm.triggerAt <= Date().timeIntervalSince1970 * 1000
      // Dismissed alarms stay acknowledged until their task time changes.
      if let previous = stored[alarm.id], previous["triggerAt"] as? Double == alarm.triggerAt,
        (isPast || (previous["title"] as? String == alarm.title && existingIDs.contains(id))) {
        continue
      }
      if existingIDs.contains(id) { try manager.cancel(id: id) }
      stored.removeValue(forKey: alarm.id)
      UserDefaults.standard.set(stored, forKey: storageKey)
      let date = Date(timeIntervalSince1970: alarm.triggerAt / 1000)
      guard date > Date() else { continue }
      guard status() == "granted" else {
        throw NSError(domain: "LiaoranTaskAlarms", code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Alarm permission is required"])
      }
      let stop = AlarmButton(text: LocalizedStringResource(stringLiteral: alarm.stopLabel),
        textColor: .white, systemImageName: "stop.circle")
      let attributes = AlarmAttributes<TaskAlarmMetadata>(
        presentation: AlarmPresentation(alert: AlarmPresentation.Alert(
          title: LocalizedStringResource(stringLiteral: alarm.title), stopButton: stop)),
        metadata: TaskAlarmMetadata(), tintColor: .blue)
      let config = AlarmManager.AlarmConfiguration<TaskAlarmMetadata>.alarm(
        schedule: .fixed(date), attributes: attributes,
        stopIntent: nil, secondaryIntent: nil, sound: .default)
      try await manager.schedule(id: id, configuration: config)
      stored[alarm.id] = ["triggerAt": alarm.triggerAt, "title": alarm.title]
      UserDefaults.standard.set(stored, forKey: storageKey)
    }
  }
}
#endif
