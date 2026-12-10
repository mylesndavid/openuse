// ou-input: tiny macOS input helper for Open Use.
// Reads one JSON request per line on stdin, writes one JSON response per line on stdout.
// Coordinates are global display points (top-left of the main display is 0,0).

import Foundation
import CoreGraphics
import ApplicationServices
import AppKit

setvbuf(stdout, nil, _IOLBF, 0)

let source = CGEventSource(stateID: .hidSystemState)

func reply(_ id: Any?, _ ok: Bool, _ payload: [String: Any] = [:]) {
    var obj = payload
    obj["id"] = id ?? NSNull()
    obj["ok"] = ok
    if let data = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: data, encoding: .utf8) {
        print(s)
    }
}

func num(_ v: Any?, _ fallback: Double = 0) -> Double {
    if let d = v as? Double { return d }
    if let i = v as? Int { return Double(i) }
    if let n = v as? NSNumber { return n.doubleValue }
    return fallback
}

func currentPos() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

func flags(_ mods: [String]) -> CGEventFlags {
    var f: CGEventFlags = []
    for m in mods {
        switch m.lowercased() {
        case "cmd", "command", "meta", "super": f.insert(.maskCommand)
        case "shift": f.insert(.maskShift)
        case "option", "opt", "alt": f.insert(.maskAlternate)
        case "ctrl", "control": f.insert(.maskControl)
        case "fn": f.insert(.maskSecondaryFn)
        default: break
        }
    }
    return f
}

func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }

func move(to p: CGPoint) {
    post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
}

// Smooth, human-ish glide so the user can follow what the agent does.
func glide(to target: CGPoint, duration: Double = 0.18) {
    let start = currentPos()
    let steps = max(6, Int(duration * 90))
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
        move(to: CGPoint(x: start.x + (target.x - start.x) * e, y: start.y + (target.y - start.y) * e))
        usleep(UInt32(duration * 1_000_000 / Double(steps)))
    }
}

func click(at p: CGPoint, button: String, count: Int, mods: [String]) {
    let (down, up, btn): (CGEventType, CGEventType, CGMouseButton) = {
        switch button {
        case "right": return (.rightMouseDown, .rightMouseUp, .right)
        case "middle": return (.otherMouseDown, .otherMouseUp, .center)
        default: return (.leftMouseDown, .leftMouseUp, .left)
        }
    }()
    let f = flags(mods)
    for i in 1...max(1, count) {
        let d = CGEvent(mouseEventSource: source, mouseType: down, mouseCursorPosition: p, mouseButton: btn)
        d?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        d?.flags = f
        post(d)
        usleep(18_000)
        let u = CGEvent(mouseEventSource: source, mouseType: up, mouseCursorPosition: p, mouseButton: btn)
        u?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        u?.flags = f
        post(u)
        usleep(40_000)
    }
}

// The app window under a point, front to back, skipping Open Use's own windows.
func windowOwner(at p: CGPoint) -> (pid: pid_t, bounds: CGRect)? {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
        let owner = w[kCGWindowOwnerName as String] as? String ?? ""
        if owner == "Open Use" || owner == "Electron" { continue }
        guard let b = w[kCGWindowBounds as String] as? [String: Any], let pid = w[kCGWindowOwnerPID as String] as? pid_t else { continue }
        let r = CGRect(x: num(b["X"]), y: num(b["Y"]), width: num(b["Width"]), height: num(b["Height"]))
        if r.contains(p) { return (pid, r) }
    }
    return nil
}

func frontPid() -> pid_t? {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
        if let pid = w[kCGWindowOwnerPID as String] as? pid_t, let a = NSRunningApplication(processIdentifier: pid), a.activationPolicy == .regular { return pid }
    }
    return nil
}

