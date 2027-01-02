package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What a yes to a connector request allows (GrantScope.kt): every case of web/grantscope.cases.json in every
 *  language, the same cases as web/grantscope.test.ts and ios/DreamshiftTests/GrantScopeTests.swift. */
class GrantScopeTest {
    private fun dict(lang: String): Map<String, String> {
        if (lang == "en") return emptyMap()
        val dir = listOf(File("src/main/assets/i18n"), File("app/src/main/assets/i18n")).first { it.isDirectory }
        return dir.listFiles { f -> f.name.startsWith("$lang-") && f.name.endsWith(".json") }!!.flatMap { I18n.parse(it.readText()).entries }.associate { it.key to it.value }
    }

    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("grantscope.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 6)
        val langs = listOf("en", "de", "es", "fr")
        val dicts = langs.associateWith(::dict)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val (key, vars) = GrantScope.of(o["mode"]!!.jsonPrimitive.content, o["account"]!!.jsonPrimitive.contentOrNull, o["minutes"]!!.jsonPrimitive.int)
            assertEquals(name, o["key"]!!.jsonPrimitive.content, key)
            for (lang in langs) assertEquals("$name ($lang)", o[lang]!!.jsonPrimitive.content, translate(Lang(lang), key, dicts.getValue(lang), *vars))
        }
        // How every request names the account (GrantScope.account), the same rule as web/grantscope.ts grantAccount.
        val accounts = Json.parseToJsonElement(text).jsonObject["accounts"]!!.jsonArray
        assertTrue(accounts.size >= 5)
        for (a in accounts) {
            val o = a.jsonObject
            val got = if (o["gone"]?.jsonPrimitive?.boolean == true) GrantScope.account(null) else GrantScope.account(o["connector"]?.jsonPrimitive?.contentOrNull, o["email"]?.jsonPrimitive?.contentOrNull)
            assertEquals(o["name"]!!.jsonPrimitive.content, o["is"]!!.jsonPrimitive.contentOrNull, got)
        }
    }
}
