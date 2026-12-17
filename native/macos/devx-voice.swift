// devx-voice — on-device, continuous speech-to-text for VisionSky.
// usage: devx-voice listen | devx-voice file <path> | devx-voice auth | devx-voice request
// stdout JSON lines: {"event":"ready"} {"event":"level","rms":0.1} {"event":"partial","text":".."} {"event":"final","text":".."} {"event":"error","message":".."}
// stdin: "stop" ends the session. In `listen` mode the mic stays open for the whole session; every pause
// (DEVX_SILENCE seconds, default 0.8) closes one utterance → "final", and a new recognition turn starts immediately.
import Foundation
import Speech
import AVFoundation

// ---- own the privacy permissions ----
// macOS charges a child's Speech/Mic request to the app that launched it (the "responsible process"). When that app
// lacks the usage strings (dev Electron, a terminal) the request is refused or the helper is killed and no dialog
// appears. Re-launch ourselves with responsibility disclaimed (what Terminal/Chromium do), so the permission belongs to
// this helper, whose embedded Info.plist carries the usage strings. stdin/stdout are inherited; signals are forwarded.
typealias DisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
if ProcessInfo.processInfo.environment["DEVX_VOICE_CHILD"] == nil,
   let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") {
    var attr: posix_spawnattr_t? = nil
    posix_spawnattr_init(&attr)
    _ = unsafeBitCast(sym, to: DisclaimFn.self)(&attr, 1)
    setenv("DEVX_VOICE_CHILD", String(getpid()), 1)
    let exe = Bundle.main.executablePath ?? CommandLine.arguments[0]
    var argv: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) } + [nil]
    var child: pid_t = 0
    if posix_spawn(&child, exe, nil, &attr, &argv, environ) == 0 {
        var sources: [DispatchSourceSignal] = []
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let src = DispatchSource.makeSignalSource(signal: sig, queue: .global())
            src.setEventHandler { kill(child, sig) }; src.resume(); sources.append(src)
        }
        DispatchQueue.global().async {
            var status: Int32 = 0
            while waitpid(child, &status, 0) == -1 && errno == EINTR {}
            exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 1)
        }
        dispatchMain()
    }
    // spawn failed: fall through and run in-process (old behaviour)
}
if let p = ProcessInfo.processInfo.environment["DEVX_VOICE_CHILD"].flatMap({ pid_t($0) }) {
    // the relaunched copy exits if its parent disappears (e.g. SIGKILL), so it never lingers holding the mic
    let t = DispatchSource.makeTimerSource(queue: .global()); t.schedule(deadline: .now() + 1, repeating: 1)
    t.setEventHandler { if getppid() != p { exit(0) } }; t.resume()
    _ = Unmanaged.passRetained(t as AnyObject)
}

setvbuf(stdout, nil, _IOLBF, 0)
func emit(_ o: [String: Any]) { if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) } }
let mode = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "listen"
// Language: DEVX_LOCALE, else the Mac's own language (e.g. en-IN: much better on Indian names and accents than en-US),
// else en-US. Prefer a locale that can run on-device.
let recognizer: SFSpeechRecognizer? = {
    let env = ProcessInfo.processInfo.environment["DEVX_LOCALE"].flatMap { $0.isEmpty ? nil : $0 }
    let sys = (Locale.preferredLanguages.first ?? Locale.current.identifier).replacingOccurrences(of: "_", with: "-")
    for id in [env, sys, Locale.current.identifier.replacingOccurrences(of: "_", with: "-"), "en-US"].compactMap({ $0 }) {
        if let r = SFSpeechRecognizer(locale: Locale(identifier: id)), r.isAvailable, env != nil || r.supportsOnDeviceRecognition { return r }
    }
    return SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
}()

