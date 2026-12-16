import SwiftUI

/// A part of the case under a hairline: its title (a click folds it), whether its device answers, and its keys.
struct Section<Keys: View, Content: View>: View {
    let title: String
    let status: String
    let isOnline: Bool?
    @Binding var isFolded: Bool
    let onCheck: () -> Void
    @ViewBuilder let keys: Keys
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { isFolded = true }
                } label: {
                    Text(title).font(.words(20)).contentShape(Rectangle())
                }
                .tip("Hide")
                Button(action: onCheck) {
                    HStack(spacing: 6) {
                        Led(isOn: isOnline == true)
                        Text(status).font(.words(12)).textCase(nil).foregroundStyle(Machine.muted)
                    }
                    .contentShape(Rectangle())
                }
                .tip("Check again")
                Spacer()
                keys
            }
            .buttonStyle(.plain)

            // Clicks would not reach a device that does not answer
            content.opacity(isOnline == false ? 0.4 : 1)
        }
        .padding(.top, 10)
        .overlay(alignment: .top) { Rectangle().fill(Machine.line).frame(height: 1) }
    }
}

/// A folded part, as a low key beside the other folded ones, its light on while its device answers. A click unfolds it.
struct FoldedKey: View {
    let title: String
    let isOnline: Bool?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Led(isOn: isOnline == true)
                Text(title)
            }
        }
        .buttonStyle(KeyStyle(height: 28))
        .tip("Show")
    }
}

/// Keys in a grid, as many columns as fit.
struct KeyGrid<Item, ID: Hashable, Label: View>: View {
    let items: [Item]
    let id: KeyPath<Item, ID>
    var isOn: (Item) -> Bool = { _ in false }
    let action: (Item) -> Void
    @ViewBuilder let label: (Item) -> Label

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 90), spacing: 6)], spacing: 8) {
            ForEach(items, id: id) { item in
                Button {
                    action(item)
                } label: {
                    // A name keeps its capitals
                    label(item).textCase(nil).minimumScaleFactor(0.8).frame(maxWidth: .infinity)
                }
                .buttonStyle(KeyStyle(isOn: isOn(item), isWide: true))
            }
        }
    }
}
