import AppKit
import ServiceManagement
import SwiftUI

/// The Spotify sign-in and the agent's address and token, asked for on first launch and behind the gear button.
struct SettingsView: View {
    @Bindable var store: Store
    @State private var url = ""
    @State private var token = ""
    @State private var clientId = ""
    @State private var opensAtLogin = SMAppService.mainApp.status == .enabled

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            spotify
            Text("HK agent").font(.headline).padding(.top, 8)
            Text("For the amp and the lights. Paste the setup link, or the agent's URL and its token.")
                .font(.caption)
                .foregroundStyle(.secondary)
            TextField("Agent URL or setup link", text: $url)
            SecureField(store.isConfigured ? "Token (leave empty to keep it)" : "Token", text: $token)
            Toggle("Open at login", isOn: $opensAtLogin)
                .onChange(of: opensAtLogin) { _, isOn in
                    do {
                        if isOn { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
                    } catch {
                        store.message = error.localizedDescription
                        opensAtLogin = SMAppService.mainApp.status == .enabled
                    }
                }
            HStack {
                Button("Quit") { NSApp.terminate(nil) }
                Spacer()
                if store.isConfigured {
                    Button("Cancel") { store.isEditingSettings = false }
                }
                Button("Save") {
                    store.save(url: url, token: token)
                    token = ""
                }
                .keyboardShortcut(.defaultAction)
                .disabled(url.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .onAppear { url = store.agentURL }
    }

    @ViewBuilder private var spotify: some View {
        Text("Spotify").font(.headline)

        if store.isSignedInToSpotify {
            HStack {
                Text("Signed in on this Mac.").font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button("Sign out") { store.signOutOfSpotify() }
            }
        } else {
            Text("Sign in to play without the agent. Until then, its Spotify session is used.")
                .font(.caption)
                .foregroundStyle(.secondary)
            TextField(
                store.hasAgent ? "Client ID (empty: asks the agent)" : "Spotify app client ID", text: $clientId)
            HStack {
                Button(store.isSigningIn ? "Open the sign-in page again" : "Sign in to Spotify") {
                    store.signInToSpotify(clientId: clientId)
                }
                .disabled(!store.hasAgent && clientId.trimmingCharacters(in: .whitespaces).isEmpty)
                if store.isSigningIn { ProgressView().controlSize(.small) }
            }
        }
    }
}
