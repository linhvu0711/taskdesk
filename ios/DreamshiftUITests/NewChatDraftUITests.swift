import XCTest

/// New chat with a waiting draft (`-demoWaitingDraft`, the in-app demo's five places): a page pushed in the + sheet
/// ("Runs on") is not New chat closing, so the draft goes back to Waiting only on Cancel, with the place picked there
/// (NewTaskView's onDisappear on the sheet; .claude/rules/scheduled-jobs.md). `-lastPlace mac`: the place the last chat
/// ran on, pinned, so a place left by an earlier run cannot make the last check pass.
final class NewChatDraftUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    func testRunsOnPickStaysWithTheDraftAfterCancel() {
        let app = XCUIApplication()
        let words = "Check the backups on the build box"
        app.launchArguments = ["-demoApp", "1", "-demoNew", "1", "-demoWaitingDraft", words, "-lastPlace", "mac", "-demoNewNoFocus", "1"]
        app.launch()

        // The box (a vertical text field) by its text.
        let box = app.descendants(matching: .any).matching(NSPredicate(format: "value == %@", words)).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 30), "New chat opened with the waiting draft")

        // "Runs on" pushes its list in the sheet; a pick there goes back to the options. Found by id: the rows' labels
        // are the whole PlaceRowLabel (name, memory, chats), and the element types differ between iOS versions.
        let runsOn = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'newchat-runs-on' OR label BEGINSWITH 'Runs on'")).firstMatch
        let build = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'place-build' OR label BEGINSWITH 'Build server'")).firstMatch
        let cancel = app.buttons["Cancel"]
        // The options are in the + sheet; a swipe up there only when the screen is short.
        let plus = app.buttons["newchat-plus"]
        XCTAssertTrue(plus.waitForExistence(timeout: 15), "the + in the box. Screen: \(app.debugDescription)")
        plus.tap()
        XCTAssertTrue(runsOn.waitForExistence(timeout: 15), "Runs on row. Screen: \(app.debugDescription)")
        reveal(runsOn, in: app)
        XCTAssertTrue(runsOn.isHittable, "Runs on row hittable. Screen: \(app.debugDescription)")
        runsOn.tap()
        let pushed = build.waitForExistence(timeout: 8)
        XCTAssertTrue(pushed, "the place list (New chat \(cancel.exists ? "still open" : "closed") after the tap). Screen: \(app.debugDescription)")
        build.tap()
        let done = app.buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10), "back on the options. Screen: \(app.debugDescription)")
        done.tap()
        XCTAssertTrue(cancel.waitForExistence(timeout: 10), "back on New chat. Screen: \(app.debugDescription)")
        XCTAssertTrue(box.exists, "the draft is still in the box")
        // One draft only: none went back to Waiting while the list was pushed.
        XCTAssertFalse(app.staticTexts["Send or clear this draft, then reopen New chat to recover the previous one."].exists)

        cancel.tap()
        // The list's own button in its bar: the first "New chat" button in the tree is the hidden key command (⌘N).
        let newChat = app.navigationBars.buttons["New chat"].firstMatch
        XCTAssertTrue(newChat.waitForExistence(timeout: 10), "the list's New chat. Screen: \(app.debugDescription)")
        for _ in 0 ..< 20 where cancel.exists || !newChat.isHittable { usleep(250_000) }
        newChat.tap()

        XCTAssertTrue(box.waitForExistence(timeout: 15), "the draft came back. Screen: \(app.debugDescription)")
        // The picked place shows as a chip over the box, and is the value of the Runs on row.
        let picked = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Build server' OR value CONTAINS 'Build server'")).firstMatch
        XCTAssertTrue(picked.waitForExistence(timeout: 10), "it kept the place picked under Runs on. Screen: \(app.debugDescription)")
    }

    private func reveal(_ e: XCUIElement, in app: XCUIApplication) {
        for _ in 0 ..< 8 where !(e.exists && e.isHittable) { app.windows.firstMatch.swipeUp() }
    }
}
