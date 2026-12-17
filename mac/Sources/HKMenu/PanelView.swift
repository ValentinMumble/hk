import AppKit
import SwiftUI

/// The panel under the menu bar icon, or in the floating window when pinned: one case with the player, the amp and the
/// lights. The amp only shows with an agent, the lights when that agent has a Hue bridge.
struct PanelView: View {
    @Bindable var store: Store
    var isPinned = false
    @AppStorage(Store.ampFoldedKey) private var isAmpFolded = false
    @AppStorage(Store.lightsFoldedKey) private var isLightsFolded = false

    var body: some View {
        VStack(spacing: 11) {
            if store.isEditingSettings || !store.isConfigured {
                SettingsView(store: store)
            } else {
                SpotifyCard(store: store, isPinned: isPinned)
                if store.hasAgent && !isAmpFolded { AmpCard(store: store) }
                if hasLights && !isLightsFolded { LightsCard(store: store) }
                foldedKeys
            }
        }
        .padding(14)
        .frame(width: 364)
        .font(.words(13))
        .foregroundStyle(Machine.ink)
        // Keys and titles are in lowercase; names and sentences keep their capitals
        .textCase(.lowercase)
        .background { casing }
        .overlay(alignment: .top) { banner }
        .animation(.easeInOut(duration: 0.25), value: [store.message, store.notice])
        // An error or a notice shows for a few seconds, then goes
        .task(id: [store.message, store.notice]) {
            guard store.message != nil || store.notice != nil else { return }

            try? await Task.sleep(for: .seconds(4))
            store.message = nil
            store.notice = nil
        }
        // The panel becomes key each time it opens: the playback and the devices' state are read again
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification)) { _ in
            store.panelOpened()
        }
    }

    /// The case: it fills the menu bar's panel, and is the whole window when pinned.
    @ViewBuilder private var casing: some View {
        if isPinned {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(.clear)
                .strokeBorder(Machine.edge, lineWidth: 1)
                .background { Casting().clipShape(.rect(cornerRadius: 16, style: .continuous)) }
                .overlay { WindowHandle() }
        } else {
            Casting().ignoresSafeArea()
        }
    }

    /// The folded parts, side by side in one row at the bottom. A device is checked again as its part unfolds: a
    /// folded part's device is not checked in the background.
    @ViewBuilder private var foldedKeys: some View {
        if store.hasAgent && (isAmpFolded || (hasLights && isLightsFolded)) {
            HStack(spacing: 6) {
                if isAmpFolded {
                    FoldedKey(title: "Amp", isOnline: store.isAmpOnline) {
                        unfold { isAmpFolded = false }
                        Task { await store.checkAmp() }
                    }
                }
                if hasLights && isLightsFolded {
                    FoldedKey(title: "Lights", isOnline: store.isHueReachable) {
                        unfold { isLightsFolded = false }
                        Task { await store.loadLights() }
                    }
                }
                Spacer(minLength: 0)
            }
        }
    }

    private var hasLights: Bool { store.hasAgent && store.hasHue }

    private func unfold(_ change: () -> Void) {
        withAnimation(.easeInOut(duration: 0.2)) { change() }
    }

    @ViewBuilder private var banner: some View {
        if let message = store.message {
            bannerText(message, isError: true)
        } else if let notice = store.notice {
            bannerText(notice, isError: false)
        }
    }

    /// A small plate over the case, with a light on for an error. A song's name in it keeps its capitals.
    private func bannerText(_ text: String, isError: Bool) -> some View {
        HStack(spacing: 8) {
            if isError { Led(isOn: true) }
            Text(text).textCase(nil).lineLimit(2)
        }
        .font(.words(12))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background {
            RoundedRectangle(cornerRadius: 4)
                .fill(Machine.panel)
                .strokeBorder(Machine.edge, lineWidth: 1)
                .shadow(color: .black.opacity(0.25), radius: 10, y: 5)
        }
        .padding(.top, 6)
        .padding(.horizontal, 16)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}
