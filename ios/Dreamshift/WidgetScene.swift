import SwiftUI
import UIKit
import WidgetKit

// The home screen widgets agents design (docs/phone-widgets.md): the scenes of GET /api/phone-widgets and the view that
// draws them. The server turns every design into four simple commands (web/phonewidget.ts), so nothing an agent wrote
// runs here and a new block needs no app update. In the app (Settings › Widgets, an agent's card) and in the widget
// extension alike.

/// An element this app does not know (a newer server's command) is nil instead of failing the whole list.
struct WidgetLossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

/// A colour in light and in dark ("#rrggbb" or "#rrggbbaa").
struct WidgetInk: Decodable, Equatable {
    let light: UInt32
    let dark: UInt32

    init(from decoder: Decoder) throws {
        let pair = try decoder.singleValueContainer().decode([String].self)
        guard pair.count == 2, let l = WidgetInk.rgba(pair[0]), let d = WidgetInk.rgba(pair[1]) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "not a colour pair"))
        }
        light = l; dark = d
    }

    /// 0xRRGGBBAA.
    static func rgba(_ s: String) -> UInt32? {
        guard s.hasPrefix("#"), s.count == 7 || s.count == 9, let v = UInt32(s.dropFirst(), radix: 16) else { return nil }
        return s.count == 7 ? v << 8 | 0xFF : v
    }

    func color(dark isDark: Bool) -> Color {
        let v = isDark ? dark : light
        return Color(.sRGB, red: Double(v >> 24 & 0xFF) / 255, green: Double(v >> 16 & 0xFF) / 255, blue: Double(v >> 8 & 0xFF) / 255, opacity: Double(v & 0xFF) / 255) // design-lint: allow an agent's own drawing, the colours come from its design
    }

    /// Relative luminance of the dark variant (WCAG), for the one-colour looks.
    var luminance: Double {
        func part(_ shift: UInt32) -> Double {
            let c = Double(dark >> shift & 0xFF) / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * part(24) + 0.7152 * part(16) + 0.0722 * part(8)
    }
}

/// A colour, or a gradient to `b` over the shape's own box; the angle is CSS's: 90 left to right, 180 top to bottom.
struct WidgetPaint: Decodable, Equatable {
    let a: WidgetInk
    let b: WidgetInk?
    let angle: Double?
}

enum WidgetFont: String, Decodable { case sans, serif, rounded, mono }
enum WidgetAlign: String, Decodable { case left, center, right }

struct WidgetPathCmd: Decodable, Equatable {
    let d: String
    let fill: WidgetPaint?
    let stroke: WidgetInk?
    let sw: Double?
    let dash: [Double]?
    let round: Bool?
    let accent: Bool?
}
struct WidgetTextCmd: Decodable, Equatable {
    let x, y, w, h: Double
    let s: String
    let size, weight: Double
    let font: WidgetFont
    let color: WidgetInk
    let align: WidgetAlign
    let lines: Int
    let rotate: Double?
    let accent: Bool?
}
struct WidgetTimerCmd: Decodable, Equatable {
    let x, y, w, h: Double
    /// Milliseconds since 1970.
    let to: Double
    let size, weight: Double
    let font: WidgetFont
    let color: WidgetInk
    let align: WidgetAlign
    let accent: Bool?
}
struct WidgetImageCmd: Decodable, Equatable {
    let x, y, w, h, r: Double
    let id: String
    let alt: String
}

enum WidgetCmd: Decodable, Equatable {
    case path(WidgetPathCmd), text(WidgetTextCmd), timer(WidgetTimerCmd), image(WidgetImageCmd)

    private enum Key: String, CodingKey { case t }
    init(from decoder: Decoder) throws {
        switch try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .t) {
        case "path": self = .path(try WidgetPathCmd(from: decoder))
        case "text": self = .text(try WidgetTextCmd(from: decoder))
        case "timer": self = .timer(try WidgetTimerCmd(from: decoder))
        case "image": self = .image(try WidgetImageCmd(from: decoder))
        case let t: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "unknown command \(t)"))
        }
    }

    /// The box of what is read on top of a fill.
    var content: CGRect? {
        switch self {
        case let .text(c): return CGRect(x: c.x, y: c.y, width: c.w, height: c.h)
        case let .timer(c): return CGRect(x: c.x, y: c.y, width: c.w, height: c.h)
        default: return nil
        }
    }
}

struct WidgetLink: Decodable, Equatable {
    let x, y, w, h: Double
    let to: String
}

struct WidgetScene: Decodable, Equatable {
    let w, h: Double
    let bg: WidgetPaint
    let cmds: [WidgetCmd]
    let links: [WidgetLink]
    let to: String?
    let label: String

