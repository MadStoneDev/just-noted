// One stretch of listening with SpeechAnalyzer + SpeechTranscriber (iOS 26).
// The microphone goes straight into the analyzer, in memory: there is no file
// and no network in here, and SpeechTranscriber has no online mode.
import AVFoundation
import Speech

@available(iOS 26.0, *)
enum TranscriberModel {
  /// Guesses as well as finished phrases; not `fastResults`, which is quicker but less accurate.
  static func transcriber(_ locale: Locale) -> SpeechTranscriber {
    SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [])
  }

  static func locale(_ language: String) async -> Locale? {
    guard SpeechTranscriber.isAvailable else { return nil }
    return await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language))
  }

  static func check(_ language: String) async -> [String: String] {
    guard let locale = await locale(language) else { return ["state": "unavailable"] }
    let state: String
    switch await AssetInventory.status(forModules: [transcriber(locale)]) {
    case .installed: state = "ready"
    case .supported, .downloading: state = "download"
    case .unsupported: state = "unavailable"
    @unknown default: state = "unavailable"
    }
    // It may be a near one (another country's): the app decides whether that will do.
    return ["state": state, "language": locale.identifier(.bcp47)]
  }

  static func install(_ language: String) async -> Bool {
    guard let locale = await locale(language) else { return false }
    let modules: [any SpeechModule] = [transcriber(locale)]
    do {
      if let request = try await AssetInventory.assetInstallationRequest(supporting: modules) {
        try await request.downloadAndInstall()
      }
    } catch {
      return false
    }
    return await AssetInventory.status(forModules: modules) == .installed
  }
}

@available(iOS 26.0, *)
@MainActor
final class TranscriberRun {
  private enum Stage { case starting, listening, stopping, over }
  private struct NotReady: Error {}

  private let language: String
  private let send: (String, [String: Any]) -> Void
  private let audio = AVAudioEngine()
  private var stage = Stage.starting
  private var analyzer: SpeechAnalyzer?
  private var feed: MicFeed?
  private var results: Task<Void, Never>?
  private var observers: [NSObjectProtocol] = []

  init(language: String, send: @escaping (String, [String: Any]) -> Void) {
    self.language = language
    self.send = send
  }

  func start() {
    Task {
      do {
        try await open()
      } catch {
        fail("engine-failed", error.localizedDescription)
      }
    }
  }

  func stop() {
    switch stage {
    case .starting:
      // Nothing has been heard yet.
      abort()
    case .listening:
      stage = .stopping
      closeMicrophone()
      Task {
        // Ends the results too, once the last of them are out.
        try? await analyzer?.finalizeAndFinishThroughEndOfInput()
        await results?.value
        finish()
      }
    case .stopping, .over:
      break
    }
  }

  func abort() {
    guard stage != .over else { return }
    let analyzer = self.analyzer
    finish()
    Task { await analyzer?.cancelAndFinishNow() }
  }

  private func open() async throws {
    guard AVAudioApplication.shared.recordPermission == .granted else {
      fail("not-allowed", "Not permitted to record audio")
      return
    }
    guard let locale = await TranscriberModel.locale(language) else { throw NotReady() }
    let transcriber = TranscriberModel.transcriber(locale)
    guard await AssetInventory.status(forModules: [transcriber]) == .installed,
      let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
    else { throw NotReady() }
    // Stopped or aborted meanwhile: the microphone isn't opened.
    guard stage == .starting else { return }

    let analyzer = SpeechAnalyzer(modules: [transcriber])
    self.analyzer = analyzer
    results = Task { [weak self] in
      do {
        for try await result in transcriber.results {
          self?.heard(result)
        }
        self?.resultsEnded()
      } catch {
        self?.fail("engine-failed", error.localizedDescription)
      }
    }
    let (inputs, input) = AsyncStream<AnalyzerInput>.makeStream()
    try await analyzer.start(inputSequence: inputs)
    guard stage == .starting else { return }
    try await Self.openAudioSession()
    guard stage == .starting else { return }

    let microphone = audio.inputNode
    let micFormat = microphone.outputFormat(forBus: 0)
    guard micFormat.sampleRate > 0, micFormat.channelCount > 0 else {
      fail("audio-capture", "The audio input is busy")
      return
    }
    let feed = MicFeed(from: micFormat, to: format, into: input) { [weak self] level in
      DispatchQueue.main.async {
        MainActor.assumeIsolated { self?.volume(level) }
      }
    }
    guard let feed else { throw NotReady() }
    self.feed = feed
    feed.listen(to: microphone, format: micFormat)
    watchAudio()
    audio.prepare()
    do {
      try audio.start()
    } catch {
      fail("audio-capture", error.localizedDescription)
      return
    }
    stage = .listening
    send("start", [:])
  }

