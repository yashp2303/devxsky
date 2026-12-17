// devx-native — VisionSky macOS native daemon.
// Protocol: newline-delimited JSON on stdin/stdout.
//   request : {"id":1,"cmd":"click","x":100,"y":200}
//   response: {"id":1,"ok":true,"data":{...}}  |  {"id":1,"ok":false,"error":"..."}
//   event   : {"event":"takeover","kind":"mouse"} | {"event":"estop"} (unsolicited)
// All coordinates are in global screen POINTS (top-left origin).
import Foundation
import AppKit
import ApplicationServices
import CoreGraphics
import ScreenCaptureKit
import ImageIO
import UniformTypeIdentifiers
import VideoToolbox
import CoreMedia

// ---- own the privacy permissions ----
// macOS checks Accessibility and Screen Recording against the "responsible process": the app that started VisionSky
// (Warp, Terminal, Orca, Electron…). That made permissions depend on which terminal launched it. Re-launch ourselves
// with responsibility disclaimed (as devx-voice does), so the grant belongs to this signed helper and holds whatever
// started it. stdin/stdout are inherited; signals are forwarded; the child exits if the wrapper dies.
typealias DisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
if ProcessInfo.processInfo.environment["DEVX_NATIVE_CHILD"] == nil, ProcessInfo.processInfo.environment["DEVX_NO_DISCLAIM"] == nil,
   let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") {
    var attr: posix_spawnattr_t? = nil
    posix_spawnattr_init(&attr)
    _ = unsafeBitCast(sym, to: DisclaimFn.self)(&attr, 1)
    setenv("DEVX_NATIVE_CHILD", String(getpid()), 1)
    // after the re-spawn our parent is this shim, not the app: hand the app's pid on so the capture filter still excludes its windows
    if ProcessInfo.processInfo.environment["DEVX_EXCLUDE_PID"] == nil { setenv("DEVX_EXCLUDE_PID", String(getppid()), 1) }
    let exe = Bundle.main.executablePath ?? CommandLine.arguments[0]
    var argv: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) } + [nil]
    var child: pid_t = 0
    if posix_spawn(&child, exe, nil, &attr, &argv, environ) == 0 {
        var sources: [DispatchSourceSignal] = []
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let s = DispatchSource.makeSignalSource(signal: sig, queue: .global())
            s.setEventHandler { kill(child, sig) }; s.resume(); sources.append(s)
        }
        DispatchQueue.global().async {
            var status: Int32 = 0
            while waitpid(child, &status, 0) == -1 && errno == EINTR {}
            exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 1)
        }
        dispatchMain()
    }
    // spawn failed: fall through and run in-process (permissions then follow the launching app, as before)
}
if let p = ProcessInfo.processInfo.environment["DEVX_NATIVE_CHILD"].flatMap({ pid_t($0) }) {
    let t = DispatchSource.makeTimerSource(queue: .global()); t.schedule(deadline: .now() + 1, repeating: 1)
    t.setEventHandler { if getppid() != p { exit(0) } }; t.resume()
    _ = Unmanaged.passRetained(t as AnyObject)
}

setvbuf(stdout, nil, _IOLBF, 0)
// Opt out of App Nap / timer coalescing: stop & takeover detection must stay at ~15 ms even when we are a background process.
let napToken = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical, .idleSystemSleepDisabled], reason: "VisionSky safety watcher")

func emit(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
          let s = String(data: d, encoding: .utf8) else { return }
    print(s)
}

// ---------- agent-action bookkeeping (for takeover detection) ----------
final class AgentState {
    static let shared = AgentState()
    var lastPos: CGPoint? = nil          // where the agent last put the cursor
    var busyUntil = Date.distantPast     // keyboard/mouse is "ours" until this time
    var armed = false                    // takeover watching enabled
    var yielded = false
    func markBusy(_ s: TimeInterval = 0.25) { busyUntil = Date().addingTimeInterval(s) }
    var isBusy: Bool { Date() < busyUntil }
}

let src = CGEventSource(stateID: .combinedSessionState)

func mouse(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 1) {
    guard let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: button) else { return }
    e.setIntegerValueField(.mouseEventClickState, value: clicks)
    e.post(tap: .cghidEventTap)
}