    private enum Key: String, CodingKey { case w, h, bg, cmds, links, to, label }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        w = try c.decode(Double.self, forKey: .w)
        h = try c.decode(Double.self, forKey: .h)
        guard w > 0, h > 0 else { throw DecodingError.dataCorruptedError(forKey: .w, in: c, debugDescription: "an empty canvas") }
        bg = try c.decode(WidgetPaint.self, forKey: .bg)
        cmds = try c.decode([WidgetLossy<WidgetCmd>].self, forKey: .cmds).compactMap(\.value)
        links = (try? c.decode([WidgetLossy<WidgetLink>].self, forKey: .links))?.compactMap(\.value) ?? []
        to = try? c.decode(String.self, forKey: .to)
        label = (try? c.decode(String.self, forKey: .label)) ?? ""
    }

    var pictures: [String] { cmds.compactMap { if case let .image(i) = $0 { return i.id }; return nil } }

    /// What stands inside a link's box, for VoiceOver.
    func words(in l: WidgetLink) -> String {
        let box = CGRect(x: l.x, y: l.y, width: l.w, height: l.h)
        let found = cmds.compactMap { c -> String? in
            guard case let .text(t) = c, box.intersects(CGRect(x: t.x, y: t.y, width: t.w, height: t.h)) else { return nil }
            return t.s
        }
        return found.isEmpty ? label : found.joined(separator: ", ")
    }
}

// MARK: - Paths

/// A path of the server: absolute "M x y", "L x y", "C x1 y1 x2 y2 x y" and "Z", separated by single spaces.
enum WidgetPath {
    static func parse(_ d: String) -> Path {
        var p = Path()
        let parts = d.split(separator: " ")
        var i = 0
        func point() -> CGPoint? {
            guard i + 1 < parts.count, let x = Double(parts[i]), let y = Double(parts[i + 1]) else { return nil }
            i += 2
            return CGPoint(x: x, y: y)
        }
        while i < parts.count {
            let command = parts[i]
            i += 1
            switch command {
            case "M":
                guard let a = point() else { return p }
                p.move(to: a)
            case "L":
                guard !p.isEmpty, let a = point() else { return p }
                p.addLine(to: a)
            case "C":
                guard !p.isEmpty, let a = point(), let b = point(), let c = point() else { return p }
                p.addCurve(to: c, control1: a, control2: b)
            case "Z":
                if !p.isEmpty { p.closeSubpath() }
            default: return p  // not a path of this server: what was read so far
            }
        }
        return p
    }
}

/// A parsed path drawn at the widget's scale.
private struct ScaledPath: Shape {
    let shape: Path
    let scale: CGFloat
    func path(in rect: CGRect) -> Path { shape.applying(CGAffineTransform(scaleX: scale, y: scale)) }
}

// MARK: - The view

extension WidgetPaint {
    /// The paint over `box`, in a view of `size` (both in the same unit).
    func style(dark: Bool, box: CGRect, in size: CGSize) -> AnyShapeStyle {
        guard let b, size.width > 0, size.height > 0 else { return AnyShapeStyle(a.color(dark: dark)) }
        let turn = (angle ?? 90) * .pi / 180
        let x = sin(turn) / 2, y = -cos(turn) / 2
        func at(_ px: Double, _ py: Double) -> UnitPoint {
            UnitPoint(x: (box.minX + box.width * px) / size.width, y: (box.minY + box.height * py) / size.height)
        }
        return AnyShapeStyle(LinearGradient(colors: [a.color(dark: dark), b.color(dark: dark)], startPoint: at(0.5 - x, 0.5 - y), endPoint: at(0.5 + x, 0.5 + y)))
    }
}

/// The background of a scene: in the widget it goes to the system (`containerBackground`), which leaves it out in the
/// tinted and clear looks.
struct WidgetBackdrop: View {
    let scene: WidgetScene
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        GeometryReader { g in
            Rectangle().fill(scene.bg.style(dark: scheme == .dark, box: CGRect(origin: .zero, size: g.size), in: g.size))
        }
    }
}

/// How strong a colour shows where the system allows only one (the lock screen, a tinted home screen): what was close
/// to the background stays quiet, and a shape with words on it steps back so they can be read.
enum WidgetOneColor {
    static func opacity(_ ink: WidgetInk, on bg: WidgetPaint) -> Double {
        let a = ink.luminance, b = bg.a.luminance
        let ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
        return min(1, max(0.25, (ratio - 1) / 4))
    }

    /// Whether words drawn later stand on this fill.
    static func carriesWords(_ i: Int, box: CGRect, cmds: [WidgetCmd]) -> Bool {
        cmds.dropFirst(i + 1).contains { $0.content?.intersects(box) == true }
    }
}

struct WidgetSceneView: View {
    let scene: WidgetScene
    /// One colour only: the lock screen, and the tinted and clear home screen looks.
    var oneColor = false
    var now = Date()
    let picture: (String) -> UIImage?
    @Environment(\.colorScheme) private var scheme

    private var dark: Bool { scheme == .dark }

