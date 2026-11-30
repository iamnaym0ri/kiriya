import Capacitor
import Photos
import Security
import UIKit

/// The chat's native helpers (src/lib/chatCrypto/native.js), registered in MainViewController:
/// - setKeys / hasKey / clear: the chat keys in the Keychain the extensions read
///   (KiriyaShared/KiriyaChatCrypto.swift);
/// - setIdentity / getIdentity: each person's private key, this device only and only for the app
///   itself, so a phone that opens with Face ID never needs the passphrase again;
/// - setPrivacy: with the chat lock on, a soft cover hides the messages from the app switcher's
///   snapshot, and notification previews stay "a new message ♡";
/// - saveToPhotos: a photo or video from the chat (opened on the phone first, so it's the real
///   picture, not the sealed bytes) saved into the Photos app, asking only to add (Josh, 2026-11-30);
/// - pickEmoji: Apple's own emoji keyboard, straight away, for reacting with any emoji: the first
///   emoji tapped comes back, or nothing if the keyboard is put away (Josh, 2026-11-30);
/// - installUpdate: the one-tap install of a new build: iOS asks "Install?", and once that's
///   answered the app steps aside to the Home Screen, where the install runs (Josh, 2026-11-30).
@objc(KiriyaChatPlugin)
public class KiriyaChatPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KiriyaChatPlugin"
    public let jsName = "KiriyaChat"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setKeys", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setIdentity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getIdentity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPrivacy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveToPhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickEmoji", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "installUpdate", returnType: CAPPluginReturnPromise),
    ]

    private let identityService = "love.kiriya.app.chat-identity"
    private var coverOn = false
    private var cover: UIView?

    override public func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(willResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(didBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: chat keys

    @objc func setKeys(_ call: CAPPluginCall) {
        guard let incoming = call.getObject("keys") as? [String: String] else {
            call.reject("Missing keys")
            return
        }
        var stored = KiriyaChatCrypto.load() ?? KiriyaChatCrypto.Stored(current: nil, keys: [:])
        for (id, raw) in incoming where KiriyaChatCrypto.base64URLDecode(raw)?.count == 32 {
            stored.keys[id] = raw
        }
        if let current = call.getString("current") { stored.current = current }
        // A handful of keys at most (one per reset); keep the newest few.
        if stored.keys.count > 12, let current = stored.current {
            stored.keys = stored.keys.filter { $0.key == current || incoming[$0.key] != nil }
        }
        KiriyaChatCrypto.save(stored) ? call.resolve() : call.reject("Keychain error")
    }

    @objc func hasKey(_ call: CAPPluginCall) {
        let id = call.getString("id")
        call.resolve(["has": KiriyaChatCrypto.key(id) != nil])
    }

    @objc func clear(_ call: CAPPluginCall) {
        KiriyaChatCrypto.clear()
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: identityService] as CFDictionary)
        call.resolve()
    }

    // MARK: this person's private key

    private func identityQuery(_ role: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: identityService,
            kSecAttrAccount as String: role,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
    }

    @objc func setIdentity(_ call: CAPPluginCall) {
        guard let role = call.getString("role"), ["kiriya", "admin"].contains(role),
              let publicKey = call.getString("publicKey"), let privateKey = call.getString("privateKey"),
              let data = try? JSONSerialization.data(withJSONObject: ["publicKey": publicKey, "privateKey": privateKey])
        else {
            call.reject("Missing identity")
            return
        }
        SecItemDelete(identityQuery(role) as CFDictionary)
        var item = identityQuery(role)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil) == errSecSuccess ? call.resolve() : call.reject("Keychain error")
    }

    @objc func getIdentity(_ call: CAPPluginCall) {
        guard let role = call.getString("role") else {
            call.resolve([:])
            return
        }
        var query = identityQuery(role)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data,
              let found = try? JSONSerialization.jsonObject(with: data) as? [String: String]
        else {
            call.resolve([:])
            return
        }
        call.resolve(["publicKey": found["publicKey"] ?? "", "privateKey": found["privateKey"] ?? ""])
    }

    // MARK: saving a photo or video to the Photos app

    /// { data: base64, type: "image" | "video", mime }. Asks for add-only access the first time;
    /// rejects with code "denied" when it's off (the chat says where to turn it on).
    @objc func saveToPhotos(_ call: CAPPluginCall) {
        guard let encoded = call.getString("data"), let data = Data(base64Encoded: encoded), !data.isEmpty else {
            call.reject("Nothing to save", "empty")
            return
        }
        let isVideo = call.getString("type") == "video"
        let mime = (call.getString("mime") ?? "").lowercased()
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.reject("Photos access is off", "denied")
                return
            }
            var videoFile: URL?
            if isVideo {
                let ext = mime.contains("quicktime") ? "mov" : "mp4"
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("kiriya-\(UUID().uuidString).\(ext)")
                do {
                    try data.write(to: url)
                } catch {
                    call.reject("Couldn't save the video", "write")
                    return
                }
                videoFile = url
            }
            // Photos takes JPEG, PNG, HEIC and GIF as they are; anything else (WebP) goes in as a JPEG.
            let photo: Data? = isVideo ? nil
                : ["image/jpeg", "image/jpg", "image/png", "image/heic", "image/heif", "image/gif"].contains(mime) ? data
                : UIImage(data: data)?.jpegData(compressionQuality: 0.95)
            if !isVideo && photo == nil {
                call.reject("That picture couldn't be read", "decode")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                let request = PHAssetCreationRequest.forAsset()
                if let videoFile {
                    request.addResource(with: .video, fileURL: videoFile, options: nil)
                } else if let photo {
                    request.addResource(with: .photo, data: photo, options: nil)
                }
            }) { saved, error in
                if let videoFile { try? FileManager.default.removeItem(at: videoFile) }
                saved ? call.resolve() : call.reject(error?.localizedDescription ?? "Couldn't save", "failed")
            }
        }
    }

    // MARK: Apple's emoji keyboard, for a reaction

    private var emojiField: KiriyaEmojiField?
    private var emojiCall: CAPPluginCall?

    @objc func pickEmoji(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finishEmoji(nil)
            guard let host = self.bridge?.viewController?.view else {
                call.resolve([:])
                return
            }
            let field = KiriyaEmojiField(frame: CGRect(x: -40, y: -40, width: 1, height: 1))
            // Letters typed instead are cleared; the keyboard stays until an emoji or it's put away.
            field.onChange = { [weak self, weak field] text in
                if Self.emoji(in: text) != nil { self?.finishEmoji(text) } else { field?.text = "" }
            }
            field.onEnd = { [weak self] in self?.finishEmoji(nil) }
            host.addSubview(field)
            self.emojiField = field
            self.emojiCall = call
            if !field.becomeFirstResponder() { self.finishEmoji(nil) }
        }
    }

    /// Hands back the first emoji typed (a whole one: skin tones, families, flags), and puts the keyboard away.
    private func finishEmoji(_ text: String?) {
        guard let call = emojiCall else { return }
        emojiCall = nil
        let field = emojiField
        emojiField = nil
        field?.onChange = nil
        field?.onEnd = nil
        field?.resignFirstResponder()
        field?.removeFromSuperview()
        call.resolve(text.flatMap { Self.emoji(in: $0) }.map { ["emoji": $0] } ?? [:])
    }

    private static func emoji(in text: String) -> String? {
        text.first(where: { character in
            character.unicodeScalars.contains { $0.properties.isEmojiPresentation || $0.value == 0xFE0F }
        }).map { String($0) }
    }

    // MARK: installing a new build

    private var installAsked: Date?
    private var installPromptSeen = false

    @objc func installUpdate(_ call: CAPPluginCall) {
        guard let link = call.getString("url"), link.hasPrefix("itms-services://"), let url = URL(string: link) else {
            call.reject("Not an install link")
            return
        }
        DispatchQueue.main.async {
            self.installAsked = Date()
            self.installPromptSeen = false
            UIApplication.shared.open(url) { opened in
                if !opened { self.installAsked = nil }
                call.resolve(["opened": opened])
            }
        }
    }

    /// iOS's "Install?" covered the app and has been answered: off to the Home Screen, where the
    /// icon shows the install. (Only when that prompt was really shown, within a couple of minutes.)
    private func stepAsideForInstall() {
        guard let asked = installAsked, installPromptSeen, Date().timeIntervalSince(asked) < 120 else { return }
        installAsked = nil
        installPromptSeen = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            UIControl().sendAction(#selector(URLSessionTask.suspend), to: UIApplication.shared, for: nil)
        }
    }

    // MARK: the chat lock's privacy cover

    @objc func setPrivacy(_ call: CAPPluginCall) {
        let hidePreviews = call.getBool("hidePreviews") ?? false
        UserDefaults(suiteName: KiriyaChatCrypto.accessGroup)?.set(hidePreviews, forKey: KiriyaChatCrypto.hidePreviewsKey)
        DispatchQueue.main.async {
            self.coverOn = call.getBool("cover") ?? false
            if !self.coverOn { self.removeCover() }
        }
        call.resolve()
    }

    @objc private func willResignActive() {
        if installAsked != nil { installPromptSeen = true }
        guard coverOn, cover == nil, let window = bridge?.viewController?.view.window else { return }
        let view = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterialLight))
        view.frame = window.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let tint = UIView(frame: view.bounds)
        tint.backgroundColor = UIColor(red: 0.95, green: 0.91, blue: 0.97, alpha: 0.55)
        tint.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.contentView.addSubview(tint)
        let lock = UIImageView(image: UIImage(systemName: "lock.heart.fill"))
        lock.tintColor = UIColor(red: 0.56, green: 0.39, blue: 0.68, alpha: 1)
        lock.contentMode = .scaleAspectFit
        lock.translatesAutoresizingMaskIntoConstraints = false
        view.contentView.addSubview(lock)
        NSLayoutConstraint.activate([
            lock.centerXAnchor.constraint(equalTo: view.contentView.centerXAnchor),
            lock.centerYAnchor.constraint(equalTo: view.contentView.centerYAnchor),
            lock.widthAnchor.constraint(equalToConstant: 56),
            lock.heightAnchor.constraint(equalToConstant: 56),
        ])
        window.addSubview(view)
        cover = view
    }

    @objc private func didBecomeActive() {
        removeCover()
        stepAsideForInstall()
    }

    private func removeCover() {
        cover?.removeFromSuperview()
        cover = nil
    }
}

/// A field no one sees that opens on the emoji keyboard (its input mode is the system's "emoji" one,
/// when she has it among her keyboards; otherwise her usual keyboard, with its emoji key).
final class KiriyaEmojiField: UITextField, UITextFieldDelegate {
    var onChange: ((String) -> Void)?
    var onEnd: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        autocorrectionType = .no
        spellCheckingType = .no
        alpha = 0.01
        addTarget(self, action: #selector(changed), for: .editingChanged)
    }

    required init?(coder: NSCoder) {
        nil
    }

    override var textInputContextIdentifier: String? { "love.kiriya.app.reaction-emoji" }

    override var textInputMode: UITextInputMode? {
        UITextInputMode.activeInputModes.first { $0.primaryLanguage == "emoji" } ?? super.textInputMode
    }

    @objc private func changed() {
        if let text, !text.isEmpty { onChange?(text) }
    }

    func textFieldDidEndEditing(_ textField: UITextField) {
        onEnd?()
    }
}