// A click on a window that isn't in front only brings it forward on macOS, so the button
// never gets pressed. Raise that window and make its app active first, then click.
func bringForward(at p: CGPoint) -> Bool {
    guard let target = windowOwner(at: p), let front = frontPid(), target.pid != front else { return false }
    let appEl = AXUIElementCreateApplication(target.pid)
    var value: CFTypeRef?
    if AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &value) == .success, let wins = value as? [AXUIElement] {
        for w in wins {
            var pv: CFTypeRef?, sv: CFTypeRef?
            var pos = CGPoint.zero, size = CGSize.zero
            if AXUIElementCopyAttributeValue(w, kAXPositionAttribute as CFString, &pv) == .success, let pv = pv { AXValueGetValue(pv as! AXValue, .cgPoint, &pos) }
            if AXUIElementCopyAttributeValue(w, kAXSizeAttribute as CFString, &sv) == .success, let sv = sv { AXValueGetValue(sv as! AXValue, .cgSize, &size) }
            if abs(pos.x - target.bounds.origin.x) < 4 && abs(pos.y - target.bounds.origin.y) < 4 && abs(size.width - target.bounds.width) < 4 {
                AXUIElementPerformAction(w, kAXRaiseAction as CFString)
                break
            }
        }
    }
    AXUIElementSetAttributeValue(appEl, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    NSRunningApplication(processIdentifier: target.pid)?.activate(options: [])
    for _ in 0..<20 { if frontPid() == target.pid { break }; usleep(25_000) }
    usleep(120_000) // let the window finish coming forward
    return true
}

func drag(from a: CGPoint, to b: CGPoint) {
    glide(to: a)
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: a, mouseButton: .left))
    usleep(60_000)
    let steps = 24
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        post(CGEvent(mouseEventSource: source, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left))
        usleep(12_000)
    }
    usleep(60_000)
    post(CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: b, mouseButton: .left))
}

func scroll(dx: Double, dy: Double) {
    // Lines; positive dy = content moves up (scroll down) to match "scroll down".
    let e = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: Int32(-dy.rounded()), wheel2: Int32(-dx.rounded()), wheel3: 0)
    post(e)
}

let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
    "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
    "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44,
    "n": 45, "m": 46, ".": 47, "`": 50,
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
    "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "capslock": 57, "shift": 56, "cmd": 55, "command": 55, "option": 58, "alt": 58, "ctrl": 59, "control": 59, "fn": 63, "volumeup": 72, "volumedown": 73, "mute": 74,
]

let modifierNames: Set<String> = ["cmd", "command", "meta", "super", "shift", "option", "opt", "alt", "ctrl", "control", "fn"]

func pressCombo(_ combo: String, dryRun: Bool = false) throws {
    let parts = combo.lowercased().split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
    var mods = parts.filter { modifierNames.contains($0) }
    var keys = parts.filter { !modifierNames.contains($0) }
    if keys.isEmpty, let last = mods.popLast() { keys = [last] } // a lone modifier tap
    guard let keyName = keys.last else {
        throw NSError(domain: "ou", code: 1, userInfo: [NSLocalizedDescriptionKey: "No key in \"\(combo)\""])
    }
    let aliases = ["arrowleft": "left", "arrowright": "right", "arrowup": "up", "arrowdown": "down", "plus": "=", "minus": "-", "period": ".", "comma": ","]
    let name = aliases[keyName] ?? keyName
    guard let code = keyCodes[name] else {
        throw NSError(domain: "ou", code: 2, userInfo: [NSLocalizedDescriptionKey: "Unknown key \"\(keyName)\""])
    }
    if dryRun { return }
    let f = flags(mods)
    let d = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
    d?.flags = f
    post(d)
    usleep(12_000)
    let u = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
    u?.flags = f
    post(u)
    usleep(25_000)
}

func typeText(_ text: String) {
    for ch in text {
        if ch == "\n" || ch == "\r" { try? pressCombo("return"); continue }
        if ch == "\t" { try? pressCombo("tab"); continue }
        var utf16 = Array(String(ch).utf16)
        let d = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true)
        d?.flags = []
        d?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
        post(d)
        let u = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
        u?.flags = []
        u?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
        post(u)
        usleep(6_000)
    }
}

