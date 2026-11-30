import Foundation

// What the app, its Home Screen widgets and Siri share (docs/refactor/MAC-BUILD.md).
// Target membership: App and KiriyaWidgets.
//
// The web side writes these strings into the App Group's UserDefaults through
// capacitor-widget-bridge (`WidgetBridgePlugin.setItem({ group, key, value })`, which stores them
// with `UserDefaults(suiteName:).set(String, forKey:)`):
//   widgetKey  a revocable `kw_…` device key for /api/widget/* (Authorization: Bearer)
//   apiBase    "https://kiriya.love"
//   role       "kiriya" | "admin"
//   snapshot   the JSON of GET /api/widget/app
// Native code adds `snapshotFetchedAt`, `lastTapSentAt` and `lastTapKind`.

enum KiriyaGroup {
    static let id = "group.love.kiriya.app"

    static let widgetKey = "widgetKey"
    static let apiBase = "apiBase"
    static let role = "role"
    static let snapshot = "snapshot"
    static let snapshotFetchedAt = "snapshotFetchedAt"
    static let lastTapSentAt = "lastTapSentAt"
    static let lastTapKind = "lastTapKind"

    static var defaults: UserDefaults? { UserDefaults(suiteName: id) }
}

// MARK: - The widget snapshot (GET /api/widget/app). Every field is optional, so a server that
// adds or drops a field never breaks the widgets.

struct KiriyaSnapshot: Codable {
    struct Unread: Codable { var notes: Int?; var chat: Int?; var jar: Int?; var total: Int? }
    struct Note: Codable { var title: String?; var preview: String?; var at: String?; var opened: Bool? }
    struct Jar: Codable { var fresh: Int? }
    /// The last message. Sealed end to end, `preview` is nil and `sealed` holds what this phone opens
    /// with its chat key (server/lib/chatKeys.js sealedPreview); use `words` to show it.
    struct ChatLast: Codable {
        struct Sealed: Codable { var k: String?; var s: String?; var t: String?; var c: String?; var b: String? }
        var from: String?; var preview: String?; var at: String?; var mine: Bool?; var kind: String?; var sealed: Sealed?

        init(from: String? = nil, preview: String? = nil, at: String? = nil, mine: Bool? = nil, kind: String? = nil, sealed: Sealed? = nil) {
            self.from = from; self.preview = preview; self.at = at; self.mine = mine; self.kind = kind; self.sealed = sealed
        }

        var words: String? {
            if let preview { return preview }
            guard let sealed, let b = sealed.b else { return nil }
            var dict: [String: Any] = ["b": b]
            if let k = sealed.k { dict["k"] = k }
            if let s = sealed.s { dict["s"] = s }
            if let t = sealed.t { dict["t"] = t }
            if let c = sealed.c { dict["c"] = c }
            return KiriyaChatCrypto.preview(dict)
        }
    }
    struct Chat: Codable { var last: ChatLast? }
    struct Event: Codable { var title: String?; var startsOn: String?; var daysAway: Int?; var venue: String? }
    struct Tap: Codable { var key: String; var emoji: String?; var label: String? }
    struct Links: Codable { var world: String?; var chat: String?; var notes: String?; var jar: String?; var events: String? }

    var role: String?
    var me: String?
    var other: String?
    var unread: Unread?
    var latestNote: Note?
    var jar: Jar?
    var chat: Chat?
    var nextEvent: Event?
    var taps: [Tap]?
    var links: Links?
    var updatedAt: String?

    /// Shown in the widget gallery and while nothing has loaded yet.
    static let sample = KiriyaSnapshot(
        role: "kiriya", me: "Kiriya", other: "Josh",
        unread: Unread(notes: 1, chat: 2, jar: 2, total: 5),
        latestNote: Note(title: "a little note", preview: "thinking of you today, as always ♡", at: nil, opened: false),
        jar: Jar(fresh: 2),
        chat: Chat(last: ChatLast(from: "Josh", preview: "good morning baby ♡", at: nil, mine: false)),
        nextEvent: Event(title: "the next con", startsOn: nil, daysAway: 12, venue: "Singapore"),
        taps: nil, links: nil, updatedAt: nil)

    /// The person on the other end ("Josh" on her phone).
    var otherName: String { (other?.isEmpty == false ? other : nil) ?? (role == "admin" ? "Kiriya" : "Josh") }
}

// MARK: - Deep links: kiriyalove://open/<path> opens the app at /<path>.

enum KiriyaLink {
    static func url(_ link: String?, fallback path: String) -> URL {
        if let link, let url = URL(string: link), url.scheme == "kiriyalove" { return url }
        return URL(string: "kiriyalove://open\(path)") ?? URL(string: "kiriyalove://open/world")!
    }
}