func speechStatus() -> String {
    switch SFSpeechRecognizer.authorizationStatus() { case .authorized: return "authorized"; case .denied: return "denied"; case .restricted: return "restricted"; default: return "notDetermined" }
}
func micStatus() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) { case .authorized: return "authorized"; case .denied: return "denied"; case .restricted: return "restricted"; default: return "notDetermined" }
}
if mode == "auth" { emit(["speech": speechStatus(), "mic": micStatus(), "onDevice": recognizer?.supportsOnDeviceRecognition ?? false, "locale": recognizer?.locale.identifier ?? ""]); exit(0) }
if mode == "request" {   // first-run: shows the system prompts (it cannot grant them itself)
    let g = DispatchGroup()
    g.enter(); SFSpeechRecognizer.requestAuthorization { _ in g.leave() }
    g.enter(); AVCaptureDevice.requestAccess(for: .audio) { _ in g.leave() }
    _ = g.wait(timeout: .now() + 120)
    emit(["speech": speechStatus(), "mic": micStatus()]); exit(0)
}

guard SFSpeechRecognizer.authorizationStatus() == .authorized || {
    let s = DispatchSemaphore(value: 0); var ok = false
    SFSpeechRecognizer.requestAuthorization { ok = ($0 == .authorized); s.signal() }; s.wait(); return ok }() else {
    emit(["event": "error", "message": "Speech Recognition permission not granted (System Settings → Privacy & Security → Speech Recognition)"]); exit(3)
}
guard let rec = recognizer, rec.isAvailable else { emit(["event": "error", "message": "speech recognizer unavailable"]); exit(4) }

final class Turn {
    let req: SFSpeechRecognitionRequest
    var task: SFSpeechRecognitionTask?
    var text = ""; var lastChange = Date(); var done = false; var finalSent = false; let started = Date()
    init(_ r: SFSpeechRecognitionRequest) { req = r }
}
var current: Turn?
let lock = NSLock()

/// Emit the utterance once. Prefer the recognizer's own final result: after endAudio it re-scores the whole sentence,
/// which fixes words the running partials got wrong. Must hold lock.
func emitFinal(_ t: Turn, _ s: String) {
    if t.finalSent { return }; t.finalSent = true
    let x = s.trimmingCharacters(in: .whitespacesAndNewlines); if !x.isEmpty { emit(["event": "final", "text": x]) }
}
let vocab = (ProcessInfo.processInfo.environment["DEVX_VOCAB"] ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
let onDevice = ProcessInfo.processInfo.environment["DEVX_ONDEVICE"] != "0"
func begin(_ req: SFSpeechRecognitionRequest) -> Turn {
    let t = Turn(req)
    req.shouldReportPartialResults = true
    if onDevice && rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }   // audio never leaves the Mac (DEVX_ONDEVICE=0 allows Apple's servers)
    if #available(macOS 13, *) { req.taskHint = .dictation }
    if #available(macOS 13, *) { req.addsPunctuation = true }
    // bias the recognizer toward VisionSky's command vocabulary (measured: "tab" heard as "time", "paste" as "beast")
    req.contextualStrings = ["new tab", "close tab", "next tab", "previous tab", "reopen tab", "new window", "close window",
        "paste", "copy", "cut", "undo", "redo", "select all", "scroll down", "scroll up", "go back", "go forward", "reload",
        "stop", "pause", "resume", "open", "search", "Gmail", "YouTube", "Google Docs", "Google Drive", "Safari", "Chrome",
        "Calculator", "Finder", "Slack", "WhatsApp", "GitHub", "ChatGPT", "lofi"] + vocab   // + the user's own names/words
    t.task = rec.recognitionTask(with: req) { result, err in
        lock.lock(); defer { lock.unlock() }
        if let r = result {
            let s = r.bestTranscription.formattedString
            if !t.done { if s != t.text { t.text = s; t.lastChange = Date(); emit(["event": "partial", "text": s]) } }
            else if !s.isEmpty { t.text = s }                       // refinement after endAudio
            if r.isFinal { emitFinal(t, s.isEmpty ? t.text : s) }
        }
        if err != nil && t.done { emitFinal(t, t.text) }
        if err != nil && !t.done && t.text.isEmpty && mode == "file" { emit(["event": "error", "message": err!.localizedDescription]) }
    }
    return t
}
func close(_ t: Turn) {   // must hold lock
    if t.done { return }
    t.done = true
    (t.req as? SFSpeechAudioBufferRecognitionRequest)?.endAudio()   // → recognizer delivers its re-scored isFinal result
    if t.text.isEmpty { t.finalSent = true; t.task?.cancel(); return }
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.6) {      // fallback if the final result is slow
        lock.lock(); emitFinal(t, t.text); lock.unlock(); t.task?.cancel()
    }
}

