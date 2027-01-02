package dev.taskdesk.mobile.widget

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Phone widgets (docs/phone-widgets.md): the scenes the server made of an agent's design (web/phonewidget.ts), read from
 * `GET /api/phone-widgets`. Only four commands; one this app does not know is left out, so a newer server never
 * breaks a widget. Pure.
 */
class Paint2(val a: List<Int>, val b: List<Int>?, val angle: Float)

sealed interface Cmd {
    /** `d`: absolute M, L, C and Z only, separated by spaces. */
    class Path(val d: String, val fill: Paint2?, val stroke: List<Int>?, val width: Float, val dash: List<Float>, val round: Boolean) : Cmd
    class Text(
        val x: Float, val y: Float, val w: Float, val h: Float, val s: String, val size: Float, val weight: Int, val font: String,
        val color: List<Int>, val align: String, val lines: Int, val rotate: Float,
    ) : Cmd
    /** Counts down to `to` (ms) by itself. */
    class Timer(
        val x: Float, val y: Float, val w: Float, val h: Float, val to: Long, val size: Float, val weight: Int, val font: String,
        val color: List<Int>, val align: String,
    ) : Cmd
    class Image(val x: Float, val y: Float, val w: Float, val h: Float, val r: Float, val id: String, val alt: String) : Cmd
}

class TapArea(val x: Float, val y: Float, val w: Float, val h: Float, val to: String)
class Scene(val w: Float, val h: Float, val bg: Paint2, val cmds: List<Cmd>, val links: List<TapArea>, val to: String?, val label: String)
class WidgetEntry(val from: Long, val scenes: Map<String, Scene>)
class PhoneWidget(
    val id: String, val name: String, val living: Boolean, val task: String, val locked: Boolean, val canGoBack: Boolean,
    val lockSizes: Boolean, val asOf: Long, val entries: List<WidgetEntry>,
) {
    /** What shows at `now`: the last entry that began. */
    fun at(now: Long): WidgetEntry? = entries.lastOrNull { it.from <= now } ?: entries.firstOrNull()
    /** When the next scene begins by itself (a living widget's plan, also without the server). */
    fun nextAfter(now: Long): Long? = entries.firstOrNull { it.from > now }?.from
    val pictures: Set<String> get() = entries.flatMap { e -> e.scenes.values.flatMap { it.pictures } }.toSet()
}
val Scene.pictures: List<String> get() = cmds.filterIsInstance<Cmd.Image>().map { it.id }

object PhoneWidgets {
    /** The sizes of a home screen; the other two are the iPhone's lock screen. */
    val HOME = listOf("small", "medium", "large")
    val SIZES = HOME + listOf("circle", "bar")
    private val PICTURE = Regex("[0-9a-f]{32}\\.(?:png|jpg)")
    /** A picture's file name, the only ones that reach the disk or the server. */
    fun isPicture(id: String) = PICTURE.matches(id)

    fun parse(root: JsonElement): List<PhoneWidget> = (root as? JsonObject)?.list("widgets").orEmpty().mapNotNull { e ->
        val o = e as? JsonObject ?: return@mapNotNull null
        val entries = o.list("entries").mapNotNull { x -> (x as? JsonObject)?.let { WidgetEntry(it.long("from") ?: 0, scenes(it["scenes"])) } }
            // A widget whose data no longer fits comes without a drawing; it stays listed, so the person can remove it.
            .let { all -> all.filter { it.scenes.isNotEmpty() }.ifEmpty { all.take(1) } }.sortedBy { it.from }
        if (entries.isEmpty()) return@mapNotNull null
        PhoneWidget(
            o.text("id") ?: return@mapNotNull null, o.text("name").orEmpty(), o.text("mode") == "living", o.text("task").orEmpty(),
            o.flag("locked"), o.flag("canGoBack"), o.flag("lockSizes"), o.long("asOf") ?: 0, entries,
        )
    }

    fun scenes(e: JsonElement?): Map<String, Scene> {
        val o = e as? JsonObject ?: return emptyMap()
        return SIZES.mapNotNull { k -> (o[k] as? JsonObject)?.let(::scene)?.let { k to it } }.toMap()
    }

    private fun scene(o: JsonObject): Scene? {
        val w = o.num("w") ?: return null
        val h = o.num("h") ?: return null
        if (w <= 0 || h <= 0) return null
        return Scene(
            w, h, paint(o["bg"]) ?: Paint2(listOf(WHITE, DARK), null, 90f), o.list("cmds").mapNotNull { (it as? JsonObject)?.let(::cmd) },
            o.list("links").mapNotNull { l -> (l as? JsonObject)?.let { TapArea(it.num("x") ?: 0f, it.num("y") ?: 0f, it.num("w") ?: 0f, it.num("h") ?: 0f, it.text("to") ?: return@mapNotNull null) } },
            o.text("to"), o.text("label").orEmpty(),
        )
    }

