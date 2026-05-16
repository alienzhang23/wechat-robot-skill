#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation
import Vision

struct Point: Encodable {
  let x: Double
  let y: Double
}

struct Rect: Encodable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

struct OCRLine: Encodable {
  let text: String
  let confidence: Float
  let bounds: Rect
  let center: Point
}

struct OCRResult: Encodable {
  let width: Int
  let height: Int
  let text: String
  let lines: [OCRLine]
}

struct RedDot: Encodable {
  let x: Int
  let y: Int
  let width: Int
  let height: Int
  let area: Int
}

struct RedDotResult: Encodable {
  let width: Int
  let height: Int
  let dots: [RedDot]
}

struct Component {
  var minX: Int
  var maxX: Int
  var minY: Int
  var maxY: Int
  var area: Int
}

func fail(_ message: String, code: Int32 = 1) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(code)
}

func printJSON<T: Encodable>(_ value: T) {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
  do {
    let data = try encoder.encode(value)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
  } catch {
    fail("Failed to encode JSON: \(error)")
  }
}

func loadImage(_ path: String) -> CGImage {
  let url = URL(fileURLWithPath: path)
  guard let image = NSImage(contentsOf: url) else {
    fail("Cannot open image: \(path)")
  }
  var rect = CGRect(origin: .zero, size: image.size)
  guard let cgImage = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else {
    fail("Cannot decode image: \(path)")
  }
  return cgImage
}

func recognizeText(path: String) {
  let image = loadImage(path)
  let width = image.width
  let height = image.height
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.minimumTextHeight = 0.008

  let preferredLanguages = ["zh-Hans", "zh-Hant", "en-US"]
  if let supported = try? request.supportedRecognitionLanguages() {
    let filtered = preferredLanguages.filter { supported.contains($0) }
    if !filtered.isEmpty {
      request.recognitionLanguages = filtered
    }
  } else {
    request.recognitionLanguages = preferredLanguages
  }

  let handler = VNImageRequestHandler(cgImage: image, options: [:])
  do {
    try handler.perform([request])
  } catch {
    fail("OCR failed: \(error)")
  }

  let observations = request.results ?? []
  let lines = observations.compactMap { observation -> OCRLine? in
    guard let candidate = observation.topCandidates(1).first else {
      return nil
    }
    let box = observation.boundingBox
    let x = box.minX * Double(width)
    let y = (1.0 - box.maxY) * Double(height)
    let w = box.width * Double(width)
    let h = box.height * Double(height)
    return OCRLine(
      text: candidate.string,
      confidence: candidate.confidence,
      bounds: Rect(x: x, y: y, width: w, height: h),
      center: Point(x: x + (w / 2.0), y: y + (h / 2.0))
    )
  }
  .sorted {
    if abs($0.center.y - $1.center.y) > 12 {
      return $0.center.y < $1.center.y
    }
    return $0.center.x < $1.center.x
  }

  printJSON(OCRResult(
    width: width,
    height: height,
    text: lines.map(\.text).joined(separator: "\n"),
    lines: lines
  ))
}

func imageBytes(_ image: CGImage) -> (data: [UInt8], width: Int, height: Int, bytesPerRow: Int) {
  let width = image.width
  let height = image.height
  let bytesPerPixel = 4
  let bytesPerRow = width * bytesPerPixel
  var data = [UInt8](repeating: 0, count: height * bytesPerRow)
  guard
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
    let context = CGContext(
      data: &data,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
  else {
    fail("Cannot create bitmap context")
  }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return (data, width, height, bytesPerRow)
}

func isBadgeRed(r: UInt8, g: UInt8, b: UInt8, a: UInt8) -> Bool {
  if a < 180 { return false }
  return r >= 205 &&
    g <= 105 &&
    b <= 105 &&
    Double(r) > Double(g) * 1.55 &&
    Double(r) > Double(b) * 1.55
}

func scanRedDots(path: String) {
  let image = loadImage(path)
  let bitmap = imageBytes(image)
  let width = bitmap.width
  let height = bitmap.height

  let xMin = 62
  let xMax = min(Int(Double(width) * 0.42), 320)
  let yMin = 72
  let yMax = max(yMin, height - 80)
  var components: [Component] = []

  for y in yMin..<yMax {
    for x in xMin..<xMax {
      let offset = (y * bitmap.bytesPerRow) + (x * 4)
      let r = bitmap.data[offset]
      let g = bitmap.data[offset + 1]
      let b = bitmap.data[offset + 2]
      let a = bitmap.data[offset + 3]
      if !isBadgeRed(r: r, g: g, b: b, a: a) {
        continue
      }

      var merged = false
      for index in components.indices {
        let comp = components[index]
        if x >= comp.minX - 9 &&
          x <= comp.maxX + 9 &&
          y >= comp.minY - 9 &&
          y <= comp.maxY + 9
        {
          components[index].minX = min(comp.minX, x)
          components[index].maxX = max(comp.maxX, x)
          components[index].minY = min(comp.minY, y)
          components[index].maxY = max(comp.maxY, y)
          components[index].area += 1
          merged = true
          break
        }
      }

      if !merged {
        components.append(Component(minX: x, maxX: x, minY: y, maxY: y, area: 1))
      }
    }
  }

  let dots = components.compactMap { comp -> RedDot? in
    let w = comp.maxX - comp.minX + 1
    let h = comp.maxY - comp.minY + 1
    if comp.area < 8 || comp.area > 650 { return nil }
    if w < 4 || w > 32 || h < 4 || h > 32 { return nil }
    if abs(w - h) > 10 { return nil }
    return RedDot(
      x: (comp.minX + comp.maxX) / 2,
      y: (comp.minY + comp.maxY) / 2,
      width: w,
      height: h,
      area: comp.area
    )
  }
  .sorted {
    if $0.y != $1.y { return $0.y < $1.y }
    return $0.x < $1.x
  }

  printJSON(RedDotResult(width: width, height: height, dots: dots))
}

let args = CommandLine.arguments
guard args.count >= 3 else {
  fail("Usage: macos-vision-helper <ocr|red-dots> <image-path>", code: 2)
}

switch args[1] {
case "ocr":
  recognizeText(path: args[2])
case "red-dots":
  scanRedDots(path: args[2])
default:
  fail("Unknown mode: \(args[1])", code: 2)
}