if mode == "file" {
    guard CommandLine.arguments.count > 2 else { emit(["event": "error", "message": "no file"]); exit(2) }
    let t = begin(SFSpeechURLRecognitionRequest(url: URL(fileURLWithPath: CommandLine.arguments[2])))
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
        lock.lock(); if t.finalSent { lock.unlock(); exit(0) }; lock.unlock()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { lock.lock(); emitFinal(t, t.text); lock.unlock(); exit(0) }
    RunLoop.main.run()
}

if AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
    let s = DispatchSemaphore(value: 0); var ok = false
    AVCaptureDevice.requestAccess(for: .audio) { ok = $0; s.signal() }; s.wait()
    if !ok { emit(["event": "error", "message": "Microphone permission not granted (System Settings → Privacy & Security → Microphone)"]); exit(3) }
}

let engine = AVAudioEngine()
current = begin(SFSpeechAudioBufferRecognitionRequest())
var lastLevel = Date.distantPast
var lastLoud = Date(); var noiseFloor: Float = 0.004   // adaptive: speech = clearly above the room's background level
func installTap() {
    let input = engine.inputNode
    input.removeTap(onBus: 0)
    let fmt = input.outputFormat(forBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { buf, _ in
        lock.lock(); let t = current; lock.unlock()
        (t?.req as? SFSpeechAudioBufferRecognitionRequest)?.append(buf)
        if let ch = buf.floatChannelData?[0] {
            var s: Float = 0; let n = Int(buf.frameLength)
            for i in 0..<n { s += ch[i] * ch[i] }
            let rms = (s / Float(max(n, 1))).squareRoot()
            lock.lock()
            if rms < noiseFloor * 2.5 { noiseFloor = noiseFloor * 0.98 + rms * 0.02 }
            if rms > max(0.01, noiseFloor * 3) { lastLoud = Date() }
            lock.unlock()
            if Date().timeIntervalSince(lastLevel) > 0.05 { lastLevel = Date(); emit(["event": "level", "rms": Double(rms)]) }
        }
    }
}
installTap()
do { try engine.start(); emit(["event": "ready"]) } catch { emit(["event": "error", "message": "audio engine: \(error.localizedDescription)"]); exit(5) }
// input device changed (headphones plugged, Bluetooth switch): rebuild the tap with the new format and restart the engine
NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { _ in
    engine.stop(); installTap()
    do { try engine.start() } catch {
        Thread.sleep(forTimeInterval: 0.5)
        do { try engine.start() } catch { emit(["event": "error", "message": "audio engine restart: \(error.localizedDescription)"]) }
    }
}

let silence = Double(ProcessInfo.processInfo.environment["DEVX_SILENCE"] ?? "1.0") ?? 1.0
Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
    lock.lock(); defer { lock.unlock() }
    guard let t = current else { return }
    let idle = Date().timeIntervalSince(t.lastChange), quiet = Date().timeIntervalSince(lastLoud)
    // the utterance ends when no new words AND the mic is quiet (still talking while the recognizer lags ≠ a pause);
    // a noisy room (music, fan) cannot hold it open forever: no new words for 3× the pause also ends it
    if !t.text.isEmpty && ((idle > silence && quiet > silence * 0.7) || idle > silence * 3) {
        close(t); current = begin(SFSpeechAudioBufferRecognitionRequest())          // next utterance, mic stays open
    } else if t.text.isEmpty && Date().timeIntervalSince(t.started) > 50 {           // recognizer tasks cap at ~1 min: recycle quietly
        t.done = true; t.task?.cancel(); current = begin(SFSpeechAudioBufferRecognitionRequest())
    } else if Date().timeIntervalSince(t.started) > 55 {                             // long continuous speech: flush before Apple cuts it
        close(t); current = begin(SFSpeechAudioBufferRecognitionRequest())
    }
}
DispatchQueue.global().async {
    while let l = readLine() { if l.hasPrefix("stop") { break } }
    lock.lock(); if let t = current { close(t) }; lock.unlock()
    engine.stop(); exit(0)
}
RunLoop.main.run()
