import AppKit
import CryptoKit
import Foundation
import Network

/// This Mac's Spotify login, kept in the login keychain. It is made in the browser with PKCE, which needs the Spotify
/// app's client ID but not its secret.
struct SpotifyLogin: Codable, Sendable {
    let clientId: String
    let accessToken: String
    let refreshToken: String
    let expiresAt: Date

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// Must be listed as a redirect URI in the Spotify app's settings, exactly like this.
    static let redirectURI = "http://127.0.0.1:9900/"
    private static let accounts = URL(string: "https://accounts.spotify.com")!
    private static let scopes = [
        "user-read-playback-state", "user-modify-playback-state", "user-read-currently-playing",
        "playlist-read-private", "user-library-read", "user-library-modify",
    ]

    // MARK: Keychain

    static func saved() -> SpotifyLogin? {
        guard let text = Keychain.read(.spotifyLogin) else { return nil }

        return try? JSONDecoder().decode(SpotifyLogin.self, from: Data(text.utf8))
    }

    func save() {
        guard let data = try? JSONEncoder().encode(self) else { return }

        Keychain.save(String(decoding: data, as: UTF8.self), as: .spotifyLogin)
    }

    // MARK: Signing in

    /// Opens Spotify's page in the browser and waits for its answer, for up to 3 minutes.
    static func signIn(clientId: String) async throws -> SpotifyLogin {
        let verifier = randomText()
        let state = randomText()
        let page = authorizeURL(clientId: clientId, verifier: verifier, state: state)
        let answer = try await LoopbackListener.answer(port: 9900, state: state) {
            Task { @MainActor in NSWorkspace.shared.open(page) }
        }

        guard let code = answer["code"] else {
            throw Failure(errorDescription: "Spotify sign-in stopped: \(answer["error"] ?? "no code received")")
        }

        return try await token(
            [
                "grant_type": "authorization_code", "code": code, "redirect_uri": redirectURI,
                "client_id": clientId, "code_verifier": verifier,
            ], clientId: clientId, previousRefreshToken: nil)
    }

    static func authorizeURL(clientId: String, verifier: String, state: String) -> URL {
        accounts.appending(path: "authorize").appending(queryItems: [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "scope", value: scopes.joined(separator: " ")),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "code_challenge", value: challenge(for: verifier)),
        ])
    }

    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    private static func randomText() -> String {
        base64URL(Data((0..<48).map { _ in UInt8.random(in: .min ... .max) }))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    // MARK: Tokens

    /// A fresh access token. Spotify also gives a new refresh token, and the old one stops working.
    func renewed() async throws -> SpotifyLogin {
        try await Self.token(
            ["grant_type": "refresh_token", "refresh_token": refreshToken, "client_id": clientId],
            clientId: clientId, previousRefreshToken: refreshToken)
    }

    private struct Reply: Decodable {
        let accessToken: String?
        let refreshToken: String?
        let expiresIn: Double?
        let error: String?
        let errorDescription: String?
    }

    private static func token(
        _ form: [String: String], clientId: String, previousRefreshToken: String?
    ) async throws -> SpotifyLogin {
        var request = URLRequest(url: accounts.appending(path: "api/token"), timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(formEncoded(form).utf8)

        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let reply = try? SpotifyClient.decode(Reply.self, from: data)

        if reply?.error == "invalid_grant", previousRefreshToken != nil { throw SpotifyClient.LoginExpired() }

        guard status < 400, let accessToken = reply?.accessToken,
            let refreshToken = reply?.refreshToken ?? previousRefreshToken
        else {
            throw Failure(
                errorDescription: "Spotify login failed: \(reply?.errorDescription ?? reply?.error ?? "HTTP \(status)")"
            )
        }

        return SpotifyLogin(
            clientId: clientId, accessToken: accessToken, refreshToken: refreshToken,
            expiresAt: Date().addingTimeInterval(reply?.expiresIn ?? 3600))
    }

    static func formEncoded(_ form: [String: String]) -> String {
        let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

        return form.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: plain) ?? "")" }
            .joined(separator: "&")
    }
}

/// A web server for one answer: the browser comes back to this Mac with the result of the sign-in.
enum LoopbackListener {
    /// The query of the first request that carries `state`; other requests are turned away. Only this Mac can reach it.
    static func answer(
        port: UInt16, state: String, timeout: Duration = .seconds(180), onReady: @escaping @Sendable () -> Void
    ) async throws -> [String: String] {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .init(rawValue: port)!)
        parameters.allowLocalEndpointReuse = true
        let listener = try NWListener(using: parameters)
        let queue = DispatchQueue(label: "dev.vumble.hk.sign-in")
        let (answers, continuation) = AsyncThrowingStream.makeStream(of: [String: String].self)

        listener.stateUpdateHandler = { listenerState in
            switch listenerState {
            case .ready: onReady()
            case .failed(let error): continuation.finish(throwing: error)
            default: break
            }
        }
        listener.newConnectionHandler = { connection in
            connection.start(queue: queue)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { data, _, _, _ in
                let query = self.query(ofRequest: String(decoding: data ?? Data(), as: UTF8.self))
                let isAnswer = query["state"] == state
                let text = isAnswer ? "Done, you can close this tab and go back to HK." : "Nothing here."
                let reply = """
                    HTTP/1.1 \(isAnswer ? "200 OK" : "404 Not Found")\r
                    Content-Type: text/plain; charset=utf-8\r
                    Content-Length: \(text.utf8.count)\r
                    Connection: close\r
                    \r
                    \(text)
                    """
                connection.send(
                    content: Data(reply.utf8),
                    completion: .contentProcessed { _ in
                        connection.cancel()
                        if isAnswer { continuation.yield(query) }
                    })
            }
        }
        listener.start(queue: queue)

        let timer = Task {
            try await Task.sleep(for: timeout)
            continuation.finish(
                throwing: SpotifyLogin.Failure(errorDescription: "Spotify sign-in timed out, try again"))
        }
        defer {
            timer.cancel()
            listener.cancel()
        }

        for try await answer in answers { return answer }

        throw CancellationError()
    }

    /// The query parameters of an HTTP request, read from its first line: "GET /?code=…&state=… HTTP/1.1".
    static func query(ofRequest request: String) -> [String: String] {
        let parts = request.prefix { !$0.isNewline }.split(separator: " ")

        guard parts.count >= 2, let items = URLComponents(string: String(parts[1]))?.queryItems else { return [:] }

        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
    }
}
