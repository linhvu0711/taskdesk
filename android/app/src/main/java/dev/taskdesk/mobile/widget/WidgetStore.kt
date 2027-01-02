package dev.taskdesk.mobile.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.json
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * What the home screen draws while the app is closed: each server's last `GET /api/phone-widgets` and its pictures in
 * noBackupFilesDir/widgets/<hash of the server>, and which widget each place on the home screen shows, with its server.
 * A server taken off the phone, or connected again (maybe as someone else), loses its folder at once (SavedServers).
 */
object WidgetStore {
    private const val LIST = "list.json"
    private fun root(ctx: Context) = File(ctx.noBackupFilesDir, "widgets")
    private fun dir(ctx: Context, server: String) = File(root(ctx), SavedServers.hash(server))

    /** null: nothing loaded yet (not the same as no widgets). */
    fun list(ctx: Context, server: String): List<PhoneWidget>? = File(dir(ctx, server), LIST).takeIf { it.isFile }
        ?.let { f -> runCatching { PhoneWidgets.parse(json.parseToJsonElement(f.readText())) }.getOrNull() }

    /** Keeps an answer, but only while the phone is still connected with the same key it was asked with. */
    @Synchronized fun save(ctx: Context, server: String, token: String, text: String): Boolean {
        if (SavedServers.pairing(ctx, server)?.token != token) return false
        val d = dir(ctx, server).apply { mkdirs() }
        write(File(d, LIST), text.toByteArray())
        val used = list(ctx, server).orEmpty().flatMap { it.pictures }.toSet()
        d.listFiles()?.filter { PhoneWidgets.isPicture(it.name) && it.name !in used }?.forEach { it.delete() }
        return true
    }
    @Synchronized fun savePicture(ctx: Context, server: String, token: String, id: String, bytes: ByteArray) {
        if (!PhoneWidgets.isPicture(id) || SavedServers.pairing(ctx, server)?.token != token) return
        write(File(dir(ctx, server).apply { mkdirs() }, id), bytes)
    }
    private fun write(f: File, bytes: ByteArray) {
        val tmp = File(f.parentFile, f.name + ".tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(f)) { f.writeBytes(bytes); tmp.delete() }
    }
    fun hasPicture(ctx: Context, server: String, id: String) = PhoneWidgets.isPicture(id) && File(dir(ctx, server), id).isFile
    fun picture(ctx: Context, server: String, id: String): Bitmap? = if (hasPicture(ctx, server, id)) BitmapFactory.decodeFile(File(dir(ctx, server), id).path) else null

    @Synchronized fun drop(ctx: Context, server: String) { dir(ctx, server).deleteRecursively() }

    // ---- which widget a place on the home screen shows ----

    class Pick(val server: String, val widget: String)
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("phone-widgets", Context.MODE_PRIVATE)
    fun pick(ctx: Context, place: Int): Pick? = prefs(ctx).getString("w$place", null)?.split('\n')?.takeIf { it.size == 2 }?.let { Pick(it[0], it[1]) }
    fun setPick(ctx: Context, place: Int, p: Pick) { prefs(ctx).edit().putString("w$place", p.server + "\n" + p.widget).commit() }
    fun forget(ctx: Context, places: IntArray) { prefs(ctx).edit().apply { places.forEach { remove("w$it") } }.apply() }
    /** After a restore on the launcher's side the places have new numbers. */
    fun move(ctx: Context, from: IntArray, to: IntArray) {
        val picks = from.map { pick(ctx, it) }
        forget(ctx, from)
        to.forEachIndexed { i, id -> picks.getOrNull(i)?.let { setPick(ctx, id, it) } }
    }
}

/** Loads the widgets and their pictures from the server. */
object WidgetSync {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** Pictures of designs that wait for an answer: shown on a card, never kept on the phone. */
    private val waiting = LruCache<String, Bitmap>(12)

    /** The current server's widgets, when the home screen shows any (the app opened). */
    fun soon(ctx: Context) {
        val app = ctx.applicationContext
        if (!DreamshiftWidget.placed(app)) return
        scope.launch { SavedServers.current(app)?.let { runCatching { refresh(app, it) } } }
    }

    /** One server's widgets; throws when it does not answer (what is on the phone stays). */
    suspend fun refresh(ctx: Context, server: String): List<PhoneWidget> = withContext(Dispatchers.IO) {
        if (server == SavedServers.DEMO) return@withContext emptyList()
        val p = SavedServers.pairing(ctx, server) ?: return@withContext emptyList()
        val text = Api(p).call("/api/phone-widgets")
        keep(ctx, server, p, text)
        PhoneWidgets.parse(json.parseToJsonElement(text))
    }

    /** An answer with the whole list (a load, or a change in Settings): kept, its pictures loaded, the home screen drawn. */
    suspend fun keep(ctx: Context, server: String, p: Pairing, text: String) = withContext(Dispatchers.IO) {
        val widgets = PhoneWidgets.parse(json.parseToJsonElement(text))
        if (!WidgetStore.save(ctx, server, p.token, text)) return@withContext
        for (id in widgets.flatMap { it.pictures }.toSet()) if (!WidgetStore.hasPicture(ctx, server, id)) {
            try { WidgetStore.savePicture(ctx, server, p.token, id, Api(p).widgetPicture(id)) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
        DreamshiftWidget.redraw(ctx)
    }

    /** A picture for a preview in the app: from the phone, else from the current server. */
    suspend fun picture(ctx: Context, id: String): Bitmap? = withContext(Dispatchers.IO) {
        val server = SavedServers.current(ctx) ?: return@withContext null
        WidgetStore.picture(ctx, server, id) ?: waiting[server + id] ?: runCatching {
            val b = SavedServers.pairing(ctx, server)?.let { Api(it).widgetPicture(id) } ?: return@runCatching null
            BitmapFactory.decodeByteArray(b, 0, b.size)?.also { waiting.put(server + id, it) }
        }.getOrNull()
    }

    /** The design on a card, before the answer. */
    suspend fun preview(ctx: Context, id: String, version: Int): Map<String, Scene> {
        val p = Pairing.load(ctx) ?: return emptyMap()
        val text = Api(p).call("/api/phone-widgets/${java.net.URLEncoder.encode(id, "UTF-8")}/preview?version=$version")
        return PhoneWidgets.scenes((json.parseToJsonElement(text) as? kotlinx.serialization.json.JsonObject)?.get("scenes"))
    }
}
