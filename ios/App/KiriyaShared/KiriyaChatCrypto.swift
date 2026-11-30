import CryptoKit
import Foundation
import Security

// The chat's end-to-end encryption, native side (docs/refactor/CHAT-CRYPTO.md). The web app derives
// the chat key and hands its bytes to the Keychain (ios/App/App/KiriyaChatPlugin.swift), in an item
// whose access group is the App Group, so the notification extension can open a message's preview,
// the widgets the last message, and a reply typed into a notification can be sealed before it goes.
// Formats match src/lib/chatCrypto/core.js exactly:
//   sealed value   base64url( nonce[12] ‖ ciphertext ‖ tag[16] )  (CryptoKit's "combined")
//   AAD            "kiriya.love/chat/v1|<field>|<sender>|<kind>"   field: message | media | notify
//   plaintext      JSON { "c": clientId, "t": text }, padded with spaces to 32-byte steps
//   signals        kind "tap": `t` is the signal's key, in the body and the preview alike
// Target membership: App, KiriyaWidgets, KiriyaNotificationService, KiriyaNotificationContent.
// Self-contained on purpose: the service extension doesn't compile KiriyaShared.swift.

enum KiriyaChatCrypto {
    static let accessGroup = "group.love.kiriya.app"
    static let keysService = "love.kiriya.app.chat-keys"
    static let keysAccount = "keys"
    /// App Group flag the chat lock sets: notification previews stay "a new message ♡".
    static let hidePreviewsKey = "chatHidePreviews"

    struct Stored: Codable {
        var current: String?
        var keys: [String: String]
    }

    // MARK: - Keychain