var moveSteps = 4          // cursor speed: 1 = instant warp, 4 = fast (default), 12 = smooth/visible
func moveTo(_ p: CGPoint, steps requested: Int? = nil) {
    let steps = max(1, requested ?? moveSteps)
    AgentState.shared.markBusy(0.5)
    let from = CGEvent(source: nil)?.location ?? p
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let q = CGPoint(x: from.x + (p.x - from.x) * t, y: from.y + (p.y - from.y) * t)
        mouse(.mouseMoved, q)
        AgentState.shared.lastPos = q
        usleep(2500)
    }
}

func click(_ p: CGPoint, button: CGMouseButton = .left, count: Int = 1) {
    moveTo(p)
    let (down, up): (CGEventType, CGEventType) = button == .right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp)
    for n in 1...count {
        AgentState.shared.markBusy(0.3)
        mouse(down, p, button, clicks: Int64(n)); usleep(18000)
        mouse(up, p, button, clicks: Int64(n)); usleep(count > 1 ? 40000 : 15000)
    }
    AgentState.shared.lastPos = p
}

func drag(_ a: CGPoint, _ b: CGPoint) {
    moveTo(a)
    mouse(.leftMouseDown, a); usleep(60000)
    for i in 1...14 {
        let t = Double(i) / 14
        let q = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        AgentState.shared.markBusy(0.4)
        mouse(.leftMouseDragged, q); AgentState.shared.lastPos = q; usleep(12000)
    }
    mouse(.leftMouseUp, b)
}

func scroll(dx: Int32, dy: Int32) {
    AgentState.shared.markBusy(0.4)
    CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)?.post(tap: .cghidEventTap)
}

func typeText(_ s: String) {
    for ch in s {
        AgentState.shared.markBusy(0.3)
        let u = Array(String(ch).utf16)
        let d = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true)
        d?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u); d?.post(tap: .cghidEventTap)
        let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false)
        up?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u); up?.post(tap: .cghidEventTap)
        usleep(3000)
    }
}

let keyCodes: [String: CGKeyCode] = [
    "a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,
    "1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,
    "i":34,"p":35,"return":36,"enter":36,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,
    "tab":48,"space":49,"`":50,"delete":51,"backspace":51,"forwarddelete":117,"escape":53,"esc":53,
    "left":123,"right":124,"down":125,"up":126,"home":115,"end":119,"pageup":116,"pagedown":121,
    "f13":105,"f1":122,"f2":120,"f3":99,"f4":118,"f5":96,"f6":97,"f7":98,"f8":100,"f9":101,"f10":109,"f11":103,"f12":111,
]

func pressKey(_ combo: String) -> Bool {
    var flags = CGEventFlags()
    var key: CGKeyCode? = nil
    for part in combo.lowercased().split(separator: "+").map(String.init) {
        switch part {
        case "cmd", "command", "super": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option", "opt": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        default: key = keyCodes[part]
        }
    }
    guard let k = key else { return false }
    AgentState.shared.markBusy(0.3)
    let d = CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: true); d?.flags = flags; d?.post(tap: .cghidEventTap)
    usleep(25000)
    let u = CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: false); u?.flags = flags; u?.post(tap: .cghidEventTap)
    return true
}

// ---------- live frontmost app ----------
// NSWorkspace.frontmostApplication is only refreshed by AppKit notifications, which a long-lived CLI daemon never
// processes — it goes stale. Ask the Accessibility server (live), falling back to the top on-screen window's owner.
func frontPid() -> pid_t? {
    let sys = AXUIElementCreateSystemWide()
    var v: CFTypeRef?
    if AXUIElementCopyAttributeValue(sys, kAXFocusedApplicationAttribute as CFString, &v) == .success, let el = v {
        var pid: pid_t = 0
        // Background agents (Siri, Spotlight, menu-bar extras) can hold AX focus without owning a window; they are not
        // the app the user is looking at, so only accept a regular (Dock) app here.
        if AXUIElementGetPid(el as! AXUIElement, &pid) == .success, pid > 0,
           NSRunningApplication(processIdentifier: pid)?.activationPolicy == .regular { return pid }
    }
    let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return l.first(where: { ($0[kCGWindowLayer as String] as? Int) == 0 })?[kCGWindowOwnerPID as String] as? pid_t
}
func frontApp() -> NSRunningApplication? { frontPid().flatMap { NSRunningApplication(processIdentifier: $0) } }

