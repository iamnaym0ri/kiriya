import UserNotifications

/// kiriya.love's Notification Service Extension (docs/refactor/MAC-BUILD.md).
///
/// Letters and little notes arrive with a drawn envelope, and new jar notes with the jar, so they
/// look special next to an ordinary chat message. The pictures ship inside this extension, so
/// nothing is downloaded. Chat messages sealed end to end arrive as "a new message ♡" with their
/// preview sealed; it's opened here. Sealed signals arrive as "a little something for you ♡" and get
/// their own title, words, sound and buttons back here. The server marks those pushes `mutable-content`
/// (server/push/apns.js); every other push never reaches this code. On any trouble the
/// notification shows as sent.
final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var best: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        best = request.content
        // A little note (or a letter's announcement) goes straight onto the Home Screen widget, with
        // no network fetch (KiriyaWidgets/Notes/NotesWidgetMailbox.swift).
        NotesWidgetMailbox.receive(request.content.userInfo)

        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            return deliver(request.content)
        }

        let kind = content.userInfo["kind"] as? String
        let picture: String?
        switch kind {
        case "letter", "note": picture = "envelope"
        case "jar": picture = "jar"
        default: picture = nil
        }

        // A chat message sealed end to end: the server only sent "a new message ♡" and the sealed
        // preview; open it here with the chat key the app keeps in the Keychain
        // (KiriyaShared/KiriyaChatCrypto.swift). With the chat lock on, it stays hidden.
        if kind == "chat", let sealed = content.userInfo["sealed"] as? [String: Any], !KiriyaChatCrypto.previewsHidden,
           let words = KiriyaChatCrypto.preview(sealed), !words.isEmpty {
            content.body = words
        }

        // A signal sealed end to end (round 3e, 2026-11-30): the server only knew who it was from.
        // Open which one it is, then give it back its own words, sound and buttons, as the server
        // used to (KiriyaChatCrypto.swift KiriyaSignals, from shared/taps.js). Signals always showed
        // their words, chat lock or not, and still do.
        if kind == "tap", let sealed = content.userInfo["sealed"] as? [String: Any],
           let found = KiriyaChatCrypto.signal(sealed), let sender = sealed["s"] as? String,
           let words = KiriyaSignals.words(found.key, sender: sender, from: content.title, answers: found.answers) {
            let signal = found.key
            content.title = words.title
            content.body = words.body
            content.sound = UNNotificationSound(named: UNNotificationSoundName(rawValue: KiriyaSignals.sound(signal)))
            // An answer to one of theirs is answered no further (Josh, 2026-11-30): no buttons, no card.
            content.categoryIdentifier = found.answers == nil ? KiriyaSignals.category(signal, sender: sender) : ""
            // The app's own handlers (the heartbeat while open, "Hug back") read which signal it was.
            var info = content.userInfo
            info["tap"] = signal
            content.userInfo = info
        }

        if let picture, let attachment = Self.attachment(named: picture) {
            content.attachments = [attachment]
        }
        // Letters and notes rise to the top of a notification summary.
        if kind == "letter" || kind == "note" {
            content.relevanceScore = 1.0
        }
        deliver(content)
    }

    override func serviceExtensionTimeWillExpire() {
        if let best { deliver(best) }
    }

    private func deliver(_ content: UNNotificationContent) {
        guard let handler = contentHandler else { return }
        contentHandler = nil
        handler(content)
    }

    /// A temporary copy of a bundled picture (the system moves attachment files into its own store,
    /// and an extension's bundle is read-only).
    private static func attachment(named name: String) -> UNNotificationAttachment? {
        guard let source = Bundle.main.url(forResource: name, withExtension: "png") else { return nil }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)-\(UUID().uuidString).png")
        do {
            try FileManager.default.copyItem(at: source, to: copy)
            return try UNNotificationAttachment(identifier: name, url: copy,
                                                options: [UNNotificationAttachmentOptionsTypeHintKey: "public.png"])
        } catch {
            return nil
        }
    }
}
