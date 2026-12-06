// axattr <pid> get | axattr <pid> set <AXEnhancedUserInterface|AXManualAccessibility> <0|1>: the app element of ONE pid (test copies only)
import ApplicationServices
let a = CommandLine.arguments
let pid = pid_t(a[1])!
let el = AXUIElementCreateApplication(pid)
func get(_ n: String) -> String { var v: CFTypeRef?; let e = AXUIElementCopyAttributeValue(el, n as CFString, &v); return e == .success ? "\(v!)" : "err\(e.rawValue)" }
if a[2] == "set" { let e = AXUIElementSetAttributeValue(el, a[3] as CFString, (a[4] == "1" ? kCFBooleanTrue : kCFBooleanFalse)!); print("set \(a[3])=\(a[4]) -> \(e.rawValue)") }
else { print("AXEnhancedUserInterface=\(get("AXEnhancedUserInterface")) AXManualAccessibility=\(get("AXManualAccessibility"))") }