// ---------- activation ----------
// macOS 14+ "cooperative activation" ignores activate() requests from background processes. Setting AXFrontmost through
// the Accessibility API (what window managers do) is honoured; we verify and fall back to `open -a`.
// Private SkyLight activation (same technique as the open-source AltTab switcher). Undocumented API: guarded by dlsym,
// skipped if unavailable; every step is verified and followed by public fallbacks.
typealias SLSetFront = @convention(c) (UnsafeMutableRawPointer, UInt32, UInt32) -> Int32
typealias SLPostRec = @convention(c) (UnsafeMutableRawPointer, UnsafeMutableRawPointer) -> Int32
typealias GetPSNFn = @convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32
let skyLight = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
let appServices = dlopen("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", RTLD_LAZY)
let slSetFront = dlsym(skyLight, "_SLPSSetFrontProcessWithOptions").map { unsafeBitCast($0, to: SLSetFront.self) }
let slPost = dlsym(skyLight, "SLPSPostEventRecordTo").map { unsafeBitCast($0, to: SLPostRec.self) }
let getPSN = dlsym(appServices, "GetProcessForPID").map { unsafeBitCast($0, to: GetPSNFn.self) }
func topWindowID(_ pid: pid_t) -> UInt32 {
    for opts: CGWindowListOption in [[.optionOnScreenOnly, .excludeDesktopElements], [.excludeDesktopElements]] {
        let l = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] ?? []
        if let w = l.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 && (($0[kCGWindowBounds as String] as? [String: Any])?["Height"] as? Double ?? 0) > 50 }) {
            return (w[kCGWindowNumber as String] as? NSNumber)?.uint32Value ?? 0 }
    }
    return 0
}
func skyActivate(_ pid: pid_t) {
    guard let setFront = slSetFront, let post = slPost, let gp = getPSN else { return }
    var psn = [UInt32](repeating: 0, count: 2)
    guard psn.withUnsafeMutableBytes({ gp(pid, $0.baseAddress!) }) == 0 else { return }
    let wid = topWindowID(pid)
    _ = psn.withUnsafeMutableBytes { setFront($0.baseAddress!, wid, 0x200) }           // kCPSUserGenerated
    if wid != 0 {                                                                        // make that window key
        var b = [UInt8](repeating: 0, count: 0xf8); b[0x04] = 0xf8; b[0x3a] = 0x10
        withUnsafeBytes(of: wid) { for i in 0..<4 { b[0x3c + i] = $0[i] } }
        for i in 0..<0x10 { b[0x20 + i] = 0xff }
        for k: UInt8 in [1, 2] { b[0x08] = k; _ = psn.withUnsafeMutableBytes { p in b.withUnsafeMutableBytes { post(p.baseAddress!, $0.baseAddress!) } } }
    }
}
func skyActivateNoWindow(_ pid: pid_t) {
    guard let setFront = slSetFront, let gp = getPSN else { return }
    var psn = [UInt32](repeating: 0, count: 2)
    guard psn.withUnsafeMutableBytes({ gp(pid, $0.baseAddress!) }) == 0 else { return }
    _ = psn.withUnsafeMutableBytes { setFront($0.baseAddress!, 0, 0x200) }
}
/// What a person does: ⌘Space, type the app name, Return. Real HID events count as user-initiated activation.
func spotlightSwitch(_ name: String, pid: pid_t) -> Bool {
    guard pressKey("cmd+space") else { return false }
    usleep(280_000); typeText(name); usleep(350_000)
    _ = pressKey("return")
    return isFront(pid, waitMs: 1200)
}
func isFront(_ pid: pid_t, waitMs: Int) -> Bool {
    for _ in 0..<max(1, waitMs / 10) { if frontPid() == pid { return true }; usleep(10_000) }
    return false
}
@discardableResult
func activate(pid: pid_t, fallbackPath: String? = nil) -> Bool {
    if isFront(pid, waitMs: 10) { return true }
    skyActivate(pid); if isFront(pid, waitMs: 200) { return true }
    skyActivateNoWindow(pid); if isFront(pid, waitMs: 200) { return true }
    let el = AXUIElementCreateApplication(pid)
    for attempt in 0..<3 {
        AXUIElementSetAttributeValue(el, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        var wins: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, kAXWindowsAttribute as CFString, &wins) == .success, let w = (wins as? [AXUIElement])?.first {
            AXUIElementPerformAction(w, kAXRaiseAction as CFString)
        }
        for _ in 0..<20 { if frontPid() == pid { return true }; usleep(15_000) }
        if attempt == 0, let app = NSRunningApplication(processIdentifier: pid) { _ = dockPress(app) }
        if attempt == 1, let app = NSRunningApplication(processIdentifier: pid), let name = app.localizedName, spotlightSwitch(name, pid: pid) { return true }
        if attempt == 2, let path = fallbackPath {
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = ["-a", path]; try? p.run(); p.waitUntilExit()
        }
    }
    return frontPid() == pid
}
/// Press the app's Dock item through Accessibility — the Dock performs a genuine user-initiated activation.
func dockPress(_ app: NSRunningApplication) -> Bool {
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first else { return false }
    let root = AXUIElementCreateApplication(dock.processIdentifier)
    let names = Set([app.localizedName, app.bundleURL?.deletingPathExtension().lastPathComponent].compactMap { $0?.lowercased() })
    var lists: CFTypeRef?
    guard AXUIElementCopyAttributeValue(root, kAXChildrenAttribute as CFString, &lists) == .success, let ls = lists as? [AXUIElement] else { return false }
    for l in ls {
        var items: CFTypeRef?
        guard AXUIElementCopyAttributeValue(l, kAXChildrenAttribute as CFString, &items) == .success, let its = items as? [AXUIElement] else { continue }
        for it in its {
            var t: CFTypeRef?
            if AXUIElementCopyAttributeValue(it, kAXTitleAttribute as CFString, &t) == .success, let title = t as? String, names.contains(title.lowercased()) {
                return AXUIElementPerformAction(it, kAXPressAction as CFString) == .success
            }
        }
    }
    return false
}
func runningApp(bundleURL: URL) -> NSRunningApplication? {
    NSWorkspace.shared.runningApplications.first { $0.bundleURL?.standardizedFileURL == bundleURL.standardizedFileURL }
}
func waitRunning(_ find: () -> NSRunningApplication?, ms: Int = 6000) -> NSRunningApplication? {
    for _ in 0..<(ms / 50) { if let a = find(), !a.isTerminated, a.processIdentifier > 0 { return a }; usleep(50_000) }
    return nil
}