  /// Activating the session can take a while: not on the main thread.
  private nonisolated static func openAudioSession() async throws {
    try await Task.detached(priority: .userInitiated) {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
      try session.setActive(true, options: .notifyOthersOnDeactivation)
    }.value
  }

  private func watchAudio() {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
        let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
        guard type == .began else { return }
        MainActor.assumeIsolated { self?.fail("interrupted", "Audio session was interrupted") }
      })
    // Headphones plugged in or taken out: the engine stops. The app starts a new stretch, words kept.
    observers.append(
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: audio, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.audioChanged() }
      })
  }

  private func audioChanged() {
    guard stage == .listening, !audio.isRunning else { return }
    stop()
  }

  private func heard(_ result: SpeechTranscriber.Result) {
    guard stage == .listening || stage == .stopping else { return }
    var body: [String: Any] = ["transcript": String(result.text.characters), "isFinal": result.isFinal]
    let from = result.range.start.seconds
    let to = result.range.end.seconds
    if from.isFinite && to.isFinite {
      body["from"] = from
      body["to"] = to
    }
    send("result", body)
  }

  private func volume(_ level: Float) {
    if stage == .listening { send("volumechange", ["value": level]) }
  }

  private func resultsEnded() {
    switch stage {
    case .starting: fail("engine-failed", "Ended before it began")
    case .listening: abort()
    // stop() is waiting for this, and finishes.
    case .stopping, .over: break
    }
  }

  private func fail(_ code: String, _ message: String) {
    guard stage != .over else { return }
    send("error", ["error": code, "message": message])
    abort()
  }

  private func closeMicrophone() {
    audio.inputNode.removeTap(onBus: 0)
    audio.stop()
    feed?.finish()
    feed = nil
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers = []
  }

  private func finish() {
    guard stage != .over else { return }
    let hadMicrophone = feed != nil
    stage = .over
    if hadMicrophone { closeMicrophone() }
    results?.cancel()
    results = nil
    analyzer = nil
    send("end", [:])
  }
}

/// The microphone's buffers, converted to what the model takes. Called on the audio thread.
@available(iOS 26.0, *)
private final class MicFeed: @unchecked Sendable {
  private final class Once: @unchecked Sendable {
    var buffer: AVAudioPCMBuffer?
    init(_ buffer: AVAudioPCMBuffer?) { self.buffer = buffer }
  }

  private let converter: AVAudioConverter
  private let format: AVAudioFormat
  private let input: AsyncStream<AnalyzerInput>.Continuation
  private let onLevel: @Sendable (Float) -> Void
  private let lock = NSLock()
  private var finished = false

  init?(from mic: AVAudioFormat, to format: AVAudioFormat, into input: AsyncStream<AnalyzerInput>.Continuation, onLevel: @escaping @Sendable (Float) -> Void) {
    guard let converter = AVAudioConverter(from: mic, to: format) else { return nil }
    // No padding at the start, so the times stay exact.
    converter.primeMethod = .none
    self.converter = converter
    self.format = format
    self.input = input
    self.onLevel = onLevel
  }

  func listen(to node: AVAudioInputNode, format: AVAudioFormat) {
    node.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
      self?.take(buffer)
    }
  }

  /// No more audio: what the converter still holds goes in too.
  func finish() {
    lock.lock()
    defer { lock.unlock() }
    guard !finished else { return }
    finished = true
    convert(nil)
    input.finish()
  }

  private func take(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    defer { lock.unlock() }
    guard !finished else { return }
    convert(buffer)
    onLevel(Self.level(buffer))
  }

  private func convert(_ buffer: AVAudioPCMBuffer?) {
    let frames = Double(buffer?.frameLength ?? 4096) * format.sampleRate / converter.inputFormat.sampleRate
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames.rounded(.up)) + 64) else { return }
    let next = Once(buffer)
    let ending = buffer == nil
    var problem: NSError?
    let status = converter.convert(to: out, error: &problem) { _, has in
      guard let buffer = next.buffer else {
        has.pointee = ending ? .endOfStream : .noDataNow
        return nil
      }
      next.buffer = nil
      has.pointee = .haveData
      return buffer
    }
    if status != .error, out.frameLength > 0 { input.yield(AnalyzerInput(buffer: out)) }
  }

  /// How loud, on the other recogniser's scale: -2 (silence, -60 dB) to 10.
  private static func level(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let samples = buffer.floatChannelData?[0] else { return -2 }
    var peak: Float = 1e-7
    for i in stride(from: 0, to: Int(buffer.frameLength) * buffer.stride, by: buffer.stride) {
      peak = max(peak, abs(samples[i]))
    }
    return min(max((20 * log10(peak) + 60) / 60, 0), 1) * 12 - 2
  }
}