    private fun cmd(o: JsonObject): Cmd? {
        fun n(k: String, or: Float = 0f) = o.num(k) ?: or
        val color = ink(o["color"]) ?: listOf(DARK, WHITE)
        return when (o.text("t")) {
            "path" -> Cmd.Path(o.text("d") ?: return null, paint(o["fill"]), ink(o["stroke"]), n("sw", 1f), o.list("dash").mapNotNull { (it as? JsonPrimitive)?.doubleOrNull?.toFloat() }, o.flag("round"))
            "text" -> Cmd.Text(n("x"), n("y"), n("w"), n("h"), o.text("s") ?: return null, n("size", 14f), n("weight", 400f).toInt(), o.text("font") ?: "sans", color, o.text("align") ?: "left", n("lines", 1f).toInt().coerceAtLeast(1), n("rotate"))
            "timer" -> Cmd.Timer(n("x"), n("y"), n("w"), n("h"), o.long("to") ?: return null, n("size", 14f), n("weight", 400f).toInt(), o.text("font") ?: "sans", color, o.text("align") ?: "left")
            "image" -> Cmd.Image(n("x"), n("y"), n("w"), n("h"), n("r"), o.text("id")?.takeIf(::isPicture) ?: return null, o.text("alt").orEmpty())
            else -> null
        }
    }

    private const val WHITE = -1
    private const val DARK = 0xFF18181B.toInt()
    /** "#rrggbb" or "#rrggbbaa" as an ARGB colour. */
    fun color(s: String): Int? {
        if (!s.startsWith("#")) return null
        val v = s.drop(1).toLongOrNull(16) ?: return null
        return when (s.length) {
            7 -> (0xFF000000L or v).toInt()
            9 -> (((v and 0xFF) shl 24) or (v ushr 8)).toInt()
            else -> null
        }
    }
    private fun ink(e: JsonElement?): List<Int>? = (e as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content?.let(::color) }?.takeIf { it.size == 2 }
    private fun paint(e: JsonElement?): Paint2? = (e as? JsonObject)?.let { o -> ink(o["a"])?.let { Paint2(it, ink(o["b"]), o.num("angle") ?: 90f) } }

    private fun JsonObject.list(k: String): List<JsonElement> = (this[k] as? JsonArray).orEmpty()
    private fun JsonObject.text(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.num(k: String): Float? = (this[k] as? JsonPrimitive)?.doubleOrNull?.toFloat()?.takeIf { it.isFinite() }
    private fun JsonObject.long(k: String): Long? = (this[k] as? JsonPrimitive)?.let { it.longOrNull ?: it.doubleOrNull?.toLong() }
    private fun JsonObject.flag(k: String): Boolean = (this[k] as? JsonPrimitive)?.booleanOrNull == true

    /** The size whose drawing fits a widget of `w` x `h` dp best: it fills the space without growing far beyond its design. */
    fun sizeFor(scenes: Map<String, Scene>, w: Float, h: Float): String? = HOME.filter { it in scenes }.maxByOrNull { k ->
        val s = scenes.getValue(k)
        val scale = min(w / s.w, h / s.h)
        (s.w * scale * s.h * scale) / (w * h) / sqrt(maxOf(scale, 1f / scale))
    }

    /** What a countdown reads: "4:05", "1:02:09", never below zero. */
    fun countdown(to: Long, now: Long): String {
        val s = ((to - now) / 1000).coerceAtLeast(0)
        val two = { n: Long -> n.toString().padStart(2, '0') }
        val h = s / 3600
        val m = s / 60 % 60
        return if (h > 0) "$h:${two(m)}:${two(s % 60)}" else "$m:${two(s % 60)}"
    }

    /** What a tap opens: the chat's id, or the page's id for MainActivity.EXTRA_OPEN. */
    sealed interface Target { class Chat(val id: String) : Target; class Page(val id: String) : Target }
    fun target(to: String?): Target? = when {
        to == null -> null
        to.startsWith("chat:") -> Target.Chat(to.removePrefix("chat:"))
        to == "todos" -> Target.Page("todos")
        // Not the plain ids: "chats" is already the settings page of the messenger apps.
        to == "chats" || to == "bots" || to == "scheduled" -> Target.Page("list-$to")
        else -> null
    }

    /** The words inside a tap area, for TalkBack. */
    fun labelOf(s: Scene, l: TapArea): String = s.cmds.filterIsInstance<Cmd.Text>()
        .filter { val cx = it.x + it.w / 2; val cy = it.y + it.h / 2; cx >= l.x && cx <= l.x + l.w && cy >= l.y && cy <= l.y + l.h }
        .joinToString(", ") { it.s }
}