    var body: some View {
        GeometryReader { g in
            let k = min(g.size.width / scene.w, g.size.height / scene.h)
            ZStack(alignment: .topLeading) {
                ForEach(Array(scene.cmds.enumerated()), id: \.offset) { i, c in
                    command(c, i, k)
                }
            }
            .frame(width: scene.w * k, height: scene.h * k, alignment: .topLeading)
            .frame(width: g.size.width, height: g.size.height)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(scene.label)
    }

    @ViewBuilder private func command(_ c: WidgetCmd, _ i: Int, _ k: CGFloat) -> some View {
        switch c {
        case let .path(p): shape(p, i, k)
        case let .text(t): words(t, k)
        case let .timer(t): countdown(t, k)
        case let .image(m): image(m, k)
        }
    }

    private func ink(_ i: WidgetInk) -> Color {
        oneColor ? Color.primary.opacity(WidgetOneColor.opacity(i, on: scene.bg)) : i.color(dark: dark)
    }

    private func shape(_ c: WidgetPathCmd, _ i: Int, _ k: CGFloat) -> some View {
        let path = WidgetPath.parse(c.d)
        let scaled = ScaledPath(shape: path, scale: k)
        let size = CGSize(width: scene.w, height: scene.h)
        let line = StrokeStyle(lineWidth: (c.sw ?? 1) * k, lineCap: c.round == true ? .round : .butt, lineJoin: c.round == true ? .round : .miter, dash: (c.dash ?? []).map { $0 * k })
        return ZStack {
            if let f = c.fill {
                if oneColor {
                    let quiet = WidgetOneColor.carriesWords(i, box: path.boundingRect, cmds: scene.cmds)
                    scaled.fill(Color.primary.opacity(quiet ? 0.18 : WidgetOneColor.opacity(f.a, on: scene.bg)))
                } else {
                    scaled.fill(f.style(dark: dark, box: path.boundingRect, in: size))
                }
            }
            if let s = c.stroke { scaled.stroke(ink(s), style: line) }
        }
        .frame(width: scene.w * k, height: scene.h * k)
        .widgetAccentable(c.accent == true)
    }

    private func font(_ f: WidgetFont, _ size: Double, _ weight: Double, _ k: CGFloat) -> Font {
        let design: Font.Design = f == .serif ? .serif : f == .rounded ? .rounded : f == .mono ? .monospaced : .default
        let w: Font.Weight = weight >= 850 ? .black : weight >= 750 ? .heavy : weight >= 650 ? .bold : weight >= 550 ? .semibold : weight >= 450 ? .medium : weight >= 350 ? .regular : weight >= 250 ? .light : .thin
        return .system(size: size * k, weight: w, design: design)
    }
    private func box(_ a: WidgetAlign) -> Alignment { a == .center ? .top : a == .right ? .topTrailing : .topLeading }
    private func lines(_ a: WidgetAlign) -> TextAlignment { a == .center ? .center : a == .right ? .trailing : .leading }

    private func words(_ c: WidgetTextCmd, _ k: CGFloat) -> some View {
        Text(verbatim: c.s)
            .font(font(c.font, c.size, c.weight, k))
            .foregroundStyle(ink(c.color))
            .lineLimit(max(1, c.lines))
            .minimumScaleFactor(0.85)
            .multilineTextAlignment(lines(c.align))
            .frame(width: c.w * k, height: c.h * k, alignment: box(c.align))
            .rotationEffect(.degrees(c.rotate ?? 0))
            .offset(x: c.x * k, y: c.y * k)
            .widgetAccentable(c.accent == true)
    }

    /// Counts down by itself to its time, then stays at zero.
    private func countdown(_ c: WidgetTimerCmd, _ k: CGFloat) -> some View {
        let end = Date(timeIntervalSince1970: c.to / 1000)
        return Text(timerInterval: min(now, end)...end, countsDown: true)
            .monospacedDigit()
            .font(font(c.font, c.size, c.weight, k))
            .foregroundStyle(ink(c.color))
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .multilineTextAlignment(lines(c.align))
            .frame(width: c.w * k, height: c.h * k, alignment: box(c.align))
            .offset(x: c.x * k, y: c.y * k)
            .widgetAccentable(c.accent == true)
    }

    @ViewBuilder private func image(_ c: WidgetImageCmd, _ k: CGFloat) -> some View {
        if let ui = picture(c.id) {
            fullColour(Image(uiImage: ui).resizable())
                .scaledToFill()
                .frame(width: c.w * k, height: c.h * k)
                .clipShape(RoundedRectangle(cornerRadius: c.r * k, style: .continuous))
                .offset(x: c.x * k, y: c.y * k)
        }
    }

    /// A picture keeps its colours on a tinted home screen; as one flat tint it would be a plain box.
    @ViewBuilder private func fullColour(_ image: Image) -> some View {
        if #available(iOS 18.0, *) { image.widgetAccentedRenderingMode(.fullColor) } else { image }
    }
}
