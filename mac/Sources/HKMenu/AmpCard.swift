import SwiftUI

/// The HK amp: whether it answers, its inputs (the last one picked here lit, as the amp cannot say), and its volume as
/// two square keys that keep stepping while held, with sleep and mute on either side, like on a remote.
struct AmpCard: View {
    @Bindable var store: Store
    @AppStorage(Store.ampFoldedKey) private var isFolded = false

    var body: some View {
        Section(
            title: "Amp", status: statusText, isOnline: store.isAmpOnline, isFolded: $isFolded,
            onCheck: { Task { await store.checkAmp() } }
        ) {
            IconKey(symbol: "power", help: "Amp off") { store.amp("off") }
        } content: {
            VStack(spacing: 10) {
                if !store.sources.isEmpty {
                    KeyGrid(
                        items: store.sources, id: \.self, isOn: { $0 == store.lastSource }, action: store.ampSource
                    ) { source in
                        HStack(spacing: 6) {
                            Led(isOn: source == store.lastSource)
                            Text(source)
                        }
                    }
                }

                HStack(spacing: 8) {
                    IconKey(symbol: "moon.fill", help: "Sleep timer") { store.amp("sleep") }
                    Bed {
                        PadKey(symbol: "minus", help: "Amp volume down, hold to keep going", height: 32) {
                            store.amp("volume-down")
                        }
                        PadKey(symbol: "plus", help: "Amp volume up, hold to keep going", height: 32) {
                            store.amp("volume-up")
                        }
                    }
                    .buttonRepeatBehavior(.enabled)
                    IconKey(symbol: "speaker.slash.fill", help: "Mute") { store.amp("mute") }
                }
            }
        }
    }

    private var statusText: String {
        switch store.isAmpOnline {
        case .none: "Checking"
        case .some(true): "Online"
        case .some(false): "Offline"
        }
    }
}
