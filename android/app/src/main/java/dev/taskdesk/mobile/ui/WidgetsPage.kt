package dev.taskdesk.mobile.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.widget.Cmd
import dev.taskdesk.mobile.widget.DreamshiftWidget
import dev.taskdesk.mobile.widget.PhoneWidget
import dev.taskdesk.mobile.widget.PhoneWidgets
import dev.taskdesk.mobile.widget.Scene
import dev.taskdesk.mobile.widget.WidgetPainter
import dev.taskdesk.mobile.widget.WidgetSync
import dev.taskdesk.mobile.widget.pictures
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Settings › Widgets and the design on an agent's card (docs/phone-widgets.md): the web's PhoneWidget.tsx with the same
// words and calls, drawn by the home screen's own painter, plus Add to home screen. ios/Dreamshift has the same page.

private fun sizeName(size: String) = when (size) {
    "small" -> tr("Small"); "medium" -> tr("Medium"); "large" -> tr("Large"); "circle" -> tr("Lock screen"); else -> tr("Lock screen, wide")
}

/** One scene in the shape its size has on a phone. */
@Composable
internal fun WidgetScene(scene: Scene, size: String, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val dark = isAppDark()
    val lock = size == "circle" || size == "bar"
    val p = LocalPalette.current
    val loaded = remember(scene) { mutableStateMapOf<String, Bitmap>() }
    LaunchedEffect(scene) { scene.pictures.distinct().forEach { id -> WidgetSync.picture(ctx, id)?.let { loaded[id] = it } } }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    if (scene.cmds.any { it is Cmd.Timer }) LaunchedEffect(scene) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
    val shown = remember(scene, dark) { if (lock) oneColour(scene, if (dark) -1 else 0xFF09090B.toInt(), if (dark) 0xFF27272A.toInt() else 0xFFE4E4E7.toInt()) else scene }
    Canvas(
        modifier.widthIn(max = scene.w.dp).fillMaxWidth().aspectRatio(scene.w / scene.h)
            .clip(if (size == "circle") CircleShape else RoundedCornerShape(if (size == "bar") 12.dp else 24.dp)) // design-lint: allow the phone's own widget corners
            .semantics { contentDescription = scene.label; role = Role.Image },
    ) {
        drawIntoCanvas { WidgetPainter.draw(it.nativeCanvas, shown, this.size.width, this.size.height, dark, now) { id -> loaded[id] } }
    }
}

/** The iPhone's lock screen has one colour: a design there shows by its shapes alone. */
private fun oneColour(s: Scene, ink: Int, bg: Int): Scene {
    val c = listOf(ink, ink)
    return Scene(s.w, s.h, dev.taskdesk.mobile.widget.Paint2(listOf(bg, bg), null, 90f), s.cmds.map { m ->
        when (m) {
            is Cmd.Path -> Cmd.Path(m.d, m.fill?.let { dev.taskdesk.mobile.widget.Paint2(c, null, 90f) }, m.stroke?.let { c }, m.width, m.dash, m.round)
            is Cmd.Text -> Cmd.Text(m.x, m.y, m.w, m.h, m.s, m.size, m.weight, m.font, c, m.align, m.lines, m.rotate)
            is Cmd.Timer -> Cmd.Timer(m.x, m.y, m.w, m.h, m.to, m.size, m.weight, m.font, c, m.align)
            is Cmd.Image -> m
        }
    }, s.links, s.to, s.label)
}

/** One widget in the sizes it has, with a switch between them. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sizes(scenes: Map<String, Scene>) {
    val sizes = PhoneWidgets.SIZES.filter { it in scenes }
    var picked by rememberSaveable { mutableStateOf("") }
    val size = picked.takeIf { it in scenes } ?: sizes.firstOrNull() ?: return
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.fillMaxWidth().heightIn(min = 160.dp), contentAlignment = Alignment.Center) { WidgetScene(scenes.getValue(size), size) }
        if (sizes.size > 1) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().semantics { contentDescription = tr("Widget size") }) {
            sizes.forEachIndexed { n, s ->
                SegmentedButton(selected = s == size, onClick = { picked = s }, shape = SegmentedButtonDefaults.itemShape(n, sizes.size), icon = {}) { Text(sizeName(s), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium) }
            }
        }
    }
}

@Composable
private fun SceneSkeleton() = Box(Modifier.fillMaxWidth().padding(vertical = 12.dp), contentAlignment = Alignment.Center) { Skeleton(Modifier, width = 160.dp, height = 160.dp, radius = 24.dp) }

/** The design on an agent's card (web WidgetProposal): what would show on the phone, drawn with the person's own data. */
@Composable
internal fun WidgetProposal(id: String, version: Int, load: suspend (android.content.Context, String, Int) -> Map<String, Scene> = WidgetSync::preview) {
    val ctx = LocalContext.current
    var scenes by remember(id, version) { mutableStateOf<Map<String, Scene>?>(null) }
    var error by remember(id, version) { mutableStateOf<String?>(null) }
    LaunchedEffect(id, version) { runCatching { load(ctx, id, version) }.onSuccess { scenes = it }.onFailure { error = it.message ?: tr("Did not work") } }
    val e = error
    val s = scenes
    if (e != null) Text(tr(e), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkMuted)
    else if (s == null) SceneSkeleton()
    else Sizes(s)
}

