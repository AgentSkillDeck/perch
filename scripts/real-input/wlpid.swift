// wlpid <pid>: the window number of that process's "Perch overlay" window (read-only window list)
import CoreGraphics
let pid = Int(CommandLine.arguments[1])!
let wl = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
for w in wl where (w[kCGWindowOwnerPID as String] as? Int) == pid && (w[kCGWindowName as String] as? String) == "Perch overlay" { print(w[kCGWindowNumber as String]!); break }
