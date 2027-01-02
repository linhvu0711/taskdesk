import SwiftUI
import UIKit
import WidgetKit

// The home screen widgets in the app (docs/phone-widgets.md; the web's PhoneWidget.tsx): Settings › Widgets, the preview
// on an agent's card, and the copy for the home screen (WidgetStore.swift), which cannot ask the server itself.

struct PhoneWidgetPreview: Decodable, Equatable {
    let scenes: [String: WidgetScene]
    private enum Key: String, CodingKey { case scenes }
    init(from decoder: Decoder) throws {
        scenes = try decoder.container(keyedBy: Key.self).decode([String: WidgetLossy<WidgetScene>].self, forKey: .scenes).compactMapValues(\.value)
    }
}

extension API {
    /// The answer as it came too: WidgetStore keeps it for the home screen.
    func phoneWidgets() async throws -> (raw: Data, list: PhoneWidgetList) {
        let raw = try await send("/api/phone-widgets")
        return (raw, try JSONDecoder().decode(PhoneWidgetList.self, from: raw))
    }
    func phoneWidgetPreview(_ id: String, version: Int) async throws -> PhoneWidgetPreview {
        try JSONDecoder().decode(PhoneWidgetPreview.self, from: try await send("/api/phone-widgets/\(id)/preview?version=\(version)"))
    }
    func phoneWidgetPicture(_ id: String) async throws -> Data { try await send("/api/phone-widgets/picture/\(id)") }
    /// `remove`, `back` or `locked`; answers with the widgets as they are then.
    func changePhoneWidget(_ id: String, _ change: [String: Any]) async throws -> PhoneWidgetList {
        try JSONDecoder().decode(PhoneWidgetList.self, from: try await send("/api/phone-widgets/\(id)", method: "POST", body: change))
    }
}

// MARK: - The copy for the home screen

extension Store {
    private static let widgetsReadKey = "widgetsReadAt"
    private static let widgetsDrawnKey = "widgetsDrawnAt"

