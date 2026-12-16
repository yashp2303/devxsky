// Renders apps/desktop/assets/icon.png (1024²) — blue cloud with a dark pointer on a dark squircle.
import AppKit
let S: CGFloat = 1024
let img = NSImage(size: NSSize(width: S, height: S))
img.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext
// squircle background
let bg = NSBezierPath(roundedRect: NSRect(x: 50, y: 50, width: S - 100, height: S - 100), xRadius: 200, yRadius: 200)
NSGradient(colors: [NSColor(calibratedRed: 0.09, green: 0.10, blue: 0.13, alpha: 1), NSColor(calibratedRed: 0.02, green: 0.02, blue: 0.03, alpha: 1)])!.draw(in: bg, angle: -90)
// cloud = scalloped circle (8 lobes + core)
let c = CGPoint(x: S / 2, y: S / 2 - 6), R: CGFloat = 250, r: CGFloat = 132
let cloud = CGMutablePath()
cloud.addEllipse(in: CGRect(x: c.x - R, y: c.y - R, width: 2 * R, height: 2 * R))
for i in 0..<8 { let a = CGFloat(i) * .pi / 4 + .pi / 8; let p = CGPoint(x: c.x + cos(a) * (R - 18), y: c.y + sin(a) * (R - 18)); cloud.addEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)) }
// glow
ctx.saveGState(); ctx.setShadow(offset: .zero, blur: 90, color: NSColor(calibratedRed: 0.35, green: 0.65, blue: 1, alpha: 0.75).cgColor)
ctx.addPath(cloud); ctx.setFillColor(NSColor(calibratedRed: 0.40, green: 0.66, blue: 1, alpha: 1).cgColor); ctx.fillPath(using: .winding); ctx.restoreGState()
// outer rim: stroke every lobe, then the body fill hides the inner strokes so only the outline stays
ctx.saveGState(); ctx.addPath(cloud); ctx.setStrokeColor(NSColor(white: 1, alpha: 0.6).cgColor); ctx.setLineWidth(12); ctx.strokePath(); ctx.restoreGState()
// gradient body
ctx.saveGState(); ctx.addPath(cloud); ctx.clip(using: .winding)
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [NSColor(calibratedRed: 0.62, green: 0.92, blue: 1, alpha: 1).cgColor, NSColor(calibratedRed: 0.36, green: 0.62, blue: 1, alpha: 1).cgColor, NSColor(calibratedRed: 0.22, green: 0.40, blue: 0.98, alpha: 1).cgColor] as CFArray, locations: [0, 0.55, 1])!
ctx.drawRadialGradient(grad, startCenter: CGPoint(x: c.x - 40, y: c.y + 120), startRadius: 10, endCenter: c, endRadius: R + r, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
ctx.restoreGState()
// dark pointer (rounded arrowhead, tip up-left) in the middle
let pt = CGMutablePath(); let o = CGPoint(x: c.x - 70, y: c.y + 95), k: CGFloat = 7.2
func P(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: o.x + x * k, y: o.y - y * k) }
pt.move(to: P(0, 0)); pt.addLine(to: P(25, 10.5)); pt.addQuadCurve(to: P(13, 14), control: P(14.5, 13.5)); pt.addQuadCurve(to: P(10, 26), control: P(11.5, 16)); pt.closeSubpath()
ctx.saveGState(); ctx.addPath(pt); ctx.setLineJoin(.round); ctx.setLineWidth(46); ctx.setStrokeColor(NSColor(calibratedRed: 0.17, green: 0.29, blue: 0.47, alpha: 1).cgColor); ctx.strokePath(); ctx.restoreGState()
ctx.saveGState(); ctx.addPath(pt); ctx.setFillColor(NSColor(calibratedRed: 0.17, green: 0.29, blue: 0.47, alpha: 1).cgColor); ctx.fillPath(); ctx.restoreGState()
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
print("wrote \(out)")