// ---------- observation ----------
func frontInfo() -> [String: Any] {
    guard let app = frontApp() else { return [:] }
    var out: [String: Any] = ["app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": Int(app.processIdentifier)]
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    var win: CFTypeRef?
    if AXUIElementCopyAttributeValue(ax, kAXFocusedWindowAttribute as CFString, &win) == .success, let w = win {
        var t: CFTypeRef?
        if AXUIElementCopyAttributeValue(w as! AXUIElement, kAXTitleAttribute as CFString, &t) == .success { out["windowTitle"] = t as? String ?? "" }
    }
    return out
}

func axString(_ e: AXUIElement, _ a: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success else { return nil }
    return v as? String
}
func axFrame(_ e: AXUIElement) -> CGRect? {
    var pv: CFTypeRef?, sv: CFTypeRef?
    guard AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &pv) == .success,
          AXUIElementCopyAttributeValue(e, kAXSizeAttribute as CFString, &sv) == .success else { return nil }
    var p = CGPoint.zero, s = CGSize.zero
    AXValueGetValue(pv as! AXValue, .cgPoint, &p); AXValueGetValue(sv as! AXValue, .cgSize, &s)
    return CGRect(origin: p, size: s)
}

var enhancedPids = Set<pid_t>()
func axDump(limit: Int, appName: String? = nil) -> [[String: Any]] {
    let named = appName.flatMap { n in NSWorkspace.shared.runningApplications.first { $0.localizedName?.lowercased() == n.lowercased() && $0.activationPolicy == .regular } }
    guard let app = named ?? frontApp() else { return [] }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    // Chromium/Electron apps only build their accessibility tree when asked (Slack, VS Code, Chrome, Discord...).
    if !enhancedPids.contains(app.processIdentifier) {
        enhancedPids.insert(app.processIdentifier)
        if AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success { usleep(150_000) }
    }
    var out: [[String: Any]] = []
    let interesting: Set<String> = ["AXButton","AXTextField","AXTextArea","AXCheckBox","AXRadioButton","AXMenuItem","AXMenuBarItem","AXLink","AXPopUpButton","AXTab","AXComboBox","AXSlider","AXStaticText"]
    func walk(_ e: AXUIElement, _ depth: Int) {
        if out.count >= limit || depth > 30 { return }
        if let role = axString(e, kAXRoleAttribute as String), interesting.contains(role), let f = axFrame(e), f.width > 1, f.height > 1 {
            let label = axString(e, kAXTitleAttribute as String) ?? axString(e, kAXDescriptionAttribute as String) ?? axString(e, kAXValueAttribute as String) ?? ""
            if !(role == "AXStaticText" && label.isEmpty) {
                out.append(["role": role, "label": String(label.prefix(80)), "x": Int(f.midX), "y": Int(f.midY), "w": Int(f.width), "h": Int(f.height)])
            }
        }
        var kids: CFTypeRef?
        if AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &kids) == .success, let arr = kids as? [AXUIElement] {
            for k in arr { walk(k, depth + 1) }
        }
    }
    walk(root, 0)
    return out
}

