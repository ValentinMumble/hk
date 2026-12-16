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
            Text("HK agent").font(.machine(17)).padding(.top, 10)
            Text("For the amp, the radio and Hue lights. Paste the setup link, or the agent's URL and its token.")
                .font(.machine(12))
                .foregroundStyle(Machine.muted)
                // Whole sentences are easier to read in small letters
                .textCase(nil)
            TextField("Agent URL or setup link", text: $url).modifier(Well())
            SecureField(store.hasAgent ? "Token (leave empty to keep it)" : "Token", text: $token).modifier(Well())
            HStack {
                Button(action: toggleOpensAtLogin) {
                    HStack(spacing: 6) {
                        Led(isOn: opensAtLogin)
                        Text("Open at login")
                    }
                }
                .buttonStyle(KeyStyle(isOn: opensAtLogin))
                .accessibilityAddTraits(opensAtLogin ? .isSelected : [])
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
                .buttonStyle(KeyStyle(plastic: .blue))
                .disabled(url.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.top, 8)
        }
        .buttonStyle(KeyStyle())
        .onAppear { url = store.agentURL }
    }

    private func toggleOpensAtLogin() {
        do {
            if opensAtLogin { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch {
            store.message = error.localizedDescription
        }
        opensAtLogin = SMAppService.mainApp.status == .enabled
    }

    @ViewBuilder private var spotify: some View {
        Text("Spotify").font(.machine(17))

        if store.isSignedInToSpotify {
            HStack {
                Text("Signed in on this Mac.").font(.machine(12)).foregroundStyle(Machine.muted).textCase(nil)
                Spacer()
                Button("Sign out") { store.signOutOfSpotify() }
            }
        } else {
            Text("Sign in to play without the agent. Until then, its Spotify session is used.")
                .font(.machine(12))
                .foregroundStyle(Machine.muted)
                // Whole sentences are easier to read in small letters
                .textCase(nil)
            TextField(
                store.hasAgent ? "Client ID (empty: asks the agent)" : "Spotify app client ID", text: $clientId
            )
            .modifier(Well())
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

/// A field cut into the case. What is typed keeps its capitals.
private struct Well: ViewModifier {
    func body(content: Content) -> some View {
        content
            .textFieldStyle(.plain)
            .textCase(nil)
            .padding(.horizontal, 8)
            .frame(height: 32)
            .background {
                RoundedRectangle(cornerRadius: 3)
                    .fill(Machine.well)
                    .strokeBorder(Machine.edge, lineWidth: 1)
            }
    }
}
