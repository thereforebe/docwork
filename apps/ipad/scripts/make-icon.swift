// 앱 아이콘(1024×1024 PNG)을 그린다. 파란 배경 위 흰 문서에 "한".
// 사용: swift scripts/make-icon.swift HwpEditor/Assets.xcassets/AppIcon.appiconset/AppIcon.png
//       swift scripts/make-icon.swift ../hwp-mac/icon.png --mac   (macOS: 여백 있는 둥근 사각형, 투명 배경)
import AppKit

let mac = CommandLine.arguments.contains("--mac")

let size = 1024
// iOS 아이콘은 불투명해야 해서 RGBX, macOS 아이콘은 둥근 모서리 바깥이 투명해야 해서 알파를 쓴다.
let cg = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                   space: CGColorSpace(name: CGColorSpace.sRGB)!,
                   bitmapInfo: (mac ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: false)
if mac {
  // macOS 앱 아이콘 격자: 824px 둥근 사각형(반지름 185)을 가운데에 두고 같은 그림을 줄여 그린다.
  NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185).addClip()
  cg.translateBy(x: 100, y: 100)
  cg.scaleBy(x: 824 / 1024, y: 824 / 1024)
}

let blue = NSColor(red: 0.13, green: 0.39, blue: 0.86, alpha: 1)
NSGradient(starting: NSColor(red: 0.24, green: 0.53, blue: 0.97, alpha: 1), ending: blue)!
  .draw(in: NSRect(x: 0, y: 0, width: size, height: size), angle: -90)

// 문서: 오른쪽 위 모서리를 접은 흰 종이
let page = NSRect(x: 232, y: 152, width: 560, height: 720), fold: CGFloat = 150
let sheet = NSBezierPath()
sheet.move(to: NSPoint(x: page.minX, y: page.minY))
sheet.line(to: NSPoint(x: page.maxX, y: page.minY))
sheet.line(to: NSPoint(x: page.maxX, y: page.maxY - fold))
sheet.line(to: NSPoint(x: page.maxX - fold, y: page.maxY))
sheet.line(to: NSPoint(x: page.minX, y: page.maxY))
sheet.close()
NSColor.white.setFill()
sheet.fill()
let corner = NSBezierPath()
corner.move(to: NSPoint(x: page.maxX - fold, y: page.maxY))
corner.line(to: NSPoint(x: page.maxX - fold, y: page.maxY - fold))
corner.line(to: NSPoint(x: page.maxX, y: page.maxY - fold))
corner.close()
NSColor(red: 0.80, green: 0.87, blue: 0.98, alpha: 1).setFill()
corner.fill()

// "한"과 본문 줄
let font = NSFont(name: "AppleSDGothicNeo-Heavy", size: 300) ?? .boldSystemFont(ofSize: 300)
let glyph = NSAttributedString(string: "한", attributes: [.font: font, .foregroundColor: blue])
let g = glyph.size()
glyph.draw(at: NSPoint(x: page.midX - 40 - g.width / 2, y: 440))
NSColor(red: 0.62, green: 0.72, blue: 0.90, alpha: 1).setFill()
for (i, width) in [400.0, 400.0, 260.0].enumerated() {
  NSBezierPath(roundedRect: NSRect(x: 312, y: 360 - Double(i) * 72, width: width, height: 30),
               xRadius: 15, yRadius: 15).fill()
}

NSGraphicsContext.restoreGraphicsState()
try! NSBitmapImageRep(cgImage: cg.makeImage()!).representation(using: .png, properties: [:])!
  .write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
