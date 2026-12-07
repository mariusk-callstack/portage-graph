// indexstore-extract v3 — reads the compiler's index store (written by a normal Xcode / SwiftPM build) and streams
// every symbol occurrence in the requested files: USR, kind, roles, position, relations. NDJSON, one line per file.
//
// usage: indexstore-extract <DataStore dir> <root> [--count]  < absolute file paths on stdin
//   --count: only the number of occurrences per file ({"file":…,"count":n}), for `prepare` to measure coverage
import Foundation
import IndexStoreDB

struct Rel: Encodable, Hashable { var usr: String; var name: String; var kind: String; var roles: UInt64 }
struct Occ: Encodable, Hashable {
  var usr: String; var name: String; var kind: String; var roles: UInt64
  var line: Int; var col: Int; var module: String; var system: Bool; var rels: [Rel]
}
struct FileOut: Encodable { var file: String; var occurrences: [Occ] }
struct FileCount: Encodable { var file: String; var count: Int }

let args = Array(CommandLine.arguments.dropFirst())
let lib = try IndexStoreLibrary(dylibPath:
  "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/lib/libIndexStore.dylib")
let storeArg = args[0]
let dbPath = NSTemporaryDirectory() + "isdb-\(ProcessInfo.processInfo.processIdentifier)"
nonisolated(unsafe) let db = try IndexStoreDB(storePath: storeArg, databasePath: dbPath, library: lib,
                          waitUntilDoneInitializing: true, listenToUnitEvents: false)
db.pollForUnitChangesAndWait(isInitialScan: true)
defer { try? FileManager.default.removeItem(atPath: dbPath) }

let root = args[1]
let countOnly = args.dropFirst(2).contains("--count")
var files: [String] = []
while let l = readLine() { if !l.isEmpty { files.append(l) } }
let stdout = FileHandle.standardOutput
final class Slots: @unchecked Sendable {
  private var lines: [Data]
  private let lock = NSLock()
  init(_ n: Int) { lines = Array(repeating: Data(), count: n) }
  func set(_ i: Int, _ d: Data) { lock.lock(); lines[i] = d; lock.unlock() }
  var all: [Data] { lock.lock(); defer { lock.unlock() }; return lines }
}
let chunk = 64
var start = 0
let t0 = Date()
while start < files.count {
  let part = Array(files[start..<min(start + chunk, files.count)])
  let slots = Slots(part.count)
  DispatchQueue.concurrentPerform(iterations: part.count) { i in
    autoreleasepool {
      let f = part[i]
      // a file compiled more than once (two targets, two schemes, a header in several modules) has one record per
      // distinct compile, and the store returns the occurrences of all of them: identical ones are kept once
      var seen = Set<Occ>()
      let occs = db.symbolOccurrences(inFilePath: f).map { o in
        Occ(usr: o.symbol.usr, name: o.symbol.name, kind: "\(o.symbol.kind)", roles: o.roles.rawValue & 0xFFFFFFFF,
            line: o.location.line, col: o.location.utf8Column, module: o.location.moduleName, system: o.location.isSystem,
            rels: o.relations.map { Rel(usr: $0.symbol.usr, name: $0.symbol.name, kind: "\($0.symbol.kind)", roles: $0.roles.rawValue & 0xFFFFFFFF) })
      }.filter { seen.insert($0).inserted }
      let rel = f.hasPrefix(root + "/") ? String(f.dropFirst(root.count + 1)) : f
      let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
      var line = countOnly ? try! enc.encode(FileCount(file: rel, count: occs.count)) : try! enc.encode(FileOut(file: rel, occurrences: occs))
      line.append(0x0A)
      slots.set(i, line)
    }
  }
  for line in slots.all { stdout.write(line) }
  start += chunk
}
FileHandle.standardError.write(String(format: "indexstore-extract: %d files in %.0f ms\n", files.count, Date().timeIntervalSince(t0) * 1000).data(using: .utf8)!)
