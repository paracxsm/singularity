import Foundation
import Security
import WebKit

struct SpotifyError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// Native Spotify Web API client for CarPlay. The web app does the sign-in; it hands its tokens
// over through Bridge, and the refresh token is kept in the Keychain so CarPlay still works when
// the phone app has not been opened since the phone restarted.
actor Spotify {
    static let shared = Spotify()

    private var access: String?
    private var expires = Date.distantPast
    private var refreshing: Task<String, Error>?
    private let clientID = Bundle.main.object(forInfoDictionaryKey: "SpotifyClientID") as? String ?? ""

    /// The web app signed in, refreshed or signed out.
    func adopt(access: String?, refresh: String?, expiresMs: Double?) {
        self.access = access
        expires = expiresMs.map { Date(timeIntervalSince1970: $0 / 1000) } ?? .distantPast
        Keychain.set("refresh", refresh)
    }

    func token() async throws -> String {
        if let access, Date() < expires { return access }
        if let refreshing { return try await refreshing.value }
        let task = Task { try await refresh() }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    private func refresh() async throws -> String {
        guard let refresh = Keychain.get("refresh") else { throw SpotifyError("Open Singularity on your iPhone and connect Spotify.") }
        var req = URLRequest(url: URL(string: "https://accounts.spotify.com/api/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let form = ["grant_type": "refresh_token", "refresh_token": refresh, "client_id": clientID]
        req.httpBody = form.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")" }
            .joined(separator: "&").data(using: .utf8)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200,
              let j = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let newAccess = j["access_token"] as? String else {
            throw SpotifyError("Spotify sign-in expired. Open Singularity on your iPhone to sign in again.")
        }
        let newRefresh = j["refresh_token"] as? String ?? refresh
        let expiresMs = (Date().timeIntervalSince1970 + (j["expires_in"] as? Double ?? 3600) - 60) * 1000
        adopt(access: newAccess, refresh: newRefresh, expiresMs: expiresMs)
        // Keep the web app on the same tokens, in case Spotify retired the old refresh token.
        await Bridge.write(["access_token": newAccess, "refresh_token": newRefresh, "expires": expiresMs])
        return newAccess
    }

    func get(_ path: String) async throws -> [String: Any] {
        let (data, code) = try await request("GET", path, nil)
        guard code < 300 else { throw SpotifyError("Spotify didn't answer (\(code)).") }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// Starts playback on the active Spotify device, or else on this iPhone's Spotify app.
    func play(_ body: [String: Any]) async throws {
        let devices = try await get("/me/player/devices")["devices"] as? [[String: Any]] ?? []
        let pick = devices.first { $0["is_active"] as? Bool == true }
            ?? devices.first { $0["type"] as? String == "Smartphone" }
            ?? devices.first
        guard let id = pick?["id"] as? String else {
            throw SpotifyError("Open the Spotify app on your iPhone once, then try again.")
        }
        let (_, code) = try await request("PUT", "/me/player/play?device_id=\(id)", body)
        guard code < 300 else { throw SpotifyError("Spotify couldn't start that (\(code)).") }
    }

    private func request(_ method: String, _ path: String, _ body: [String: Any]?) async throws -> (Data, Int) {
        let token = try await token()
        var req = URLRequest(url: URL(string: "https://api.spotify.com/v1" + path)!)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { access = nil }
        return (data, code)
    }
}

// Web app <-> native token hand-off.
@MainActor
enum Bridge {
    static weak var web: WKWebView?

    /// Runs in the web app: reports the stored Spotify tokens now and whenever they change.
    static let watchScript = """
    (() => {
      const KEY = 'lw.spotify';
      const post = () => { try { window.webkit.messageHandlers.auth.postMessage(localStorage.getItem(KEY) || ''); } catch {} };
      const set = Storage.prototype.setItem, rm = Storage.prototype.removeItem;
      Storage.prototype.setItem = function (k, v) { set.call(this, k, v); if (this === localStorage && k === KEY) post(); };
      Storage.prototype.removeItem = function (k) { rm.call(this, k); if (this === localStorage && k === KEY) post(); };
      post();
    })();
    """

    static func write(_ tokens: [String: Any]) {
        guard let web, let data = try? JSONSerialization.data(withJSONObject: tokens), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("localStorage.setItem('lw.spotify', JSON.stringify(\(json)))", completionHandler: nil)
    }
}

enum Keychain {
    private static let service = "singularity.spotify"

    static func get(_ key: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: key, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func set(_ key: String, _ value: String?) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(q as CFDictionary)
        guard let value else { return }
        var add = q
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock // readable by CarPlay while the phone is locked
        SecItemAdd(add as CFDictionary, nil)
    }
}
