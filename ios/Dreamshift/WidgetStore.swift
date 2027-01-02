import Foundation
import UIKit

// What the home screen shows without the app: iOS runs the widget on its own, and it cannot reach the server (the
// Dreamshift network's node runs in the app). So the app leaves the scenes and their pictures in the App Group it
// shares with the extension (as ShareInbox.swift), always of one server and one person, and takes them away when it
// leaves that server. This file is in both targets.

/// One approved widget (server/phonewidgets.ts `Shown`).
struct PhoneWidget: Decodable, Equatable, Identifiable {
    struct Entry: Decodable, Equatable {
        /// Milliseconds since 1970: shows from then on.
        let from: Double
        let scenes: [String: WidgetScene]

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Key.self)
            from = try c.decode(Double.self, forKey: .from)
            scenes = try c.decode([String: WidgetLossy<WidgetScene>].self, forKey: .scenes).compactMapValues(\.value)
        }
        private enum Key: String, CodingKey { case from, scenes }
    }

    let id: String
    let name: String
    let mode: String
    let task: String
    let locked: Bool
    let canGoBack: Bool
    let lockSizes: Bool
    /// When the server read the data, milliseconds since 1970.
    let asOf: Double
    let entries: [Entry]

    /// What a person would see differently; the time it was read alone is no change.
    func sameLook(as o: PhoneWidget) -> Bool {
        id == o.id && name == o.name && locked == o.locked && lockSizes == o.lockSizes && entries == o.entries
    }
}

struct PhoneWidgetList: Decodable, Equatable {
    let widgets: [PhoneWidget]
    init(widgets: [PhoneWidget]) { self.widgets = widgets }
    private enum Key: String, CodingKey { case widgets }
    init(from decoder: Decoder) throws {
        widgets = try decoder.container(keyedBy: Key.self).decode([WidgetLossy<PhoneWidget>].self, forKey: .widgets).compactMap(\.value)
    }
}

enum WidgetStore {
    /// Tests: a folder of their own instead of the App Group.
    static var testRoot: URL?

    /// The App Group's folder for widgets; nil when this build has no App Group (a build without entitlements).
    static var root: URL? {
        if let testRoot { return testRoot }
        guard let group = Bundle.main.object(forInfoDictionaryKey: "TDShareGroup") as? String, !group.isEmpty, !group.contains("$("),
              let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
        return base.appendingPathComponent("Widgets", isDirectory: true)
    }
    private static var listFile: URL? { root?.appendingPathComponent("list.json") }
    private static func pictureFile(_ id: String) -> URL? {
        guard id.range(of: #"^[0-9a-f]{32}\.(png|jpg)$"#, options: .regularExpression) != nil else { return nil }
        return root?.appendingPathComponent(id)
    }

    /// nil: nothing saved here (not connected, or the app was not opened since the update).
    static func load() -> PhoneWidgetList? {
        guard let listFile, let data = try? Data(contentsOf: listFile) else { return nil }
        return try? JSONDecoder().decode(PhoneWidgetList.self, from: data)
    }

    /// Keeps the server's answer as it came. Readable while the phone is locked (after its first unlock), since the
    /// lock screen and StandBy draw then too; never in a backup.
    static func save(_ raw: Data) throws {
        guard var root, let listFile else { return }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? root.setResourceValues(v)
        try raw.write(to: listFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func has(picture id: String) -> Bool { pictureFile(id).map { FileManager.default.fileExists(atPath: $0.path) } ?? true }
    static func picture(_ id: String) -> UIImage? { pictureFile(id).flatMap { UIImage(contentsOfFile: $0.path) } }
    static func save(picture id: String, _ data: Data) throws {
        guard let root, let f = pictureFile(id) else { return }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try data.write(to: f, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    /// Pictures no widget shows any more go.
    static func keepPictures(_ ids: Set<String>) {
        guard let root else { return }
        for f in (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] where f.lastPathComponent != "list.json" && !ids.contains(f.lastPathComponent) {
            try? FileManager.default.removeItem(at: f)
        }
    }

    /// The app left the server (signed out, removed, switched): nothing of it stays on the home screen.
    static func clear() {
        guard let root else { return }
        try? FileManager.default.removeItem(at: root)
    }
}

/// What a widget shows and when (WidgetKit's timeline), without WidgetKit so it can be tested.
enum WidgetPlan {
    /// The widget's sizes of the system, and the designs that can stand in when one was not drawn: a small design has
    /// the large one's shape, and the iPad's extra large one is a medium one, bigger.
    static let designs: [String: [String]] = [
        "small": ["small"],
        "medium": ["medium", "small"],
        "large": ["large", "small", "medium"],
        "extraLarge": ["medium", "large", "small"],
        "circle": ["circle"],
        "bar": ["bar"],
    ]
    static func scene(_ scenes: [String: WidgetScene], for size: String) -> WidgetScene? {
        (designs[size] ?? []).lazy.compactMap { scenes[$0] }.first
    }

    struct Step: Equatable {
        let at: Date
        let scene: WidgetScene?
        /// Nothing new for a day: the widget says from when it is.
        let old: Bool
    }
    static let oldAfter: TimeInterval = 24 * 3600

    /// The scene of now, then those a living widget planned, each at its time; all known on the phone, so they also
    /// change offline.
    static func steps(_ w: PhoneWidget, size: String, now: Date) -> [Step] {
        let entries = w.entries.sorted { $0.from < $1.from }
        let ms = now.timeIntervalSince1970 * 1000
        let first = entries.lastIndex { $0.from <= ms } ?? 0
        let old = Date(timeIntervalSince1970: w.asOf / 1000).addingTimeInterval(oldAfter)
        var out: [Step] = []
        for (i, e) in entries.enumerated().dropFirst(first) {
            let at = i == first ? now : Date(timeIntervalSince1970: e.from / 1000)
            out.append(Step(at: at, scene: scene(e.scenes, for: size), old: at >= old))
        }
        if let i = out.lastIndex(where: { $0.at < old }) { out.insert(Step(at: old, scene: out[i].scene, old: true), at: i + 1) }
        return out
    }

    /// Where a tap goes: `taskdesk://widget?to=…` for the places a design may name (web/phonewidget.ts LINKS).
    static func url(_ to: String?) -> URL? {
        guard let to, allowed(to) else { return nil }
        var c = URLComponents()
        c.scheme = "taskdesk"
        c.host = "widget"
        c.queryItems = [URLQueryItem(name: "to", value: to)]
        return c.url
    }
    static func target(_ url: URL) -> String? {
        guard url.scheme?.lowercased() == "taskdesk", url.host == "widget",
              let to = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "to" })?.value, allowed(to) else { return nil }
        return to
    }
    private static func allowed(_ to: String) -> Bool {
        to.range(of: #"^(?:chat:[A-Za-z0-9_-]{1,64}|todos|bots|chats|scheduled)$"#, options: .regularExpression) != nil
    }
}
