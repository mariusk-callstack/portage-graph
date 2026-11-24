import Foundation

struct Item: Codable, Identifiable {
  let id: Int
  let title: String
}

final class APIClient {
  private let session = URLSession.shared
  func fetchItems() async throws -> [Item] {
    let (data, _) = try await session.data(from: URL(string: "https://example.com/items")!)
    return try JSONDecoder().decode([Item].self, from: data)
  }
}

enum APIError: Error { case offline }