    private static var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keysService,
            kSecAttrAccount as String: keysAccount,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
    }

    static func load() -> Stored? {
        var query = baseQuery
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Stored.self, from: data)
    }

    @discardableResult
    static func save(_ stored: Stored) -> Bool {
        guard let data = try? JSONEncoder().encode(stored) else { return false }
        SecItemDelete(baseQuery as CFDictionary)
        var item = baseQuery
        item[kSecValueData as String] = data
        // Readable while the phone is locked (after its first unlock), so previews open on the Lock
        // Screen; never synced to iCloud, never restored onto another phone.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func clear() {
        SecItemDelete(baseQuery as CFDictionary)
    }

    static func key(_ id: String?) -> SymmetricKey? {
        guard let id, let stored = load(), let text = stored.keys[id], let raw = base64URLDecode(text), raw.count == 32 else { return nil }
        return SymmetricKey(data: raw)
    }

    static var currentKeyId: String? { load()?.current }

    static var previewsHidden: Bool { UserDefaults(suiteName: accessGroup)?.bool(forKey: hidePreviewsKey) ?? false }

    // MARK: - Sealing and opening

    static func aad(_ field: String, sender: String, kind: String) -> Data {
        Data("kiriya.love/chat/v1|\(field)|\(sender)|\(kind)".utf8)
    }

    static func open(_ sealed: String, key: SymmetricKey, aad: Data) -> [String: Any]? {
        guard let bytes = base64URLDecode(sealed), bytes.count >= 28,
              let box = try? AES.GCM.SealedBox(combined: bytes),
              let plain = try? AES.GCM.open(box, using: key, authenticating: aad),
              let object = try? JSONSerialization.jsonObject(with: plain) as? [String: Any]
        else { return nil }
        return object
    }

    static func seal(_ value: [String: Any], key: SymmetricKey, aad: Data) -> String? {
        guard var plain = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        let size = ((plain.count + 1 + 31) / 32) * 32
        plain.append(contentsOf: [UInt8](repeating: 0x20, count: size - plain.count))
        guard let box = try? AES.GCM.seal(plain, using: key, authenticating: aad), let combined = box.combined else { return nil }
        return base64URLEncode(combined)
    }

    /// The words of a sealed chat notification (server/lib/chatKeys.js sealedNotification):
    /// `sealed` = { k: key id, s: sender, t: kind, c: clientId, n: sealed preview | b: sealed body }.
    static func preview(_ sealed: [String: Any]) -> String? {
        guard let keyId = sealed["k"] as? String, let sender = sealed["s"] as? String, let kind = sealed["t"] as? String,
              let key = key(keyId) else { return nil }
        let clientId = sealed["c"] as? String
        if let n = sealed["n"] as? String, let opened = open(n, key: key, aad: aad("notify", sender: sender, kind: kind)) {
            guard clientId == nil || opened["c"] as? String == clientId else { return nil }
            return opened["t"] as? String
        }
        if let b = sealed["b"] as? String, let opened = open(b, key: key, aad: aad("message", sender: sender, kind: kind)) {
            guard clientId == nil || opened["c"] as? String == clientId else { return nil }
            let text = (opened["t"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return kind == "text" ? String(text.prefix(180)) : nil
        }
        return nil
    }

    /// A reply typed into a notification, sealed like the app seals one: the body, plus the preview
    /// her phone's notification shows. Nil when there's no chat key here (the chat isn't sealed yet).
    static func sealReply(_ text: String, clientId: String, sender: String) -> (body: String, enc: [String: Any])? {
        guard let id = currentKeyId, let key = key(id),
              let body = seal(["c": clientId, "t": text], key: key, aad: aad("message", sender: sender, kind: "text")),
              let notify = seal(["c": clientId, "t": String(text.prefix(180))], key: key, aad: aad("notify", sender: sender, kind: "text"))
        else { return nil }
        return (body, ["v": 1, "k": id, "n": notify])
    }

    /// A sealed signal's key ("hug", "night"…) from a notification or the widget snapshot (round 3e,
    /// 2026-11-30: the server can't read which one it is), and the key of the signal it answers, if
    /// any (`re` inside the seal: the same one is "Kiriya kissed you back", another "Josh responded
    /// with a long hug"). `sealed` = { k, s, t: "tap", c, n | b }.
    static func signal(_ sealed: [String: Any]) -> (key: String, answers: String?)? {
        guard let keyId = sealed["k"] as? String, let sender = sealed["s"] as? String, (sealed["t"] as? String) == "tap",
              let key = key(keyId) else { return nil }
        let clientId = sealed["c"] as? String
        let opened: [String: Any]?
        if let n = sealed["n"] as? String {
            opened = open(n, key: key, aad: aad("notify", sender: sender, kind: "tap"))
        } else if let b = sealed["b"] as? String {
            opened = open(b, key: key, aad: aad("message", sender: sender, kind: "tap"))
        } else {
            opened = nil
        }
        guard let opened, clientId == nil || opened["c"] as? String == clientId,
              let signal = opened["t"] as? String, KiriyaSignals.entry(signal) != nil else { return nil }
        let answers = (opened["re"] as? String).flatMap { KiriyaSignals.entry($0) != nil ? $0 : nil }
        return (signal, answers)
    }

    /// A signal sealed like the app seals one (src/lib/chatCrypto.js): the body and the preview both
    /// hold just its key, and `re`, the key of the signal it answers, when it answers one of theirs.
    /// Nil when there's no chat key here (the chat isn't sealed yet).
    static func sealTap(_ signal: String, clientId: String, sender: String, answers: String? = nil, answering: String? = nil) -> (body: String, enc: [String: Any])? {
        var plain: [String: Any] = ["c": clientId, "t": signal]
        if let answers {
            plain["re"] = answers
            // Which of their signals exactly (its id): each is answered once (src/lib/chatCrypto/core.js).
            if let answering, !answering.isEmpty { plain["ri"] = answering }
        }
        guard let id = currentKeyId, let key = key(id),
              let body = seal(plain, key: key, aad: aad("message", sender: sender, kind: "tap")),
              let notify = seal(plain, key: key, aad: aad("notify", sender: sender, kind: "tap"))
        else { return nil }
        return (body, ["v": 1, "k": id, "n": notify])
    }

    // MARK: - base64url

    static func base64URLDecode(_ text: String) -> Data? {
        var value = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while value.count % 4 != 0 { value.append("=") }
        return Data(base64Encoded: value)
    }

    static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

/// The seven signals' own words, so the notification extension can word a sealed signal exactly as
/// the server used to (shared/taps.js tapWords and tapCategory): each of them in their own words,
/// the signal's own sound, and its own buttons.
enum KiriyaSignals {
    // BEGIN signal words (generated by scripts/signal-words-swift.mjs from shared/taps.js; don't edit by hand)
    static let all: [String: [String: String]] = [
        "thinking": ["kaomoji": "(˘︶˘)♡", "push": "{from} is thinking of you ♡", "note": "right now, and always", "sound": "thinking", "admin.note": "Cause I love you soo much!", "kiriya.note": "and I love u moreee🥹", "back.push": "{from} is thinking of you too ♡", "back.note": "always, always", "respond.push": "{from} responded with a heart ♡", "respond.with": "a heart"],
        "love": ["kaomoji": "(˘ε˘)♡", "push": "{from} loves you 🩷", "note": "more than anything", "sound": "morning", "back.push": "{from} loves you too 🩷", "back.note": "always and forever", "respond.push": "{from} responded with an \"I love you\" 🩷", "respond.with": "an \"I love you\""],
        "hug": ["kaomoji": "(っ´▽`)っ", "push": "{from} sent you a big hug 🫂", "note": "a long, warm squeeze", "sound": "hug", "admin.note": "I'm hugging u now babyy can u feel itt?", "kiriya.note": "squeezing u reallyy tightt, hug me backk🥺", "back.push": "{from} hugged you back 🫂", "back.note": "even tighter this time", "respond.push": "{from} responded with a long hug 🫂", "respond.with": "a long hug"],
        "kiss": ["kaomoji": "(˘ ³˘)♥", "push": "{from} sent you a kiss 😘", "note": "mwah", "sound": "kiss", "admin.note": "mwaaaaaahhh", "kiriya.note": "mwah mwah mwahhh💋", "back.push": "{from} kissed you back 😘", "back.note": "mwah right back at you", "respond.push": "{from} responded with a kiss 😘", "respond.with": "a kiss"],
        "miss": ["kaomoji": "(｡•︿•｡)", "push": "{from} misses you 😖", "note": "wish you were here", "sound": "miss", "admin.note": "Come here babyy🥺❤️", "kiriya.note": "hurry back to mee🥺💕", "back.push": "{from} misses you too 😖", "back.note": "so so much", "respond.push": "{from} responded with an \"I miss you\" 😖", "respond.with": "an \"I miss you\""],
        "night": ["kaomoji": "(－ω－)zZ", "push": "goodnight from {from} 🌙", "note": "sleep well, sweet dreams", "sound": "night", "admin.push": "goodnight my lovee❤️😌", "admin.note": "sleeep well", "kiriya.push": "nightyy night baby🌙", "kiriya.note": "dream of mee okayy?💤", "back.push": "{from} said goodnight back 🌙", "back.note": "sweet dreams to you too", "respond.push": "{from} responded with a goodnight 🌙", "respond.with": "a goodnight"],
        "eat": ["kaomoji": "(˘ω˘)っ🍙", "push": "{from} says: eat something 🍙", "note": "a little snack, for me?", "sound": "water", "back.push": "{from} is eating something too 🍙", "back.note": "a bite for you, a bite for me", "respond.push": "{from} responded with a reminder to eat something 🍙", "respond.with": "a reminder to eat something"],
        "morning": ["kaomoji": "(＾▽＾)ノ", "push": "good morning from {from} ☀️", "note": "have the loveliest day", "sound": "morning", "admin.push": "morning babyyy❤️", "admin.note": "sleep well hunn?", "kiriya.push": "good morninggg babe☀️🥰", "kiriya.note": "wakey wakeyy, I missed uu", "back.push": "{from} said good morning back ☀️", "back.note": "have the loveliest day too", "respond.push": "{from} responded with a good morning ☀️", "respond.with": "a good morning"],
        "water": ["kaomoji": "(˘▽˘)っ旦", "push": "{from} says: drink some water 💧", "note": "a little sip, for me?", "sound": "water", "kiriya.note": "stay hydratedd for mee💧", "back.push": "{from} is drinking water too 💧", "back.note": "a sip for you, a sip for me", "respond.push": "{from} responded with a reminder to drink water 💧", "respond.with": "a reminder to drink water"],
    ]
    // END signal words

    /// One signal's words: the app's latest copy (it writes shared/taps.js's table into the App Group
    /// as "signalWords" each time it opens, so new words need no new build), else the built-in one.
    static func entry(_ signal: String) -> [String: String]? {
        if let text = UserDefaults(suiteName: KiriyaChatCrypto.accessGroup)?.string(forKey: "signalWords"),
           let data = text.data(using: .utf8),
           let table = (try? JSONSerialization.jsonObject(with: data)) as? [String: [String: String]],
           let fresh = table[signal], fresh["push"] != nil {
            return fresh
        }
        return all[signal]
    }

    /// The title and the second line, `{from}` filled in with the sender's name (shared/taps.js
    /// tapWords). Answering theirs: the same one sent back ("Kiriya kissed you back 😘"), another
    /// responding ("Josh responded with a long hug 🫂").
    static func words(_ signal: String, sender: String, from: String, answers: String? = nil) -> (title: String, body: String)? {
        guard let entry = entry(signal) else { return nil }
        let back = answers == signal
        let responds = answers != nil && !back
        let push = (back ? entry["back.push"] : responds ? entry["respond.push"] : nil) ?? entry["\(sender).push"] ?? entry["push"] ?? ""
        let note = (back ? entry["back.note"] : nil) ?? entry["\(sender).note"] ?? entry["note"] ?? ""
        return (push.replacingOccurrences(of: "{from}", with: from), "\(entry["kaomoji"] ?? "")  \(note)")
    }

    /// The notification's buttons (ios/App/App/KiriyaNotifications.swift): ♡ has just "Send one
    /// back"; every other signal also offers itself straight back; her hug reads differently on his.
    static func category(_ signal: String, sender: String) -> String {
        if signal == "thinking" { return "TAP" }
        let base = "TAP_\(signal.uppercased())"
        return sender == "kiriya" && signal == "hug" ? "\(base)_FOR_JOSH" : base
    }

    /// The signal's own sound in the app (ios/App/App/Sounds, server/push/apns.js).
    static func sound(_ signal: String) -> String { "SignalsWidget-\(entry(signal)?["sound"] ?? signal).caf" }
}
