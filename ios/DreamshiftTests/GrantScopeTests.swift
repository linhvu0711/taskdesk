import XCTest
@testable import Dreamshift

/// What a yes to a connector request allows (GrantScope.swift): every case of web/grantscope.cases.json in every
/// language, the same cases as web/grantscope.test.ts and the Android app's GrantScopeTest.
final class GrantScopeTests: XCTestCase {
    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: GrantScopeTests.self).url(forResource: "grantscope.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(root["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 6)
        let langs = try ["en", "de", "es", "fr"].map { try XCTUnwrap(Lang(rawValue: $0), $0) }
        let dicts = Dictionary(uniqueKeysWithValues: langs.map { ($0, L10n.load($0, bundle: Bundle(for: Store.self))) })
        for c in cases {
            let name = c["name"] as? String ?? ""
            let s = GrantScope.of(mode: c["mode"] as? String ?? "", account: c["account"] as? String, minutes: c["minutes"] as? Int ?? 0)
            XCTAssertEqual(s.key, c["key"] as? String, name)
            for lang in langs {
                XCTAssertEqual(translate(lang, s.key, s.vars, dict: dicts[lang] ?? [:]), c[lang.rawValue] as? String, "\(name) (\(lang.rawValue))")
            }
        }
        // How every request names the account (GrantScope.account), the same rule as web/grantscope.ts grantAccount.
        let accounts = try XCTUnwrap(root["accounts"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(accounts.count, 5)
        for a in accounts {
            let got = a["gone"] as? Bool == true ? GrantScope.account(nil) : GrantScope.account(connector: a["connector"] as? String, email: a["email"] as? String)
            XCTAssertEqual(got, a["is"] as? String, a["name"] as? String ?? "")
        }
    }
}
