import SwiftUI

/// The Hue lights: whether the bridge answers, the everyday scene and "all off", each light as a key (a click toggles
/// it), and the other scenes.
struct LightsCard: View {
    @Bindable var store: Store
    @AppStorage(Store.lightsFoldedKey) private var isFolded = false

    var body: some View {
        Section(
            title: "Lights", status: statusText, isOnline: store.isHueReachable, isFolded: $isFolded,
            onCheck: { Task { await store.checkHue() } }
        ) {
            if let mainScene {
                Button {
                    store.recall(mainScene)
                } label: {
                    Text(sceneLabel(mainScene)).textCase(nil)
                }
                .buttonStyle(KeyStyle(height: 28))
            }
            if store.hasHue {
                Button(action: store.lightsOff) {
                    HStack(spacing: 5) {
                        Image(systemName: "power").font(.system(size: 11))
                        Text("All off")
                    }
                }
                .buttonStyle(KeyStyle(plastic: .orange, height: 28))
            }
        } content: {
            VStack(spacing: 10) {
                if !store.lights.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 6)], spacing: 8) {
                        ForEach(store.lights) { light in
                            LightKey(light: light) { store.toggle(light) }
                        }
                    }
                }

                let otherScenes = store.scenes.filter { $0.id != mainScene?.id }

                if !otherScenes.isEmpty {
                    KeyGrid(items: otherScenes, id: \.id, action: store.recall) { Text(sceneLabel($0)) }
                }
            }
        }
    }

    private var statusText: String {
        guard store.hasHue else { return "No bridge, add one in the web app's settings" }
        guard let isReachable = store.isHueReachable else { return "Checking" }
        guard isReachable else { return "Offline" }

        let onCount = store.lights.filter(\.on).count

        return onCount == 0 ? "All off" : "\(onCount) on"
    }

    /// The everyday scene, shown beside "All off": the bridge's scene named "Main".
    private var mainScene: HueScene? {
        store.scenes.first { $0.name.localizedCaseInsensitiveCompare("Main") == .orderedSame }
    }

    /// A scene's name, with its room when another scene has the same name.
    private func sceneLabel(_ scene: HueScene) -> String {
        guard let room = scene.room, store.scenes.contains(where: { $0.id != scene.id && $0.name == scene.name }) else {
            return scene.name
        }

        return "\(scene.name) · \(room)"
    }
}

/// One light: a ring in its colour, filled as far as it is bright, its name and its state.
private struct LightKey: View {
    let light: HueLight
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                ring
                VStack(alignment: .leading, spacing: 1) {
                    Text(light.name).textCase(nil)
                    Text(state).font(.words(11)).monospacedDigit().foregroundStyle(Machine.muted)
                }
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(KeyStyle(isOn: light.on, height: 40))
        .opacity(light.reachable ? 1 : 0.4)
        .tip(light.on ? "Turn \(light.name) off" : "Turn \(light.name) on")
    }

    private var ring: some View {
        ZStack {
            Circle().fill(Machine.face).stroke(Machine.rest, lineWidth: 3)
            if light.on {
                Circle()
                    .trim(from: 0, to: Double(light.brightness) / 100)
                    .stroke(Color(hex: light.color), lineWidth: 3)
                    .rotationEffect(.degrees(135))
            }
        }
        .frame(width: 23, height: 23)
        .padding(2)
    }

    private var state: String {
        guard light.reachable else { return "Unreachable" }

        return light.on ? "\(light.brightness)%" : "Off"
    }
}
