import CoreGraphics; import Foundation
// usage: fnopt <mode>   mode: combo | witharrow | optiononly
let src = CGEventSource(stateID: .hidSystemState)
func k(_ c: CGKeyCode, _ d: Bool, _ f: CGEventFlags) { let e = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: d)!; e.flags = f; e.post(tap: .cghidEventTap) }
let m = CommandLine.arguments[1]
if m == "optiononly" { k(58, true, .maskAlternate); usleep(200_000); k(58, false, []); exit(0) }
k(63, true, .maskSecondaryFn); usleep(20_000); k(58, true, [.maskSecondaryFn, .maskAlternate])
if m == "witharrow" { usleep(10_000); k(124, true, [.maskSecondaryFn, .maskAlternate, .maskNumericPad]); usleep(150_000); k(124, false, [.maskSecondaryFn, .maskAlternate, .maskNumericPad]) } else { usleep(200_000) }
k(58, false, .maskSecondaryFn); usleep(20_000); k(63, false, [])