func screenInfo() -> [[String: Any]] {
    NSScreen.screens.enumerated().map { (i, s) in
        let f = s.frame
        return ["index": i, "x": Int(f.origin.x), "y": Int(f.origin.y), "w": Int(f.width), "h": Int(f.height), "scale": s.backingScaleFactor]
    }
}

func screenshot(path: String, maxWidth: Int) -> [String: Any] {
    let tmp = path + ".full.png"
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    p.arguments = ["-x", "-m", "-t", "png", tmp]
    let err = Pipe(); p.standardError = err
    do { try p.run() } catch { return ["error": "screencapture failed to launch"] }
    p.waitUntilExit()
    guard FileManager.default.fileExists(atPath: tmp), p.terminationStatus == 0 else {
        return ["error": "screencapture failed (Screen Recording permission missing?)"]
    }
    let s = Process(); s.executableURL = URL(fileURLWithPath: "/usr/bin/sips")
    s.arguments = ["-Z", String(maxWidth), "-s", "format", "jpeg", "-s", "formatOptions", "60", tmp, "--out", path]
    s.standardOutput = FileHandle.nullDevice; s.standardError = FileHandle.nullDevice
    try? s.run(); s.waitUntilExit()
    try? FileManager.default.removeItem(atPath: tmp)
    guard let img = NSImage(contentsOfFile: path), let main = NSScreen.main else { return ["error": "decode failed"] }
    let rep = img.representations.first
    let w = rep?.pixelsWide ?? Int(img.size.width), h = rep?.pixelsHigh ?? Int(img.size.height)
    return ["path": path, "width": w, "height": h, "screenWidth": Int(main.frame.width), "screenHeight": Int(main.frame.height)]
}


// ---------- continuous capture (ScreenCaptureKit) ----------
// A persistent SCStream keeps the latest frame in memory (~10 fps, pre-scaled). VisionSky's own windows
// (parent Electron process) are excluded from capture, so overlays/pill never enter the model's view.
final class FrameStream: NSObject, SCStreamOutput, SCStreamDelegate {
    static let shared = FrameStream()
    private var stream: SCStream?
    private let lock = NSLock()
    private var latest: CGImage?
    private var latestAt = Date.distantPast
    private(set) var running = false
    var width = 1280, height = 832, screenW = 0, screenH = 0
    let q = DispatchQueue(label: "devx.sck")

    func start(maxWidth: Int, excludePid: pid_t) -> String? {
        if running { return nil }
        let sem = DispatchSemaphore(value: 0)
        var content: SCShareableContent?; var cerr: Error?
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { c, e in content = c; cerr = e; sem.signal() }
        if sem.wait(timeout: .now() + 5) == .timedOut { return "SCShareableContent timed out" }
        guard let content = content, let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first else {
            return "no display / screen recording denied: \(cerr?.localizedDescription ?? "")" }
        let excluded = content.applications.filter { $0.processID == excludePid || $0.processID == getpid() }
        if ProcessInfo.processInfo.environment["DEVX_DEBUG"] != nil { FileHandle.standardError.write("sck: exclude pid \(excludePid) → \(excluded.map { "\($0.processID) \($0.bundleIdentifier)" }); windows of pid: \(content.windows.filter { $0.owningApplication?.processID == excludePid }.count)\n".data(using: .utf8)!) }
        let filter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])
        let cfg = SCStreamConfiguration()
        screenW = display.width; screenH = display.height
        width = min(maxWidth, display.width * 2); height = Int(Double(width) * Double(display.height) / Double(display.width))
        cfg.width = width; cfg.height = height
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 10)
        cfg.pixelFormat = kCVPixelFormatType_32BGRA; cfg.showsCursor = true; cfg.queueDepth = 3
        let st = SCStream(filter: filter, configuration: cfg, delegate: self)
        do { try st.addStreamOutput(self, type: .screen, sampleHandlerQueue: q) } catch { return "addStreamOutput: \(error)" }
        var serr: String?
        let s2 = DispatchSemaphore(value: 0)
        st.startCapture { e in if let e = e { serr = "startCapture: \(e.localizedDescription)" }; s2.signal() }
        if s2.wait(timeout: .now() + 5) == .timedOut { return "startCapture timed out" }
        if let e = serr { return e }
        stream = st; running = true; return nil
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sb.isValid,
              let att = (CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first,
              let raw = att[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let px = CMSampleBufferGetImageBuffer(sb) else { return }
        var img: CGImage?
        VTCreateCGImageFromCVPixelBuffer(px, options: nil, imageOut: &img)
        guard let i = img else { return }
        lock.lock(); latest = i; latestAt = Date(); lock.unlock()
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) { running = false; self.stream = nil }
    /** Frame newer than `after` if one arrives within `waitMs`; else the latest (unchanged screen → SCK sends no frames). */
    func frame(after: Date, waitMs: Int) -> (CGImage, Bool)? {
        let deadline = Date().addingTimeInterval(Double(waitMs) / 1000)
        while true {
            lock.lock(); let img = latest, at = latestAt; lock.unlock()
            if let i = img, at > after { return (i, true) }
            if Date() > deadline { if let i = img { return (i, false) }; return nil }
            usleep(8000)
        }
    }
    func stop() { stream?.stopCapture(completionHandler: nil); stream = nil; running = false }
}