    /// Brings the newest widgets and their pictures to the home screen. `force`: the app opened or the server said that
    /// they changed; else at most every 10 minutes. WidgetKit redraws only when something looks different, or after 6
    /// hours (the "As of" note of a widget that stopped changing).
    func refreshWidgets(force: Bool = false) async {
        guard let p = pairing, !p.isDemo, WidgetStore.root != nil else { return }
        let d = UserDefaults.standard, now = Date().timeIntervalSince1970
        guard force || now - d.double(forKey: Self.widgetsReadKey) > 600 else { return }
        let api = API(pairing: p)
        let raw: Data, list: PhoneWidgetList
        do { (raw, list) = try await api.phoneWidgets() } catch APIError.http(404, _) {
            // A server from before widgets: there are none.
            (raw, list) = (Data(#"{"widgets":[]}"#.utf8), PhoneWidgetList(widgets: []))
        } catch { return } // the last ones stay, with their time
        let ids = Set(list.widgets.flatMap(\.entries).flatMap { $0.scenes.values.flatMap(\.pictures) })
        var pictures: [String: Data] = [:]
        for id in ids where !WidgetStore.has(picture: id) {
            pictures[id] = try? await api.phoneWidgetPicture(id)
        }
        // The app left this server while it loaded: nothing of it goes to the home screen.
        guard pairing == p else { return }
        let before = WidgetStore.load()
        do {
            for (id, data) in pictures { try WidgetStore.save(picture: id, data) }
            try WidgetStore.save(raw)
        } catch { return }
        WidgetStore.keepPictures(ids)
        d.set(now, forKey: Self.widgetsReadKey)
        let same = before.map { b in b.widgets.count == list.widgets.count && zip(b.widgets, list.widgets).allSatisfy { $0.sameLook(as: $1) } } ?? false
        if !same || !pictures.isEmpty || now - d.double(forKey: Self.widgetsDrawnKey) > 6 * 3600 {
            d.set(now, forKey: Self.widgetsDrawnKey)
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    /// The app leaves a server or a person: their widgets leave the home screen at once.
    func leaveWidgets() {
        WidgetStore.clear()
        UserDefaults.standard.removeObject(forKey: Self.widgetsReadKey)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

// MARK: - The preview

/// The pictures of the scenes shown in the app, loaded once each.
@MainActor
private final class WidgetPictures: ObservableObject {
    @Published private(set) var images: [String: UIImage] = [:]
    func load(_ ids: [String], _ api: API?) async {
        guard let api else { return }
        for id in Set(ids) where images[id] == nil {
            if let data = try? await api.phoneWidgetPicture(id), let image = UIImage(data: data) { images[id] = image }
        }
    }
}

enum WidgetSize: String, CaseIterable {
    case small, medium, large, circle, bar

    var label: String {
        switch self {
        case .small: return tr("Small")
        case .medium: return tr("Medium")
        case .large: return tr("Large")
        case .circle: return tr("Lock screen")
        case .bar: return tr("Lock screen, wide")
        }
    }
    var lock: Bool { self == .circle || self == .bar }
    /// The widest it shows in the app, close to its size on the home screen.
    var width: CGFloat { self == .small ? 160 : self == .circle ? 76 : self == .bar ? 172 : 338 }
    var shape: AnyShape {
        switch self {
        case .circle: return AnyShape(Circle())
        case .bar: return AnyShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        default: return AnyShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
    }
}

/// One design in the sizes it has, with a switch between them.
private struct WidgetSizes: View {
    let scenes: [String: WidgetScene]
    let api: API?
    @StateObject private var pictures = WidgetPictures()
    @State private var picked: WidgetSize?

    private var sizes: [WidgetSize] { WidgetSize.allCases.filter { scenes[$0.rawValue] != nil } }
    private var size: WidgetSize? { picked.flatMap { sizes.contains($0) ? $0 : nil } ?? sizes.first }

    var body: some View {
        if let size, let scene = scenes[size.rawValue] {
            VStack(spacing: 12) {
                WidgetSceneView(scene: scene, oneColor: size.lock, picture: { pictures.images[$0] })
                    .background {
                        if size.lock { Color.primary.opacity(0.08) } else { WidgetBackdrop(scene: scene) }
                    }
                    .clipShape(size.shape)
                    .overlay { size.shape.stroke(Palette.line, lineWidth: 0.5) }
                    .aspectRatio(scene.w / scene.h, contentMode: .fit)
                    .frame(maxWidth: size.width)
                    .frame(maxWidth: .infinity)
                if sizes.count > 1 { sizePicker(size) }
            }
            .task(id: scenes) { await pictures.load(scenes.values.flatMap(\.pictures), api) }
        }
    }

    @ViewBuilder private func sizePicker(_ size: WidgetSize) -> some View {
        let picker = Picker(tr("Widget size"), selection: Binding(get: { size }, set: { picked = $0 })) {
            ForEach(sizes, id: \.self) { Text($0.label).tag($0) }
        }
        // Up to three short names fit beside each other; the lock screen's are long.
        if sizes.contains(where: \.lock) { picker.pickerStyle(.menu) } else { picker.pickerStyle(.segmented) }
    }
}

private struct WidgetSkeleton: View {
    var body: some View {
        Skeleton(width: 160, height: 160, radius: 22).frame(maxWidth: .infinity)
    }
}

/// The design on an agent's card: what would show on the home screen, drawn with the person's own data.
/// It reads `Store.live`: the card may sit in a list cell that has no environment of its own.
struct WidgetProposal: View {
    let id: String
    let version: Int
    @State private var scenes: [String: WidgetScene]?
    @State private var error: String?

    var body: some View {
        Group {
            if let error {
                Text(error).font(.subheadline).foregroundStyle(Palette.inkMuted)
            } else if let scenes {
                WidgetSizes(scenes: scenes, api: Store.live?.api)
            } else {
                WidgetSkeleton()
            }
        }
        .task(id: "\(id) \(version)") {
            guard let api = Store.live?.api else { return }
            do {
                scenes = try await api.phoneWidgetPreview(id, version: version).scenes
                error = nil
            } catch is CancellationError {} catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }
}

// MARK: - Settings › Widgets

struct PhoneWidgetsView: View {
    @EnvironmentObject var store: Store
    @State private var list: [PhoneWidget]?
    @State private var error: String?
    @State private var removing: PhoneWidget?

    var body: some View {
        Form {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            if let list {
                if list.isEmpty {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(tr("No widgets yet")).font(.headline)
                            Text(tr("Ask an agent in any chat to design one for your home screen.")).font(.subheadline).foregroundStyle(.secondary)
                        }
                    } header: { Text(tr(SettingsTree.Widgets.yours)) }
                }
                ForEach(list) { section($0) }
                if !list.isEmpty {
                    Section {
                        Text(tr("Hold the home screen, tap Edit, then Add Widget, and search for Dreamshift. To choose which one it shows, hold the widget and tap Edit Widget."))
                            .font(.subheadline).foregroundStyle(.secondary)
                    } header: { Text(tr("On the home screen")) }
                }
            } else if error == nil {
                Section { WidgetSkeleton() } header: { Text(tr(SettingsTree.Widgets.yours)) }
            }
        }
        .navigationTitle(tr(SettingsTree.entry("widgets").key))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .confirmationDialog(removing.map { tr("Remove “{name}”?", ["name": $0.name]) } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { w in
            Button(tr("Remove"), role: .destructive) { change(w, ["remove": true]) }
        } message: { _ in
            Text(tr("It goes from every phone that shows it."))
        }
    }

    private func section(_ w: PhoneWidget) -> some View {
        Section {
            WidgetSizes(scenes: w.entries.first?.scenes ?? [:], api: store.api).padding(.vertical, 6)
            if w.lockSizes {
                Toggle(isOn: Binding(get: { w.locked }, set: { change(w, ["locked": $0]) })) {
                    Text(tr("Show on the iPhone’s lock screen"))
                    Text(tr("Anyone who picks up the phone can read it there"))
                }
            }
            Button(tr("Open its chat")) { Push.shared.openTask = w.task }
            if w.canGoBack { Button(tr("Use the design before")) { change(w, ["back": true]) } }
            Button(tr("Remove"), role: .destructive) { removing = w }
        } header: {
            HStack {
                Text(w.name)
                Spacer()
                if w.mode == "living" { Text(tr("Changes over the day")).font(.caption) }
            }
            .textCase(nil)
        }
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            list = try await api.phoneWidgets().list.widgets
            error = nil
        } catch is CancellationError {} catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func change(_ w: PhoneWidget, _ what: [String: Any]) {
        guard let api = store.api else { return }
        Task {
            do {
                list = try await api.changePhoneWidget(w.id, what).widgets
                error = nil
                await store.refreshWidgets(force: true)
            } catch { self.error = error.localizedDescription }
        }
    }
}
