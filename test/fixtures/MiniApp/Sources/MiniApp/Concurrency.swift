import Foundation

// Concurrency as written: global actors, actors, nonisolated members, unchecked Sendable, async functions,
// awaited calls that hop between isolation domains, and tasks.
@globalActor actor StorageActor {
  static let shared = StorageActor()
}

actor ThumbnailCache {
  private var images: [URL: Data] = [:]
  func image(for url: URL) async -> Data? { images[url] }
  func store(_ data: Data, for url: URL) { images[url] = data }
  nonisolated func key(for url: URL) -> String { url.absoluteString }
}

final class AuditLog: @unchecked Sendable {
  private let lock = NSLock()
  @StorageActor func persist(_ line: String) { }
}

@MainActor
final class GalleryModel {
  let cache = ThumbnailCache()
  let log = AuditLog()
  var thumbnails: [Data] = []

  func load(_ url: URL) async {
    if let data = await cache.image(for: url) { thumbnails.append(data) }
    await cache.store(Data(), for: url)
    await log.persist("loaded")
    _ = cache.key(for: url)
  }
  func refresh(_ url: URL) {
    Task { await self.load(url) }
    Task.detached { await self.cache.store(Data(), for: url) }
  }
}

extension AuditLog {
  @MainActor func show() { }
}