func jpeg(_ img: CGImage, path: String, quality: Double) -> Bool {
    guard let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return false }
    CGImageDestinationAddImage(dst, img, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(dst)
}

var lastInputAt = Date.distantPast   // time of last agent input event; post-action frames must be newer

func fastScreenshot(path: String, maxWidth: Int, fresh: Bool) -> [String: Any]? {
    let fs = FrameStream.shared
    if !fs.running {
        let ppid = pid_t(ProcessInfo.processInfo.environment["DEVX_EXCLUDE_PID"].flatMap { Int32($0) } ?? getppid())
        if let e = fs.start(maxWidth: maxWidth, excludePid: ppid) { FileHandle.standardError.write((e + "\n").data(using: .utf8)!); return nil }
    }
    // After an input action, wait for a frame captured >=120 ms after it (lets the UI react); otherwise take latest.
    let after = fresh ? lastInputAt.addingTimeInterval(0.12) : Date.distantPast
    guard let (img, changed) = fs.frame(after: after, waitMs: fresh ? 450 : 1500) else { return nil }
    guard jpeg(img, path: path, quality: 0.6) else { return nil }
    guard let main = NSScreen.main else { return nil }
    return ["path": path, "width": img.width, "height": img.height, "screenWidth": Int(main.frame.width), "screenHeight": Int(main.frame.height), "engine": "sck", "newFrame": changed]
}

// ---------- takeover + emergency-stop watcher ----------
var watcherTimer: DispatchSourceTimer?
var hotkeySince: Date? = nil
var hotkeyFired = false
let hotkeyScan: [CGKeyCode] = (0...126).map { CGKeyCode($0) }.filter { !(54...63).contains($0) }   // every non-modifier key
func startWatcher() {
    var escDown = false
    var escTimes: [Date] = []
    var prevDown = Set<CGKeyCode>()
    let scanCodes: [CGKeyCode] = (0...126).map { CGKeyCode($0) }.filter { $0 != 53 && !(54...63).contains($0) }
    let wt = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "devx.watch", qos: .userInteractive))
    wt.schedule(deadline: .now(), repeating: .milliseconds(15), leeway: .milliseconds(2))
    watcherTimer = wt
    wt.setEventHandler {
        // Emergency stop: double-tap Escape (key state readable without special permission).
        let esc = CGEventSource.keyState(.combinedSessionState, key: 53)
        if esc && !escDown {
            escDown = true
            let now = Date()
            escTimes = escTimes.filter { now.timeIntervalSince($0) < 0.6 } + [now]
            if escTimes.count >= 2 { escTimes = []; emit(["event": "estop"]) }
        } else if !esc { escDown = false }

        // Activation hotkey: Fn + Option held together, alone, for 60 ms (no other key, no Cmd/Ctrl/Shift) → "hotkey".
        // Fires once per press. Fn+Option+arrow (text navigation) never fires because another key is down.
        let ks = { (c: CGKeyCode) in CGEventSource.keyState(.combinedSessionState, key: c) }
        let combo = ks(63) && (ks(58) || ks(61)) && !ks(55) && !ks(54) && !ks(59) && !ks(62) && !ks(56) && !ks(60)
            && !hotkeyScan.contains(where: ks)
        if combo {
            if hotkeySince == nil { hotkeySince = Date() }
            if !hotkeyFired, let t = hotkeySince, Date().timeIntervalSince(t) >= 0.06 { hotkeyFired = true; emit(["event": "hotkey", "name": "fn+option"]) }
        } else if !(ks(63) || ks(58) || ks(61)) { hotkeySince = nil; hotkeyFired = false }   // re-arm only after release
        else if !hotkeyFired { hotkeySince = nil }

        let st = AgentState.shared
        guard st.armed, !st.yielded else { prevDown = []; return }
        // Mouse takeover: cursor moved away from where the agent left it, while agent is idle-or-moving elsewhere.
        if let last = st.lastPos, let cur = CGEvent(source: nil)?.location, !st.isBusy {
            if hypot(cur.x - last.x, cur.y - last.y) > 60 {   // a deliberate grab, not a hand resting on the trackpad
                st.yielded = true; emit(["event": "takeover", "kind": "mouse", "from": [Int(last.x), Int(last.y)], "to": [Int(cur.x), Int(cur.y)]])
            }
        }
        // Keyboard takeover: a key went down that the agent did not issue (per-key state scan; no extra permission).
        var down = Set<CGKeyCode>()
        for c in scanCodes where CGEventSource.keyState(.combinedSessionState, key: c) { down.insert(c) }
        if !down.subtracting(prevDown).isEmpty && !st.isBusy {
            st.yielded = true; emit(["event": "takeover", "kind": "keyboard"])
        }
        prevDown = down
    }
    wt.resume()
}

