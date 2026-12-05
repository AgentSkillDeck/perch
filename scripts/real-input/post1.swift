// post1 <pid> <wid> <x> <y> <move|down|up>: one mouse event to one process; refuses if the cursor sits at the point
import Foundation
import CoreGraphics
let a = CommandLine.arguments
let pid = pid_t(a[1])!, wid = Int64(a[2])!, x = Double(a[3])!, y = Double(a[4])!
let c = CGEvent(source: nil)!.location
if abs(c.x - x) < 40 && abs(c.y - y) < 20 { print("ABORT cursor at point"); exit(2) }
let t: CGEventType = a[5] == "down" ? .leftMouseDown : a[5] == "up" ? .leftMouseUp : .mouseMoved
let e = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: t, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: wid)
e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: wid)
if t != .mouseMoved { e.setIntegerValueField(.mouseEventClickState, value: 1) }
e.postToPid(pid)
let c2 = CGEvent(source: nil)!.location
print(c2 == c ? "ok" : "CURSOR CHANGED \(c) \(c2)")