/** Settings › Widgets: the approved ones, what they look like now, and the person's own switches. */
@Composable
internal fun WidgetsPage(call: SettingsCall, offline: Boolean, openTask: (String) -> Unit, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<PhoneWidget>?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var removing by remember { mutableStateOf<PhoneWidget?>(null) }
    // The answer always holds the whole list: the page and the home screen both take it.
    suspend fun take(text: String) {
        list = PhoneWidgets.parse(json.parseToJsonElement(text))
        note = null
        val server = SavedServers.current(ctx)
        val p = Pairing.load(ctx)
        if (server != null && p != null && !p.isDemo) WidgetSync.keep(ctx, server, p, text)
    }
    fun failed(e: Throwable) { note = Note(false, e.message?.let { tr(it) } ?: tr("Did not work")) }
    fun change(w: PhoneWidget, what: Map<String, Any?>) { scope.launch { runCatching { take(call("/api/phone-widgets/${w.id}", "POST", what)) }.onFailure(::failed) } }
    LaunchedEffect(Unit) { while (true) { runCatching { take(call("/api/phone-widgets", "GET", null)) }.onFailure(::failed); delay(60_000) } }
    SettingsPage(tr(SettingsTree.section("widgets").key), onBack) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState())) {
            SetFoot(tr("For the home screen of your phone. Ask an agent in any chat to design one; it shows after you approve it."))
            NoteRow(note)
            val widgets = list
            if (widgets.isNullOrEmpty()) Head(tr(SettingsTree.Widgets.YOURS))
            if (widgets == null) { if (note == null) SceneSkeleton() }
            else if (widgets.isEmpty()) {
                Plain(tr("No widgets yet"))
                SetFoot(tr("Ask an agent in any chat to design one for your home screen."))
            }
            widgets.orEmpty().forEach { w -> androidx.compose.runtime.key(w.id) {
                Head(w.name)
                if (w.living) SetFoot(tr("Changes over the day"))
                Column(Modifier.padding(horizontal = 16.dp)) { Sizes(w.at(System.currentTimeMillis())?.scenes.orEmpty()) }
                if (PhoneWidgets.HOME.any { k -> w.entries.any { k in it.scenes } }) SettingsRow(tr("Add to home screen"), chevron = false) {
                    val server = SavedServers.current(ctx)
                    if (server == null || !DreamshiftWidget.pin(ctx, server, w.id)) note = Note(false, tr("Hold an empty place on the home screen, tap Widgets, then Dreamshift."))
                }
                if (w.lockSizes) SwitchRow(tr("Show on the iPhone’s lock screen"), tr("Anyone who picks up the phone can read it there"), w.locked, !offline) { on -> change(w, mapOf("locked" to on)) }
                SettingsRow(tr("Open its chat")) { openTask(w.task) }
                if (w.canGoBack) SettingsRow(tr("Use the design before"), chevron = false, enabled = !offline) { change(w, mapOf("back" to true)) }
                SettingsRow(tr("Remove"), danger = true, chevron = false, enabled = !offline) { removing = w }
            } }
            Box(Modifier.size(16.dp))
        }
    }
    removing?.let { w ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove “{name}”?", "name" to w.name)) },
            text = { Text(tr("It goes from every phone that shows it.")) },
            confirmButton = { TextButton(onClick = { removing = null; change(w, mapOf("remove" to true)) }) { Text(tr("Remove"), color = LocalPalette.current.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel")) } },
        )
    }
}