func windows() -> [[String: Any]] {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
    var out: [[String: Any]] = []
    for w in list {
        guard (w[kCGWindowLayer as String] as? Int) == 0 else { continue }
        let owner = w[kCGWindowOwnerName as String] as? String ?? ""
        if owner == "Open Use" || owner == "Electron" && (w[kCGWindowName as String] as? String ?? "") == "Open Use Overlay" { continue }
        guard let b = w[kCGWindowBounds as String] as? [String: Any] else { continue }
        let width = num(b["Width"]), height = num(b["Height"])
        if width < 40 || height < 40 { continue }
        out.append([
            "app": owner,
            "title": w[kCGWindowName as String] as? String ?? "",
            "pid": w[kCGWindowOwnerPID as String] as? Int ?? 0,
            "x": num(b["X"]), "y": num(b["Y"]), "width": width, "height": height,
        ])
    }
    return out
}

func displays() -> [[String: Any]] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    CGGetActiveDisplayList(16, &ids, &count)
    let main = CGMainDisplayID()
    var out: [[String: Any]] = []
    for i in 0..<Int(count) {
        let b = CGDisplayBounds(ids[i])
        out.append(["id": Int(ids[i]), "main": ids[i] == main, "x": b.origin.x, "y": b.origin.y, "width": b.width, "height": b.height,
                    "pixelWidth": CGDisplayPixelsWide(ids[i]), "pixelHeight": CGDisplayPixelsHigh(ids[i])])
    }
    // Main display first, matching `screencapture -D 1`.
    return out.sorted { ($0["main"] as? Bool ?? false) && !($1["main"] as? Bool ?? false) }
}

