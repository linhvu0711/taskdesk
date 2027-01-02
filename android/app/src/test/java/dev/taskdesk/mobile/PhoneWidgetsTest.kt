package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.widget.Cmd
import dev.taskdesk.mobile.widget.DreamshiftWidget
import dev.taskdesk.mobile.widget.PhoneWidgets
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A real answer of the server (phone-widgets.json) and the rules around it (widget/PhoneWidgets.kt). */
class PhoneWidgetsTest {
    private val list = PhoneWidgets.parse(json.parseToJsonElement(javaClass.getResource("/phone-widgets.json")!!.readText()))
    private fun parse(s: String) = PhoneWidgets.parse(json.parseToJsonElement(s))

    @Test fun readsTheServersAnswer() {
        assertEquals(listOf("Today", "Winter running"), list.map { it.name })
        assertEquals(listOf(true, false), list.map { it.living })
        val small = list[0].entries[0].scenes.getValue("small")
        assertEquals("todos", small.to)
        assertTrue(small.cmds.any { it is Cmd.Text && it.s == "3 left" && it.font == "serif" })
        assertNotNull(small.bg.b)
        assertTrue(list.all { w -> w.entries.all { e -> e.scenes.values.all { it.label.isNotEmpty() } } })
    }

    @Test fun whatThisAppDoesNotKnowIsLeftOut() {
        val w = parse("""{"new":1,"widgets":[7,{"id":"x"},{"id":"a","name":"A","mode":"other","entries":[{"from":0,"scenes":{"huge":{"w":1,"h":1},"small":{"w":160,"h":160,"cmds":[{"t":"video"},{"t":"text","s":"hi","x":1},{"t":"image","id":"../token"},5]}}}]}]}""")
        assertEquals(listOf("a"), w.map { it.id })
        assertEquals(setOf("small"), w[0].entries[0].scenes.keys)
        assertEquals("without a drawing it stays listed", 1, parse("""{"widgets":[{"id":"b","entries":[{"from":0,"scenes":{}}]}]}""").size)
        assertEquals(1, w[0].entries[0].scenes.getValue("small").cmds.size)
        assertEquals(emptyList<Any>(), PhoneWidgets.parse(json.parseToJsonElement("[]")))
    }

    @Test fun colours() {
        assertEquals(0xFF112233.toInt(), PhoneWidgets.color("#112233"))
        assertEquals(0x80112233.toInt(), PhoneWidgets.color("#11223380"))
        assertNull(PhoneWidgets.color("red"))
        assertNull(PhoneWidgets.color("#12"))
    }

    @Test fun aLivingWidgetMovesOnByItself() {
        fun e(from: Long, s: String) = """{"from":$from,"scenes":{"small":{"w":160,"h":160,"cmds":[{"t":"text","s":"$s"}]}}}"""
        val w = parse("""{"widgets":[{"id":"a","entries":[${e(300, "c")},${e(0, "a")},${e(200, "b")}]}]}""")[0]
        fun at(now: Long) = (w.at(now)!!.scenes.getValue("small").cmds[0] as Cmd.Text).s
        assertEquals(listOf("a", "b", "c", "c"), listOf(100L, 200L, 300L, 999L).map(::at))
        assertEquals(listOf(200L, 300L, null), listOf(100L, 200L, 300L).map { w.nextAfter(it) })
    }

    @Test fun aCountdownsEndIsAChangeToo() {
        val w = parse("""{"widgets":[{"id":"a","entries":[{"from":0,"scenes":{"small":{"w":160,"h":160,"cmds":[{"t":"timer","to":500}]}}},{"from":900,"scenes":{"small":{"w":160,"h":160}}}]}]}""")[0]
        assertEquals(500L, DreamshiftWidget.nextChange(w, 100))
        assertEquals(900L, DreamshiftWidget.nextChange(w, 500))
        assertNull(DreamshiftWidget.nextChange(w, 900))
    }

    @Test fun thePlacePicksTheSize() {
        val all = list[1].entries[0].scenes
        assertEquals("small", PhoneWidgets.sizeFor(all, 160f, 170f))
        assertEquals("medium", PhoneWidgets.sizeFor(all, 340f, 170f))
        assertEquals("large", PhoneWidgets.sizeFor(all, 340f, 360f))
        assertEquals("large", PhoneWidgets.sizeFor(all, 300f, 300f))
        assertEquals("small", PhoneWidgets.sizeFor(all.filterKeys { it == "small" }, 340f, 160f))
        assertNull(PhoneWidgets.sizeFor(emptyMap(), 340f, 160f))
    }

    @Test fun countdownsAndTargets() {
        assertEquals(listOf("4:05", "1:02:09", "0:00"), listOf(245_000L, 3_729_000L, -5L).map { PhoneWidgets.countdown(it, 0) })
        assertEquals("t1", (PhoneWidgets.target("chat:t1") as PhoneWidgets.Target.Chat).id)
        assertEquals("list-chats", (PhoneWidgets.target("chats") as PhoneWidgets.Target.Page).id)
        assertNull(PhoneWidgets.target("https://example.com"))
        assertFalse(PhoneWidgets.isPicture("../list.json"))
    }
}
