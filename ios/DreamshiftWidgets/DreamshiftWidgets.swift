import AppIntents
import SwiftUI
import WidgetKit

// Dreamshift on the home screen: the widgets the person's agents designed and the person approved
// (docs/phone-widgets.md). One WidgetKit widget; "Edit Widget" picks which design it shows. It only draws what the app
// left in the App Group (WidgetStore.swift), never asks a server, and changes when the app reloads it.

/// One of the person's widgets, in the list of "Edit Widget".
struct WidgetChoice: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Widget" // i18n-ignore: Localizable.strings
    static let defaultQuery = WidgetChoices()
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct WidgetChoices: EntityQuery {
    private var all: [WidgetChoice] { (WidgetStore.load()?.widgets ?? []).map { WidgetChoice(id: $0.id, name: $0.name) } }
    func entities(for identifiers: [String]) async throws -> [WidgetChoice] { all.filter { identifiers.contains($0.id) } }
    func suggestedEntities() async throws -> [WidgetChoice] { all }
    /// A widget just added shows something at once.
    func defaultResult() async -> WidgetChoice? { all.first }
}

struct PickWidget: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a widget" // i18n-ignore: Localizable.strings
    @Parameter(title: "Widget") var widget: WidgetChoice? // i18n-ignore: Localizable.strings
}

struct WidgetMoment: TimelineEntry {
    let date: Date
    var scene: WidgetScene?
    /// In words, when there is nothing to draw.
    var message: String?
    /// Nothing new since then, for more than a day.
    var oldSince: Date?
}

struct WidgetFeed: AppIntentTimelineProvider {
    private func name(of f: WidgetFamily) -> String {
        switch f {
        case .systemSmall: return "small"
        case .systemMedium: return "medium"
        case .systemLarge: return "large"
        case .systemExtraLarge: return "extraLarge"
        case .accessoryCircular: return "circle"
        default: return "bar"
        }
    }

    func placeholder(in context: Context) -> WidgetMoment { WidgetMoment(date: Date()) }

    func snapshot(for configuration: PickWidget, in context: Context) async -> WidgetMoment {
        moments(configuration, context).first ?? WidgetMoment(date: Date())
    }

    func timeline(for configuration: PickWidget, in context: Context) async -> Timeline<WidgetMoment> {
        // The app reloads it when something changed (Store.refreshWidgets): asking by itself would only read the same file.
        Timeline(entries: moments(configuration, context), policy: .never)
    }

    private func moments(_ c: PickWidget, _ context: Context) -> [WidgetMoment] {
        let now = Date()
        func say(_ text: String) -> [WidgetMoment] { [WidgetMoment(date: now, message: text)] }
        guard let list = WidgetStore.load() else { return say(tr("Open Dreamshift and connect to your server.")) }
        guard !list.widgets.isEmpty else { return say(tr("Ask an agent in any chat to design one for your home screen.")) }
        // In the gallery nothing is picked yet: the first one shows what it looks like.
        let picked = c.widget.flatMap { p in list.widgets.first { $0.id == p.id } } ?? (context.isPreview ? list.widgets.first : nil)
        guard let w = picked else { return say(tr("Hold this widget and choose Edit Widget to pick one.")) }
        let size = name(of: context.family)
        let none = ["circle", "bar"].contains(size) && w.lockSizes && !w.locked
            ? tr("Off on the lock screen. Turn it on in Dreamshift: Settings › Widgets.")
            : tr("“{name}” has no design for this size yet. Ask its agent for one.", ["name": w.name])
        return WidgetPlan.steps(w, size: size, now: now).map { s in
            WidgetMoment(date: s.at, scene: s.scene, message: s.scene == nil ? none : nil, oldSince: s.old ? Date(timeIntervalSince1970: w.asOf / 1000) : nil)
        }
    }
}

struct WidgetFace: View {
    let moment: WidgetMoment
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode

    private var lock: Bool { family == .accessoryCircular || family == .accessoryRectangular }

    var body: some View {
        if lock { face } else { face.privacySensitive() }
    }

    @ViewBuilder private var face: some View {
        if let s = moment.scene {
            WidgetSceneView(scene: s, oneColor: lock || mode != .fullColor, now: moment.date, picture: WidgetStore.picture)
                .overlay { links(s) }
                .overlay(alignment: .bottomTrailing) { if !lock, let d = moment.oldSince { old(d) } }
                .containerBackground(for: .widget) { if lock { AccessoryWidgetBackground() } else { WidgetBackdrop(scene: s) } }
                // A small widget and the lock screen have one tap target: the whole design's, else its first row's.
                .widgetURL(WidgetPlan.url(s.to ?? s.links.first?.to))
        } else {
            message.containerBackground(for: .widget) { if lock { AccessoryWidgetBackground() } else { Color(uiColor: .systemBackground) } }
        }
    }

    @ViewBuilder private var message: some View {
        if let m = moment.message {
            if family == .accessoryCircular {
                Image(systemName: "questionmark").accessibilityLabel(m)
            } else {
                Text(m).font(lock ? .caption2 : .footnote).foregroundStyle(lock ? .primary : .secondary)
                    .multilineTextAlignment(.leading).minimumScaleFactor(0.7)
                    .padding(lock ? 0 : 16)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        } else {
            // Before the first draw: the shape only.
            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.primary.opacity(0.08)).padding(lock ? 0 : 16)
        }
    }

    /// The rows that open something of their own (medium and larger only, iOS's rule).
    @ViewBuilder private func links(_ s: WidgetScene) -> some View {
        if !lock, family != .systemSmall {
            GeometryReader { g in
                let k = min(g.size.width / s.w, g.size.height / s.h)
                let dx = (g.size.width - s.w * k) / 2, dy = (g.size.height - s.h * k) / 2
                ForEach(Array(s.links.enumerated()), id: \.offset) { _, l in
                    if let url = WidgetPlan.url(l.to) {
                        Link(destination: url) { Color.clear.contentShape(Rectangle()) }
                            .accessibilityLabel(s.words(in: l))
                            .frame(width: l.w * k, height: l.h * k)
                            .offset(x: dx + l.x * k, y: dy + l.y * k)
                    }
                }
            }
        }
    }

    private func old(_ d: Date) -> some View {
        Text(tr("As of {when}", ["when": d.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(L10n.shared.locale))]))
            .font(.system(size: 9, weight: .medium)).foregroundStyle(.secondary)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(Color(uiColor: .systemBackground).opacity(0.85), in: Capsule())
            .padding(8)
    }
}

@main
struct DreamshiftWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "dev.taskdesk.widget", intent: PickWidget.self, provider: WidgetFeed()) { m in
            WidgetFace(moment: m)
        }
        .configurationDisplayName("Dreamshift")
        .description(tr("The widgets your agents designed for you."))
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular])
        .contentMarginsDisabled()
    }
}