// ---------- request dispatch ----------
func num(_ d: [String: Any], _ k: String) -> Double { (d[k] as? NSNumber)?.doubleValue ?? 0 }
func pt(_ d: [String: Any], _ kx: String = "x", _ ky: String = "y") -> CGPoint { CGPoint(x: num(d, kx), y: num(d, ky)) }

func handle(_ r: [String: Any]) -> [String: Any] {
    let cmd = r["cmd"] as? String ?? ""
    switch cmd {
    case "ping": return ["pong": true]
    case "request_permissions":   // first-run: triggers the system prompts (cannot grant them itself)
        let ax = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        let sr = CGPreflightScreenCaptureAccess() ? true : CGRequestScreenCaptureAccess()
        return ["accessibility": ax, "screenRecording": sr]
    case "permissions":
        return ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()]
    case "displays": return ["displays": screenInfo()]
    case "front": return frontInfo()
    case "ax": return ["elements": axDump(limit: Int(num(r, "limit") == 0 ? 120 : num(r, "limit")), appName: r["app"] as? String)]
    case "set_focused_value":   // write text straight into the focused field (no dropped keystrokes), then read it back
        guard let pid = frontPid() else { return ["ok": false] }
        let root = AXUIElementCreateApplication(pid)
        if !enhancedPids.contains(pid) { enhancedPids.insert(pid); if AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success { usleep(120_000) } }
        let want = r["value"] as? String ?? ""
        for _ in 0..<3 {
            var f: CFTypeRef?
            if AXUIElementCopyAttributeValue(root, kAXFocusedUIElementAttribute as CFString, &f) == .success, let el = f {
                let e = el as! AXUIElement
                AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, want as CFString)
                usleep(40_000)
                let got = axString(e, kAXValueAttribute as String) ?? ""
                if got == want || got == want.replacingOccurrences(of: "https://", with: "") { return ["ok": true, "value": got] }
            }
            usleep(60_000)
        }
        return ["ok": false]
    case "screenshot":
        let path = r["path"] as? String ?? NSTemporaryDirectory() + "devx-shot.jpg"
        if (r["engine"] as? String) != "legacy", let res = fastScreenshot(path: path, maxWidth: Int(num(r, "maxWidth") == 0 ? 1280 : num(r, "maxWidth")), fresh: (r["fresh"] as? Bool) ?? false) { return res }
        return screenshot(path: path, maxWidth: Int(num(r, "maxWidth") == 0 ? 1440 : num(r, "maxWidth")))
    case "cursor": let p = CGEvent(source: nil)?.location ?? .zero; return ["x": Int(p.x), "y": Int(p.y)]
    case "move": moveTo(pt(r)); return [:]
    case "click": click(pt(r)); return [:]
    case "double_click": click(pt(r), count: 2); return [:]
    case "right_click": click(pt(r), button: .right); return [:]
    case "drag": drag(pt(r, "x", "y"), pt(r, "x2", "y2")); return [:]
    case "scroll": scroll(dx: Int32(num(r, "dx")), dy: Int32(num(r, "dy"))); return [:]
    case "type": typeText(r["text"] as? String ?? ""); return [:]
    case "key":
        if !pressKey(r["combo"] as? String ?? "") { return ["error": "unknown key combo"] }
        return [:]
    case "open_app":
        let name = r["name"] as? String ?? ""
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = ["-a", name]
        let e = Pipe(); p.standardError = e; try? p.run(); p.waitUntilExit()
        if p.terminationStatus != 0 { return ["error": "cannot open app: \(name)"] }
        let n = name.lowercased()
        let match = { NSWorkspace.shared.runningApplications.first { ($0.localizedName?.lowercased() == n) || ($0.bundleURL?.deletingPathExtension().lastPathComponent.lowercased() == n) } }
        guard let app = waitRunning(match) else { return ["frontmost": false] }
        return ["app": app.localizedName ?? name, "frontmost": activate(pid: app.processIdentifier, fallbackPath: app.bundleURL?.path)]
    case "activate":
        let pid = pid_t(Int32(num(r, "pid")))
        return ["frontmost": activate(pid: pid)]
    case "open_url":   // http/https only; "browser:" opens the default browser itself
        let raw = r["url"] as? String ?? ""
        if raw == "browser:" {
            guard let app = NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!) else { return ["error": "no default browser"] }
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = ["-a", app.path]
            try? p.run(); p.waitUntilExit()
            if p.terminationStatus != 0 { return ["error": "could not open browser"] }
            let ok = waitRunning({ runningApp(bundleURL: app) }).map { activate(pid: $0.processIdentifier, fallbackPath: app.path) } ?? false
            return ["browser": app.deletingPathExtension().lastPathComponent, "frontmost": ok]
        }
        guard let u = URL(string: raw), let sch = u.scheme?.lowercased(), sch == "https" || sch == "http" else { return ["error": "only http(s) URLs may be opened"] }
        // /usr/bin/open (LaunchServices on behalf of the user) reliably brings the browser forward; NSWorkspace.open
        // from a background process is subject to macOS 14+ cooperative activation and may leave it behind.
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = [u.absoluteString]
        try? p.run(); p.waitUntilExit()
        if p.terminationStatus != 0 { return ["error": "could not open \(raw)"] }
        if let b = NSWorkspace.shared.urlForApplication(toOpen: u), let app = waitRunning({ runningApp(bundleURL: b) }) {
            let ok = activate(pid: app.processIdentifier, fallbackPath: b.path)
            return ["opened": raw, "app": app.localizedName ?? "", "frontmost": ok]
        }
        return ["opened": raw]
    case "idle":   // seconds since the last HID input of any kind (used to wait for a hands-off machine)
        let t = [CGEventType.mouseMoved, .keyDown, .leftMouseDown, .scrollWheel].map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min() ?? 0
        let s = { (e: CGEventType) in CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: e) }
        return ["seconds": t, "move": s(.mouseMoved), "click": min(s(.leftMouseDown), s(.rightMouseDown)), "key": s(.keyDown)]
    case "set_speed":
        switch r["speed"] as? String ?? "fast" { case "instant": moveSteps = 1; case "smooth": moveSteps = 12; default: moveSteps = 4 }
        return ["steps": moveSteps]
    case "arm":      // begin watching for user takeover
        AgentState.shared.armed = true; AgentState.shared.yielded = false
        AgentState.shared.lastPos = CGEvent(source: nil)?.location; return [:]
    case "disarm": AgentState.shared.armed = false; return [:]
    case "yield_clear": AgentState.shared.yielded = false; AgentState.shared.lastPos = CGEvent(source: nil)?.location; return [:]
    default: return ["error": "unknown cmd \(cmd)"]
    }
}

startWatcher()
let queue = DispatchQueue(label: "devx.cmd")
DispatchQueue.global().async {
    while let line = readLine() {
        guard let d = line.data(using: .utf8), let req = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { continue }
        let id = req["id"] ?? NSNull()
        // Refuse agent input while the user has taken over.
        let isInput = ["move","click","double_click","right_click","drag","scroll","type","key"].contains(req["cmd"] as? String ?? "")
        if isInput && AgentState.shared.yielded {
            emit(["id": id, "ok": false, "error": "user_has_control"]); continue
        }
        queue.sync {
            if isInput { lastInputAt = Date() }
            let data = handle(req)
            if isInput { lastInputAt = Date() }
            if let e = data["error"] as? String { emit(["id": id, "ok": false, "error": e]) }
            else { emit(["id": id, "ok": true, "data": data]) }
        }
    }
    exit(0)
}
RunLoop.main.run()
