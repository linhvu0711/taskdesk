import SwiftUI
import XCTest
@testable import Dreamshift

/// Home screen widgets (WidgetScene.swift, WidgetStore.swift, docs/phone-widgets.md): the server's answer decodes, also a
/// newer server's; the timeline picks the right scene; and nothing stays on the home screen once the app left a server.
final class PhoneWidgetTests: XCTestCase {
    private var folder: URL!

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("widgets-\(UUID().uuidString)", isDirectory: true)
        WidgetStore.testRoot = folder
        Demo.reset()
    }
    override func tearDown() {
        WidgetStore.testRoot = nil
        try? FileManager.default.removeItem(at: folder)
    }

    private func sample() throws -> Data { try Demo.handle(path: "/api/phone-widgets", method: "GET", body: nil) }
    private func list(_ json: String) throws -> PhoneWidgetList { try JSONDecoder().decode(PhoneWidgetList.self, from: Data(json.utf8)) }
    private func scene(_ label: String, cmds: String = "[]") -> String {
        ##"{"w":160,"h":160,"bg":{"a":["#ffffff","#000000"]},"cmds":\##(cmds),"links":[],"label":"\##(label)"}"##
    }
    private func widget(_ entries: String, asOf: Double = 0) -> String {
        #"{"widgets":[{"id":"w1","name":"Day","mode":"living","task":"t1","locked":false,"canGoBack":false,"lockSizes":false,"asOf":\#(asOf),"entries":[\#(entries)]}]}"#
    }

    func testServerAnswerDecodes() throws {
        let widgets = try JSONDecoder().decode(PhoneWidgetList.self, from: sample()).widgets
        XCTAssertEqual(widgets.map(\.name), ["Today", "Winter running"])
        XCTAssertEqual(widgets.first?.mode, "living")
        let scenes = try XCTUnwrap(widgets.first?.entries.first?.scenes)
        XCTAssertEqual(Set(scenes.keys), ["small", "medium", "circle"])
        XCTAssertEqual(scenes["small"]?.to, "todos")
        XCTAssertFalse(try XCTUnwrap(scenes["medium"]).cmds.isEmpty)
    }

    func testUnknownCommandIsSkipped() throws {
        let cmds = ##"[{"t":"hologram","x":1},{"t":"path","d":"M 0 0 L 10 0 L 10 10 Z","fill":{"a":["#ff0000","#00ff0080"]}}]"##
        let s = try XCTUnwrap(list(widget(#"{"from":0,"scenes":{"small":\#(scene("a", cmds: cmds))}}"#)).widgets.first?.entries.first?.scenes["small"])
        XCTAssertEqual(s.cmds.count, 1)
        guard case let .path(p) = s.cmds[0] else { return XCTFail("not the path") }
        XCTAssertEqual(p.fill?.a.light, 0xFF00_00FF)
        XCTAssertEqual(p.fill?.a.dark, 0x00FF_0080)
    }

    func testPathParsing() {
        XCTAssertEqual(WidgetPath.parse("M 10 20 L 30 20 L 30 60 Z").boundingRect, CGRect(x: 10, y: 20, width: 20, height: 40))
        XCTAssertFalse(WidgetPath.parse("M 0 0 C 1 2 3 4 5 6").isEmpty)
        // What is not a path of the server ends it, without a crash.
        XCTAssertTrue(WidgetPath.parse("").isEmpty)
        XCTAssertTrue(WidgetPath.parse("L 1 1").isEmpty)
        XCTAssertEqual(WidgetPath.parse("M 0 0 L 4 4 Q 1").boundingRect, CGRect(x: 0, y: 0, width: 4, height: 4))
    }

    func testTimelineTakesTheSceneOfNow() throws {
        let hour = 3_600_000.0
        let entries = [(0.0, "night"), (8 * hour, "morning"), (12 * hour, "noon")].map { #"{"from":\#($0.0),"scenes":{"small":\#(scene($0.1))}}"# }.joined(separator: ",")
        let w = try XCTUnwrap(list(widget(entries, asOf: 9 * hour)).widgets.first)
        let now = Date(timeIntervalSince1970: 9 * 3600)
        let steps = WidgetPlan.steps(w, size: "small", now: now)
        XCTAssertEqual(steps.map { $0.scene?.label }, ["morning", "noon", "noon"])
        XCTAssertEqual(steps.map(\.old), [false, false, true])
        XCTAssertEqual(steps.map(\.at), [now, Date(timeIntervalSince1970: 12 * 3600), Date(timeIntervalSince1970: 33 * 3600)])
        // A size that was not drawn: the next best design, but never one of the home screen on the lock screen.
        XCTAssertEqual(WidgetPlan.steps(w, size: "large", now: now).first?.scene?.label, "morning")
        XCTAssertNil(WidgetPlan.steps(w, size: "circle", now: now).first?.scene)
    }

    func testLinks() throws {
        for to in ["chat:abc-123", "chats", "todos", "bots", "scheduled"] {
            XCTAssertEqual(WidgetPlan.target(try XCTUnwrap(WidgetPlan.url(to))), to)
        }
        XCTAssertNil(WidgetPlan.url("https://example.com"))
        XCTAssertNil(WidgetPlan.target(try XCTUnwrap(URL(string: "taskdesk://widget?to=settings"))))
        XCTAssertNil(WidgetPlan.target(try XCTUnwrap(URL(string: "taskdesk://share?to=todos"))))
    }

    func testStoreKeepsAndClears() throws {
        XCTAssertNil(WidgetStore.load())
        try WidgetStore.save(sample())
        XCTAssertEqual(WidgetStore.load()?.widgets.count, 2)
        let a = String(repeating: "a", count: 32) + ".png", b = String(repeating: "b", count: 32) + ".png"
        try WidgetStore.save(picture: a, Data([1]))
        try WidgetStore.save(picture: b, Data([1]))
        WidgetStore.keepPictures([a])
        XCTAssertTrue(WidgetStore.has(picture: a))
        XCTAssertFalse(WidgetStore.has(picture: b))
        // A name that is no picture's never becomes a path.
        try WidgetStore.save(picture: "../evil.png", Data([1]))
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.deletingLastPathComponent().appendingPathComponent("evil.png").path))
        WidgetStore.clear()
        XCTAssertNil(WidgetStore.load())
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    /// Signing out, removing the server and switching all go through `leaveWidgets`.
    @MainActor func testLeavingAServerClears() throws {
        try WidgetStore.save(sample())
        Store().leaveWidgets()
        XCTAssertNil(WidgetStore.load())
    }

    /// The agent's card names the widget and the design it shows (WidgetProposal).
    func testCardNamesItsDesign() throws {
        let p = try JSONDecoder().decode(ChatEvent.Proposal.self, from: Data(#"{"kind":"widget","widget":"w1","version":3}"#.utf8))
        XCTAssertEqual(p.widget, "w1")
        XCTAssertEqual(p.version, 3)
        let preview = try JSONDecoder().decode(PhoneWidgetPreview.self, from: Demo.handle(path: "/api/phone-widgets/demo-widget-1/preview?version=1", method: "GET", body: nil))
        XCTAssertNotNil(preview.scenes["small"])
    }

    func testDemoChanges() throws {
        func post(_ body: [String: Any]) throws -> PhoneWidgetList {
            try JSONDecoder().decode(PhoneWidgetList.self, from: Demo.handle(path: "/api/phone-widgets/demo-widget-1", method: "POST", body: JSONSerialization.data(withJSONObject: body)))
        }
        XCTAssertNil(try post(["locked": false]).widgets.first?.entries.first?.scenes["circle"])
        XCTAssertNotNil(try post(["locked": true]).widgets.first?.entries.first?.scenes["circle"])
        XCTAssertEqual(try post(["remove": true]).widgets.map(\.name), ["Winter running"])
    }
}
