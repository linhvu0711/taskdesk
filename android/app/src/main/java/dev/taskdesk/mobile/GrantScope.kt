package dev.taskdesk.mobile

import dev.taskdesk.mobile.vault.VaultAccount

/**
 * What a yes to a connector request allows (web/grantscope.ts): the approval is per chat, account and mode for its
 * minutes, so it covers every later call of that kind, not only the call that asked. Writing covers reading, and the
 * access ends at the latest after its minutes (sooner when the provider's token runs out or the chat may no longer use
 * the account). Shown on the request, with the asking call's fields below it as an example. The same cases as the web
 * and the iPhone, also for how the account is named: web/grantscope.cases.json (GrantScopeTest); change the three together.
 */
object GrantScope {
    /** How every request names the account: its connector, else its email; null: the account is gone. */
    fun account(connector: String?, email: String?): String? = connector?.takeIf { it.isNotEmpty() } ?: email?.takeIf { it.isNotEmpty() }

    fun account(a: VaultAccount?): String? = a?.let { account(it.connector, it.email) }

    /** The key and values for tr(): reading and writing, or reading only, with the account (null: removed) for up to `minutes`. */
    fun of(mode: String?, account: String?, minutes: Int): Pair<String, Array<Pair<String, Any?>>> {
        val write = mode == "write"
        if (account == null) return (if (write) "Allows all reads and writes of this chat to a removed connector for up to {n} min" else "Allows all reads of this chat from a removed connector for up to {n} min") to arrayOf("n" to minutes)
        return (if (write) "Allows all reads and writes of this chat to {account} for up to {n} min" else "Allows all reads of this chat from {account} for up to {n} min") to
            arrayOf("account" to account, "n" to minutes)
    }

    /** The line in the app's language. */
    fun text(mode: String?, account: String?, minutes: Int): String {
        val (key, vars) = of(mode, account, minutes)
        return tr(key, *vars)
    }
}