// MARK: - Small shared state

enum KiriyaStore {
    static func markTapSent(_ kind: String, at date: Date = Date()) {
        KiriyaGroup.defaults?.set(date.timeIntervalSince1970, forKey: KiriyaGroup.lastTapSentAt)
        KiriyaGroup.defaults?.set(kind, forKey: KiriyaGroup.lastTapKind)
    }

    static func lastTapDate() -> Date? {
        guard let seconds = KiriyaGroup.defaults?.object(forKey: KiriyaGroup.lastTapSentAt) as? Double else { return nil }
        return Date(timeIntervalSince1970: seconds)
    }

    /// The emoji of a tap sent in the last minute, for the widget's little "sent" moment.
    static func recentTap(now: Date = Date()) -> String? {
        guard let sent = lastTapDate(), now.timeIntervalSince(sent) >= 0, now.timeIntervalSince(sent) < 60 else { return nil }
        let kind = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.lastTapKind) ?? "thinking"
        return TapCatalog.emoji(for: kind)
    }
}

/// The one-tap messages (shared/taps.js; the first seven are today's). Keys are what the server expects.
enum TapCatalog {
    static let all: [(key: String, emoji: String, label: String)] = [
        ("thinking", "♡", "thinking of you"),
        ("love", "🩷", "I love you"),
        ("hug", "🫂", "a hug"),
        ("kiss", "😘", "a kiss"),
        ("miss", "😖", "miss you"),
        ("night", "🌙", "goodnight"),
        ("eat", "🍙", "eat something"),
        // retired (2026-11-30): only old signals name them
        ("morning", "☀️", "good morning"),
        ("water", "💧", "drink some water"),
    ]

    static func emoji(for key: String) -> String { all.first { $0.key == key }?.emoji ?? "♡" }
}

// MARK: - The kiriya.love widget API (server/routes/widget.js), with the device key.

enum KiriyaAPIError: Error {
    case notSetUp
    case badResponse(Int)
}

enum KiriyaAPI {
    static let defaultBase = URL(string: "https://kiriya.love")!

