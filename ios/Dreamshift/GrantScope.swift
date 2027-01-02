import Foundation

/// What a yes to a connector request allows (web/grantscope.ts): the approval is per chat, account and mode for its
/// minutes, so it covers every later call of that kind, not only the call that asked. Writing covers reading, and the
/// access ends at the latest after its minutes (sooner when the provider's token runs out or the chat may no longer use
/// the account). Shown on the request, with the asking call's fields below it as an example. The same cases as the web
/// and Android, also for how the account is named: web/grantscope.cases.json (GrantScopeTests); change the three together.
enum GrantScope {
    /// How every request names the account: its connector, else its email; nil: the account is gone.
    static func account(connector: String?, email: String?) -> String? {
        if let c = connector, !c.isEmpty { return c }
        if let e = email, !e.isEmpty { return e }
        return nil
    }

    static func account(_ a: VaultAccount?) -> String? { a.flatMap { account(connector: $0.connector, email: $0.email) } }

    /// The key and values for tr(): reading and writing, or reading only, with the account (nil: removed) for up to `minutes`.
    static func of(mode: String?, account: String?, minutes: Int) -> (key: String, vars: [String: Any]) {
        let write = mode == "write"
        guard let account else {
            return (write ? "Allows all reads and writes of this chat to a removed connector for up to {n} min" : "Allows all reads of this chat from a removed connector for up to {n} min", ["n": minutes])
        }
        return (write ? "Allows all reads and writes of this chat to {account} for up to {n} min" : "Allows all reads of this chat from {account} for up to {n} min",
                ["account": account, "n": minutes])
    }

    /// The line in the app's language.
    static func text(mode: String?, account: String?, minutes: Int) -> String {
        let s = of(mode: mode, account: account, minutes: minutes)
        return tr(s.key, s.vars)
    }
}