while let line = readLine() {
    guard let data = line.data(using: .utf8),
          let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
    let id = req["id"]
    let op = req["op"] as? String ?? ""
    let p = CGPoint(x: num(req["x"], Double(currentPos().x)), y: num(req["y"], Double(currentPos().y)))
    do {
        switch op {
        case "status":
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: (req["prompt"] as? Bool) ?? false] as CFDictionary
            let ax = AXIsProcessTrustedWithOptions(opts)
            var screen = CGPreflightScreenCaptureAccess()
            if (req["requestScreen"] as? Bool) == true && !screen { screen = CGRequestScreenCaptureAccess() }
            reply(id, true, ["accessibility": ax, "screenRecording": screen])
        case "displays":
            reply(id, true, ["displays": displays()])
        case "cursor":
            let c = currentPos()
            reply(id, true, ["x": c.x, "y": c.y])
        case "move":
            glide(to: p)
            reply(id, true)
        case "click":
            // restore: the agent has its own (drawn) cursor; the real pointer jumps
            // in for the click and goes straight back to where the user left it.
            let restore = (req["restore"] as? Bool) == true
            let home = currentPos()
            let raised = (req["focus"] as? Bool) == false ? false : bringForward(at: p)
            if restore { move(to: p); usleep(12_000) } else { glide(to: p); usleep(30_000) }
            click(at: p, button: req["button"] as? String ?? "left", count: Int(num(req["clicks"], 1)), mods: req["modifiers"] as? [String] ?? [])
            if restore { usleep(15_000); CGWarpMouseCursorPosition(home); move(to: home) }
            reply(id, true, ["broughtForward": raised])
        case "focus":
            reply(id, true, ["broughtForward": bringForward(at: p)])
        case "drag":
            let home = currentPos()
            drag(from: CGPoint(x: num(req["fromX"]), y: num(req["fromY"])), to: CGPoint(x: num(req["toX"]), y: num(req["toY"])))
            if (req["restore"] as? Bool) == true { usleep(15_000); CGWarpMouseCursorPosition(home); move(to: home) }
            reply(id, true)
        case "scroll":
            let home = currentPos()
            let restore = (req["restore"] as? Bool) == true
            defer { if restore && req["x"] != nil { CGWarpMouseCursorPosition(home); move(to: home) } }
            if req["x"] != nil { if restore { move(to: p); usleep(12_000) } else { glide(to: p) } }
            let dy = num(req["dy"]), dx = num(req["dx"])
            let n = Int(max(abs(dy), abs(dx)).rounded())
            for _ in 0..<max(1, n) {
                scroll(dx: n == 0 ? 0 : dx / Double(n), dy: n == 0 ? 0 : dy / Double(n))
                usleep(16_000)
            }
            reply(id, true)
        case "type":
            typeText(req["text"] as? String ?? "")
            reply(id, true)
        case "keys":
            // "cmd+k down return" or "cmd+k, down, return": combos separated by spaces or commas.
            let seq = (req["keys"] as? String ?? "").split(whereSeparator: { $0 == " " || $0 == "," }).map { $0.trimmingCharacters(in: .whitespaces) }
            for combo in seq where !combo.isEmpty { try pressCombo(combo, dryRun: true) } // all valid, or press nothing
            for combo in seq where !combo.isEmpty { try pressCombo(combo) }
            reply(id, true)
        case "windows":
            reply(id, true, ["windows": windows()])
        case "automation":
            // Automation (Apple Events) permission for System Events.
            let ask = (req["prompt"] as? Bool) == true
            // Only launch System Events when we are about to ask; a status check never blocks on it.
            if NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systemevents").isEmpty {
                if !ask { reply(id, true, ["automation": NSNull(), "code": -600]); continue }
                let u = URL(fileURLWithPath: "/System/Library/CoreServices/System Events.app")
                let cfg = NSWorkspace.OpenConfiguration(); cfg.activates = false; cfg.hides = true
                let sem = DispatchSemaphore(value: 0)
                NSWorkspace.shared.openApplication(at: u, configuration: cfg) { _, _ in sem.signal() }
                _ = sem.wait(timeout: .now() + 3)
                usleep(300_000)
            }
            var target = AEAddressDesc()
            let bid = "com.apple.systemevents"
            _ = bid.withCString { AECreateDesc(typeApplicationBundleID, $0, strlen($0), &target) }
            let st = AEDeterminePermissionToAutomateTarget(&target, typeWildCard, typeWildCard, ask)
            AEDisposeDesc(&target)
            reply(id, true, ["automation": st == noErr, "code": Int(st)])
        case "session":
            let d = (CGSessionCopyCurrentDictionary() as? [String: Any]) ?? [:]
            reply(id, true, ["locked": (d["CGSSessionScreenIsLocked"] as? Bool) ?? false, "onConsole": (d[kCGSessionOnConsoleKey as String] as? Bool) ?? true])
        case "activity":
            // Seconds since the last real mouse / keyboard input (for hands-off detection).
            let st = CGEventSourceStateID.hidSystemState
            let mouse = min(CGEventSource.secondsSinceLastEventType(st, eventType: .mouseMoved),
                            CGEventSource.secondsSinceLastEventType(st, eventType: .leftMouseDown),
                            CGEventSource.secondsSinceLastEventType(st, eventType: .scrollWheel))
            let keys = CGEventSource.secondsSinceLastEventType(st, eventType: .keyDown)
            reply(id, true, ["mouse": mouse, "keys": keys])
        case "frontmost":
            // NSWorkspace.frontmostApplication goes stale in a run-loop-less helper,
            // so read the front-most normal window from the window server instead.
            var app: NSRunningApplication? = nil
            if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
                for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
                    if let pid = w[kCGWindowOwnerPID as String] as? pid_t, let a = NSRunningApplication(processIdentifier: pid), a.activationPolicy == .regular {
                        app = a
                        break
                    }
                }
            }
            if app == nil { RunLoop.current.run(until: Date()); app = NSWorkspace.shared.frontmostApplication }
            reply(id, true, ["app": app?.localizedName ?? "", "bundleId": app?.bundleIdentifier ?? ""])
        default:
            reply(id, false, ["error": "Unknown op \(op)"])
        }
    } catch {
        reply(id, false, ["error": error.localizedDescription])
    }
}