    /// Only ever https, so the key can't be sent anywhere in the clear.
    static var base: URL {
        guard let raw = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.apiBase),
              let url = URL(string: raw), url.scheme == "https", url.host != nil else { return defaultBase }
        return url
    }

    static var key: String? {
        guard let key = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.widgetKey), key.hasPrefix("kw_"), key.count <= 80 else { return nil }
        return key
    }

    static var isSetUp: Bool { key != nil }

    /// A clientId the server accepts (/^[\w-]{8,80}$/) and dedupes on, so a retry can't double-send.
    static func clientId(_ prefix: String, _ raw: String, _ suffix: String) -> String {
        var cleaned = String(raw.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }.prefix(56))
        if cleaned.count < 8 { cleaned = UUID().uuidString }
        return String("\(prefix)-\(cleaned)-\(suffix)".prefix(80))
    }

    private static func makeRequest(_ path: String, method: String) throws -> URLRequest {
        guard let key else { throw KiriyaAPIError.notSetUp }
        var urlRequest = URLRequest(url: base.appendingPathComponent(path), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        urlRequest.httpMethod = method
        urlRequest.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        urlRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        return urlRequest
    }

    @discardableResult
    private static func post(_ path: String, _ body: [String: Any]) async throws -> Data {
        var urlRequest = try makeRequest(path, method: "POST")
        urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        urlRequest.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: urlRequest)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw KiriyaAPIError.badResponse(status) }
        return data
    }

    /// POST /api/widget/notes/:id/open: a little note read inside its notification counts as opened.
    static func openNote(_ id: String) async throws {
        guard UUID(uuidString: id) != nil else { return }
        try await post("api/widget/notes/\(id)/open", [:])
    }

    /// A letter as its notification card shows it (server/lib/letterCard.js letterForCard).
    struct FullLetter: Decodable {
        var id: String
        var title: String
        var text: String?
        var from: String?
        var kind: String?
        var openWhen: String?
        var date: String?
        var lockedUntil: String?
    }
    private struct LetterAnswer: Decodable { var letter: FullLetter }

    /// GET /api/widget/letters/:id: the whole letter, when its push only carried the start of it.
    static func letter(_ id: String) async throws -> FullLetter {
        guard UUID(uuidString: id) != nil else { throw KiriyaAPIError.badResponse(404) }
        let (data, response) = try await URLSession.shared.data(for: try makeRequest("api/widget/letters/\(id)", method: "GET"))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw KiriyaAPIError.badResponse(status) }
        return try JSONDecoder().decode(LetterAnswer.self, from: data).letter
    }

    /// POST /api/widget/letters/:id/open: a letter read inside its notification counts as opened.
    static func openLetter(_ id: String) async throws {
        guard UUID(uuidString: id) != nil else { return }
        try await post("api/widget/letters/\(id)/open", [:])
    }

    /// A note pulled from the jar (POST /api/widget/jar/pull).
    struct PulledNote: Decodable {
        struct Note: Decodable { var text: String; var byline: String?; var label: String? }
        var note: Note
        var fresh: Bool?
        var preview: Bool?
    }

    /// "Pull one" on the jar's notification: the same draw as the jar in the app (a preview on Josh's phone).
    static func pullJar(requestId: String = UUID().uuidString) async throws -> PulledNote {
        let data = try await post("api/widget/jar/pull", ["requestId": requestId])
        return try JSONDecoder().decode(PulledNote.self, from: data)
    }

    /// POST /api/widget/tap. Once the chat is sealed end to end, the signal is sealed here, on the
    /// phone, so the server never learns which one it was: { body, enc, clientId } (round 3e,
    /// 2026-11-30, KiriyaChatCrypto.sealTap). Before that: { kind, clientId }.
    /// `answers`: the key of their signal this one answers ("Hug back 🫂" on a notification sends
    /// "hug" answering "hug": "… hugged you back"; "Send one back ❤️" on a hug: "… responded with a heart").
    static func sendTap(_ kind: String, clientId: String? = nil, answers: String? = nil, answering: String? = nil) async throws {
        let id = clientId ?? Self.clientId("w", UUID().uuidString, kind)
        var body: [String: Any] = ["kind": kind, "clientId": id]
        if let sender = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.role), ["kiriya", "admin"].contains(sender),
           let sealed = KiriyaChatCrypto.sealTap(kind, clientId: id, sender: sender, answers: answers, answering: answering) {
            body = ["body": sealed.body, "enc": sealed.enc, "clientId": id]
        }
        try await post("api/widget/tap", body)
    }

    /// POST /api/widget/reply { text, enc?, replyTo?, clientId? }. Once the chat is sealed end to end
    /// (the app has put the chat key in the Keychain, KiriyaChatCrypto.swift), the reply is sealed
    /// here, on the phone, before it goes; the server refuses a plain one then.
    static func reply(_ text: String, replyTo: String?, clientId: String?) async throws {
        let words = String(text.prefix(2000))
        let id = clientId ?? Self.clientId("n", UUID().uuidString, "reply")
        var body: [String: Any] = ["text": words, "clientId": id]
        if let sender = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.role), ["kiriya", "admin"].contains(sender),
           let sealed = KiriyaChatCrypto.sealReply(words, clientId: id, sender: sender) {
            body["text"] = sealed.body
            body["enc"] = sealed.enc
        }
        if let replyTo, UUID(uuidString: replyTo) != nil { body["replyTo"] = replyTo }
        try await post("api/widget/reply", body)
    }

    /// GET /api/widget/app. A successful answer is cached for the widgets' next offline moment.
    static func fetchSnapshot() async throws -> KiriyaSnapshot {
        let (data, response) = try await URLSession.shared.data(for: try makeRequest("api/widget/app", method: "GET"))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw KiriyaAPIError.badResponse(status) }
        let snapshot = try JSONDecoder().decode(KiriyaSnapshot.self, from: data)
        if let text = String(data: data, encoding: .utf8) {
            KiriyaGroup.defaults?.set(text, forKey: KiriyaGroup.snapshot)
            KiriyaGroup.defaults?.set(Date().timeIntervalSince1970, forKey: KiriyaGroup.snapshotFetchedAt)
        }
        return snapshot
    }

    /// The last snapshot the app or a widget saved, if any.
    static func cachedSnapshot() -> KiriyaSnapshot? {
        guard let text = KiriyaGroup.defaults?.string(forKey: KiriyaGroup.snapshot), let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(KiriyaSnapshot.self, from: data)
    }

    /// Four widgets reload together; one network fetch a minute is plenty for all of them.
    static func freshSnapshot(maxAge: TimeInterval = 60) async -> KiriyaSnapshot? {
        if let fetched = KiriyaGroup.defaults?.object(forKey: KiriyaGroup.snapshotFetchedAt) as? Double,
           Date().timeIntervalSince1970 - fetched < maxAge,
           let cached = cachedSnapshot() {
            return cached
        }
        return (try? await fetchSnapshot()) ?? cachedSnapshot()
    }
}
