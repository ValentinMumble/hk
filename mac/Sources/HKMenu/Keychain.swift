import Foundation
import Security

/// The agent token and the Spotify login live in the login keychain, never in the app's settings file.
enum Keychain {
    enum Entry: String {
        case agentToken = "agent-token"
        case spotifyLogin = "spotify-login"
    }

    private static func item(_ entry: Entry) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "dev.vumble.hk",
            kSecAttrAccount as String: entry.rawValue,
        ]
    }

    static func read(_ entry: Entry) -> String? {
        var query = item(entry)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?

        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else {
            return nil
        }

        return String(data: data, encoding: .utf8)
    }

    static func save(_ value: String, as entry: Entry) {
        delete(entry)
        var attributes = item(entry)
        attributes[kSecValueData as String] = Data(value.utf8)
        SecItemAdd(attributes as CFDictionary, nil)
    }

    static func delete(_ entry: Entry) {
        SecItemDelete(item(entry) as CFDictionary)
    }
}
