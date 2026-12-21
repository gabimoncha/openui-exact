// One GET of an OpenUI Lang stream as server-sent events
// (https://html.spec.whatwg.org/multipage/server-sent-events.html), read as
// `packages/openui-exact/src/bridge/stream.ts` reads it: each `message` event's
// data is `{"t": "<text>"}`, `end` finishes the program, and a server `error`
// event, a malformed frame, invalid UTF-8, more than 2 MiB, a status other than
// 200, a redirect, or a close before `end` is a problem.
import Foundation

enum FeedSignal: Equatable, Sendable {
  case delta(String)
  case complete
  case problem
}

enum FeedStream {
  static let limit = 2 * 1024 * 1024

  /// The endpoint as a URL when it is HTTPS, or plain HTTP to `127.0.0.1` with a port, and carries no credentials.
  static func url(_ endpoint: String) -> URL? {
    guard let parts = URLComponents(string: endpoint), parts.user == nil, parts.password == nil,
      let host = parts.host, !host.isEmpty, let url = parts.url
    else { return nil }
    switch parts.scheme?.lowercased() {
    case "https": return url
    case "http": return host == "127.0.0.1" && parts.port != nil ? url : nil
    default: return nil
    }
  }

  /// Reads the stream, handing each delta and then one final signal to `sink`. A cancelled read reports nothing.
  static func run(_ url: URL, _ sink: @escaping @MainActor @Sendable (FeedSignal) -> Void) async {
    let session = URLSession(configuration: configuration(), delegate: NoRedirects(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    let outcome = await read(url, session, sink)
    guard !Task.isCancelled else { return }
    await sink(outcome)
  }

  private static func read(
    _ url: URL, _ session: URLSession, _ sink: @escaping @MainActor @Sendable (FeedSignal) -> Void
  ) async -> FeedSignal {
    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.httpShouldHandleCookies = false
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    do {
      let (bytes, response) = try await session.bytes(for: request)
      guard let http = response as? HTTPURLResponse, http.statusCode == 200,
        http.mimeType?.lowercased() == "text/event-stream", http.expectedContentLength <= limit
      else { return .problem }
      var frames = FeedFrames()
      var count = 0
      for try await byte in bytes {
        count += 1
        if count > limit { return .problem }
        switch frames.push(byte) {
        case nil: continue
        case .delta(let piece)?:
          if Task.isCancelled { return .problem }
          await sink(.delta(piece))
        case .complete?: return .complete
        case .problem?: return .problem
        }
      }
      return .problem
    } catch {
      return .problem
    }
  }

  private static func configuration() -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieAcceptPolicy = .never
    configuration.httpShouldSetCookies = false
    configuration.httpCookieStorage = nil
    configuration.urlCredentialStorage = nil
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    return configuration
  }
}

/// Refuses every redirect, so the 3xx response itself arrives and fails the status check.
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest
  ) async -> URLRequest? {
    nil
  }
}

/// Splits SSE bytes into lines (LF, CR or CRLF), skips comments and unknown
/// fields, and turns each dispatched event into a signal. Lines split only at
/// ASCII bytes, so a multi-byte UTF-8 character is never cut.
struct FeedFrames {
  private struct Delta: Decodable { let t: String }

  private var line: [UInt8] = []
  private var afterCarriageReturn = false
  private var first = true
  private var name = ""
  private var data: [String] = []

  /// Feeds one byte; returns a signal when it completes an event that carries one.
  mutating func push(_ byte: UInt8) -> FeedSignal? {
    if afterCarriageReturn {
      afterCarriageReturn = false
      if byte == 0x0A { return nil }
    }
    switch byte {
    case 0x0D:
      afterCarriageReturn = true
      return endLine()
    case 0x0A:
      return endLine()
    default:
      line.append(byte)
      return nil
    }
  }

  private mutating func endLine() -> FeedSignal? {
    defer { line.removeAll(keepingCapacity: true) }
    var bytes = line[...]
    if first {
      first = false
      if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes = bytes.dropFirst(3) }
    }
    if bytes.isEmpty { return dispatch() }
    guard let text = String(bytes: bytes, encoding: .utf8) else { return .problem }
    if text.hasPrefix(":") { return nil }
    let field: Substring
    var value: Substring
    if let colon = text.firstIndex(of: ":") {
      field = text[..<colon]
      value = text[text.index(after: colon)...]
      if value.hasPrefix(" ") { value = value.dropFirst() }
    } else {
      field = text[...]
      value = ""
    }
    switch field {
    case "data": data.append(String(value))
    case "event": name = String(value)
    default: break
    }
    return nil
  }

  private mutating func dispatch() -> FeedSignal? {
    defer {
      name = ""
      data = []
    }
    guard !data.isEmpty || !name.isEmpty else { return nil }
    let payload = data.joined(separator: "\n")
    switch name.isEmpty ? "message" : name {
    case "message":
      if payload.isEmpty { return nil }
      guard let delta = try? JSONDecoder().decode(Delta.self, from: Data(payload.utf8)) else {
        return .problem
      }
      return .delta(delta.t)
    case "end": return .complete
    case "error": return .problem
    default: return nil
    }
  }
}
