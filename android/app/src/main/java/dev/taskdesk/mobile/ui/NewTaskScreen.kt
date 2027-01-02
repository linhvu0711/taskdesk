package dev.taskdesk.mobile.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.FolderRefs
import dev.taskdesk.mobile.ModelOptions
import dev.taskdesk.mobile.ModelRows
import dev.taskdesk.mobile.NewTaskRules
import dev.taskdesk.mobile.Project
import dev.taskdesk.mobile.RepeatSchedule
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.api.Folder
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.tr
import java.time.ZoneId
import kotlinx.serialization.json.JsonPrimitive

/**
 * New chat: an empty chat with the reply box of every chat (ReplyBox). Its + opens one sheet with the files and every
 * option: the project (or New project…), Repeat on a schedule, the folder (searchable or typed path), where it runs,
 * the model (ModelSheet, with the model's options) and Incognito. What differs from the defaults shows as chips over the
 * box. The Chat / Bot switch is in the bar.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewTaskScreen(
    folders: List<Folder>,
    places: List<Place>,
    models: List<Model>,
    providers: List<ProviderUsage>,
    favorites: List<ModelRows.Pick>,
    onToggleFavorite: (ModelRows.Pick) -> Unit,
    sending: Boolean,
    error: String?,
    offline: Boolean,
    voiceOn: Boolean,
    shared: Store.Shared?,
    /** The place of the last chat started here (Store.lastPlace, web `last-place`): New chat opens on it. */
    lastPlace: String? = null,
    incognitoOn: Boolean = false,
    /** Developer (Settings › Optional features, PersonalPrefs.developer): off, no Folder, Runs on or Model here; the task
     *  starts with the Automatic folder, the default model and the place New chat opened on (NewTaskRules.place; web
     *  NewSession `developer`). */
    developer: Boolean = true,
    /** Back without Start, with the text and files the box holds then (a waiting draft it took waits again with them). */
    onBack: (NewTaskRules.Box) -> Unit,
    onDictate: (ByteArray, (String) -> Unit) -> Unit,
    onStart: (NewTask) -> Unit,
    /** A voice task that went out after a retry here: open it. */
    onOpenTask: (String) -> Unit = {},
    /** New task in a project (a project heading or page): the title names it and the task goes into it. */
    project: Project? = null,
    /** All projects of the person, for picking one or creating a new project. */
    projects: List<Project> = emptyList(),
    /** Create a new project inline and return its id. */
    onCreateProject: (suspend (name: String, cwd: String, instructions: String, icon: String?, color: String?) -> String?)? = null,
    /** More new tasks that did not start wait for the next New task (web NewSession's hint). */
    moreWaiting: Boolean = false,
    /** Folders and places still load: Runs on shows its place shimmering instead of nothing. */
    loading: Boolean = false,
    /** False until the model list answered: the model picker shows loading rows until then. */
    modelsLoaded: Boolean = true,
    hireApi: dev.taskdesk.mobile.api.Api? = null,
    bots: List<dev.taskdesk.mobile.api.BotStats> = emptyList(),
    /** Opened from Scheduled ("New scheduled chat"): start with Repeat enabled. */
    startRepeat: Boolean = false,
    /** Optional API client for `@` folder reference lookup. */
    api: dev.taskdesk.mobile.api.Api? = null,
    /** Dictations into this box that failed: the error above the box has Try again and × (Store.dictateInto). */
    failedDictations: dev.taskdesk.mobile.FailedDictations? = null,
) {
    val p = LocalPalette.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val outbox by dev.taskdesk.mobile.VoiceOutbox.items.collectAsState()
    val unsentTasks = outbox.filter { it.newTask != null && !it.sent && it.failed != null }
    var prompt by rememberSaveable { mutableStateOf(shared?.text.orEmpty()) }
    var files by rememberSaveable(stateSaver = FilesSaver) { mutableStateOf(shared?.uris.orEmpty()) }
    // "" = the default model, "auto" = Automatic, else "<provider>\u0000<model>".
    var model by rememberSaveable { mutableStateOf("") }
    // The picked model's options (reasoning, speed, …); a new model starts with its defaults.
    var traits by remember { mutableStateOf<Map<String, JsonPrimitive>>(emptyMap()) }
    var picking by rememberSaveable { mutableStateOf(false) }
    var pickingFolder by rememberSaveable { mutableStateOf(false) }
    var pickingRepeat by rememberSaveable { mutableStateOf(false) }
    var projectMenu by remember { mutableStateOf(false) }
    var creatingProject by rememberSaveable { mutableStateOf(false) }
    var pickedProjectId by rememberSaveable(project?.id) { mutableStateOf(project?.id) }
    var repeatSchedule by rememberSaveable(startRepeat, stateSaver = RepeatSchedule.Saver) { mutableStateOf(if (startRepeat) dev.taskdesk.mobile.RepeatSchedule.WEEKDAY_DEFAULT else dev.taskdesk.mobile.RepeatSchedule.OFF) }
    var folderRef by remember { mutableStateOf(false) }
    var folderRefFromAt by remember { mutableStateOf(false) }

    val activeProject = pickedProjectId?.let { id -> projects.firstOrNull { it.id == id } ?: project?.takeIf { it.id == id } }
    // New task's recording lives in Recordings, not here: leaving this screen never ends it (the RecordingPill shows it).
    ShowsRecordingBox(dev.taskdesk.mobile.RecordOwner.NEW_TASK)
    val rec = Recordings.of(dev.taskdesk.mobile.RecordOwner.NEW_TASK)
    // Voice messages sent on a chat that repeats, on their way into the box as words: it says why the chat did not start, and Start waits.
    var refused by remember { mutableIntStateOf(0) }
    val waits = refused > 0 && repeatSchedule.needsWords
    fun toBox(wav: ByteArray, done: () -> Unit = {}) {
        Recordings.end()
        onDictate(wav) { t -> done(); if (t.isNotBlank()) prompt = if (prompt.isBlank()) t else prompt.trimEnd() + " " + t }
    }
    // "auto": Dreamshift picks the folder from the task, or makes a new one. The default for every new task.
    var cwd by rememberSaveable { mutableStateOf(shared?.folder ?: NewTask.AUTO) }
    var place by rememberSaveable { mutableStateOf(shared?.place) }
    // The person's own pick (Runs on, or the draft's): Back keeps only this, never the place worked out from the last
    // chat or the default (NewTaskRules.place; web NewSession saves its `place` state the same way).
    var picked by rememberSaveable { mutableStateOf(shared?.place) }
    // Developer off: what is sent, whatever was picked before the switch went off.
    val sendCwd = if (developer) cwd else NewTask.AUTO
    val sendModel = if (developer) model else ""
    val sendTraits = if (developer) traits else emptyMap()
    // Incognito: the agent runs in an empty box and knows nothing of the person. No folder, no place.
    var incognito by rememberSaveable { mutableStateOf(shared?.incognito == true) }
    val isIncognito = incognito && incognitoOn
    // The draft's place, else the last chat's, else the default (NewTaskRules.place, web/draftplace.cases.json).
    LaunchedEffect(places) { place = NewTaskRules.place(picked, lastPlace, places.map { it.id to it.default }) }
    // Back: what the box holds goes to the draft's rule (NewTaskRules.back, web/draftback.cases.json).
    val leave = { onBack(NewTaskRules.Box(prompt, files, cwd, picked, isIncognito, developer)) }
    androidx.activity.compose.BackHandler { leave() }
    var bot by rememberSaveable { mutableStateOf(false) }
    var botDraft by rememberSaveable { mutableStateOf<String?>(null) }
    var options by rememberSaveable { mutableStateOf(false) }
    // An added image only goes into the attachments, never as "[image #n]" into the text.
    val from = rememberAttachSources(files) { files = it }
    val canRef = api != null && !offline && !isIncognito
    val otherPlace = places.takeIf { developer && it.size > 1 }?.firstOrNull { it.id == place && !it.default }
    Scaffold(
        modifier = Modifier.fileDrop(true) { dropped -> files = files + dropped.filterNot { it in files } },
        containerColor = p.bg,
        topBar = {
            CenterAlignedTopAppBar(
                title = {
                    if (hireApi != null) SingleChoiceSegmentedButtonRow(Modifier.width(200.dp)) {
                        SegmentedButton(selected = !bot, onClick = { bot = false }, shape = SegmentedButtonDefaults.itemShape(0, 2), icon = {}) { Text(tr("Chat"), maxLines = 1) }
                        SegmentedButton(selected = bot, onClick = { bot = true }, shape = SegmentedButtonDefaults.itemShape(1, 2), icon = {}) { Text(tr("Bot"), maxLines = 1) }
                    }
                    else Text(if (activeProject != null && !isIncognito) tr("New chat in {project}", "project" to activeProject.name) else tr("New chat"), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                navigationIcon = { IconButton(onClick = leave) { Icon(Icons.Filled.Close, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        if (bot && hireApi != null) {
            HireBotPage(hireApi, bots, prompt, botDraft, { botDraft = it }, offline, Modifier.padding(pad).fillMaxSize().imePadding(), onOpenTask)
            return@Scaffold
        }
        Column(Modifier.padding(pad).consumeWindowInsets(pad).fillMaxSize().imePadding()) {
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 24.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    // Voice tasks that did not start (VoiceOutbox.kt): the recording is kept here with Send and Delete.
                    unsentTasks.forEach { o ->
                        val secs = o.seconds.toInt()
                        Row(Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                                Text(tr("New chat by voice · {time}", "time" to "${secs / 60}:${"%02d".format(secs % 60)}"), color = p.ink)
                                Text(tr("Not sent: {error}", "error" to o.failed), style = MaterialTheme.typography.labelSmall, color = p.danger, maxLines = 2)
                            }
                            TextButton(onClick = { dev.taskdesk.mobile.VoiceOutbox.retry(ctx, o.id) { err -> if (err == null) onOpenTask(o.taskId) } }, enabled = !offline) { Text(tr("Send")) }
                            TextButton(onClick = { dev.taskdesk.mobile.VoiceOutbox.discard(o.id) }) { Text(tr("Delete")) }
                        }
                    }
                    Text(
                        if (isIncognito) tr("What should the incognito agent do?") else tr("What should the agent do?"),
                        style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = p.ink, textAlign = TextAlign.Center,
                        modifier = Modifier.semantics { heading() },
                    )
                    if (isIncognito) Text(
                        tr("The agent runs in an empty box. It knows nothing of you, your files, memory or connectors, and nothing of the server."),
                        style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, textAlign = TextAlign.Center,
                    )
                }
            }
            val said: (String) -> Unit = { t -> if (t.isNotBlank()) prompt = if (prompt.isBlank()) t else prompt.trimEnd() + " " + t }
            val box = dev.taskdesk.mobile.RecordOwner.NEW_TASK
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                failedDictations?.error(box)?.let { e ->
                    DictationFailedRow(e, onRetry = { failedDictations.retry(box).forEach { onDictate(it, said) } }, onClose = { failedDictations.clear(box) })
                }
                if (waits) Notice(NoticeTone.danger) { Text(tr("A chat that repeats needs written words: wait for the dictated text, or turn Repeat off.")) }
                if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
                (error ?: shared?.why)?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
                if (moreWaiting) Text(if (prompt.isBlank()) tr("Reopen New chat to recover the saved draft.") else tr("Send or clear this draft, then reopen New chat to recover the previous one."), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
            }
            // What differs from the defaults: a tap opens the + sheet, where it is changed back.
            val changed = buildList {
                if (isIncognito) { add(tr("Incognito") to Glyphs.Shield); return@buildList }
                activeProject?.let { add(it.name to Glyphs.Folder) }
                if (repeatSchedule.kind != RepeatSchedule.Kind.OFF) add(repeatSchedule.words { k, v -> tr(k, *v) } to Glyphs.Repeat)
                if (!developer) return@buildList
                if (cwd != NewTask.AUTO) add(folderName(cwd) to Glyphs.Folder)
                otherPlace?.let { add(it.name to Glyphs.Server) }
                if (model.isNotEmpty()) add(modelWords(model, traits, models).first to Glyphs.SmartToy)
            }
            if (changed.isNotEmpty()) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                changed.forEach { (label, icon) -> ActionChip(label, { options = true }, icon = icon) }
            }
            val start: (ByteArray?) -> Unit = { wav ->
                val cron = if (isIncognito || wav != null) null else repeatSchedule.toCron()
                onStart(NewTask(prompt, sendCwd, place, sendModel, files, wav, isIncognito, sendTraits, if (isIncognito) null else activeProject?.id, cron, if (cron != null) ZoneId.systemDefault().id else null))
            }
            ReplyBox(
                placeholder = tr("Describe what to do"),
                text = prompt,
                onText = { next ->
                    val grew = next.length == prompt.length + 1
                    prompt = next
                    if (grew && FolderRefs.atTrigger(next) && canRef) {
                        folderRefFromAt = true
                        folderRef = true
                    }
                },
                files = files,
                onFiles = { files = it },
                canSend = sendCwd.isNotBlank() && !sending && !offline && !waits,
                voice = voiceOn,
                onSend = { start(null) },
                onVoice = { wav -> if (repeatSchedule.needsWords) { refused++; toBox(wav) { refused-- } } else start(wav) },
                onDictate = { wav -> toBox(wav) },
                box = box,
                onRemoveImage = { n -> prompt = dev.taskdesk.mobile.Attachments.dropRef(prompt, n) },
                leading = { IconButton(onClick = { options = true }) { Icon(Icons.Filled.Add, tr("Files and options")) } },
                sendLabel = if (sending) tr("Starting…") else tr("Start##verb"),
            )
        }
    }
    if (options) ModalBottomSheet(onDismissRequest = { options = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // The files: each closes the sheet, then opens its picker.
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val m = Modifier.weight(1f)
                SourceTile(tr("Camera"), Glyphs.Camera, !offline, m) { options = false; from.camera() }
                SourceTile(tr("Photos"), Glyphs.Photos, !offline, m) { options = false; from.photos() }
                SourceTile(tr("File"), Glyphs.Attach, !offline, m) { options = false; from.files() }
                if (canRef) SourceTile(tr("Folder"), Glyphs.Folder, true, m, tr("Reference a folder")) { options = false; folderRefFromAt = false; folderRef = true }
                if (Paste.clipboardHasFile(ctx)) SourceTile(tr("Paste"), Glyphs.Copy, !offline, m) { options = false; files = files + Paste.fromClipboard(ctx) }
            }
            if (!isIncognito) OptionGroup {
                Box {
                    OptionRow(tr("Project"), Glyphs.InboxTab, activeProject?.name ?: tr("No project")) { projectMenu = true }
                    DropdownMenu(expanded = projectMenu, onDismissRequest = { projectMenu = false }) {
                        DropdownMenuItem(
                            text = { Text(tr("No project")) },
                            leadingIcon = { if (activeProject == null) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                            onClick = { pickedProjectId = null; projectMenu = false },
                        )
                        projects.forEach { proj ->
                            DropdownMenuItem(
                                text = { Text(proj.name) },
                                leadingIcon = { if (activeProject?.id == proj.id) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                                onClick = { pickedProjectId = proj.id; projectMenu = false },
                            )
                        }
                        if (onCreateProject != null && !offline) {
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text(tr("New project…")) },
                                leadingIcon = { Icon(Icons.Filled.Add, null) },
                                onClick = { projectMenu = false; creatingProject = true },
                            )
                        }
                    }
                }
                HorizontalDivider(color = p.line)
                OptionRow(tr("Repeat"), Glyphs.Repeat, repeatSchedule.words { k, v -> tr(k, *v) }) { pickingRepeat = true }
            }
            if (!isIncognito && repeatSchedule.kind != RepeatSchedule.Kind.OFF) OptionNote(tr("First run starts now, then it repeats on this schedule."))
            if (developer && !isIncognito) {
                OptionGroup {
                    OptionRow(tr("Folder"), Glyphs.Folder, if (cwd == NewTask.AUTO) tr("Automatic") else folderName(cwd)) { pickingFolder = true }
                    if (places.isNotEmpty()) {
                        HorizontalDivider(color = p.line)
                        var placeMenu by remember { mutableStateOf(false) }
                        Box {
                            OptionRow(tr("Runs on"), Glyphs.Server, places.firstOrNull { it.id == place }?.name ?: place.orEmpty()) { placeMenu = true }
                            DropdownMenu(expanded = placeMenu, onDismissRequest = { placeMenu = false }) {
                                // Each place with its kind icon, as on Environments (red while it cannot be reached).
                                places.forEach { pl -> DropdownMenuItem(text = { Text(pl.name) }, leadingIcon = { PlaceIcon(pl) }, trailingIcon = if (pl.id == place) ({ Icon(Icons.Filled.Check, null) }) else null, onClick = { place = pl.id; picked = pl.id; placeMenu = false }) }
                            }
                        }
                    } else if (loading) Skeleton(height = 52.dp, radius = 0.dp)
                    HorizontalDivider(color = p.line)
                    val (name, detail) = modelWords(model, traits, models)
                    val provider = ProviderUsage.agentOf(NewTask("", "", null, model, emptyList(), null).provider ?: "", providers)
                    OptionRow(tr("Model"), Glyphs.SmartToy, if (detail.isEmpty()) name else "$name · $detail",
                        mark = if (provider != null && model != "auto") ({ ProviderLogo(ModelRows.logoKey(ModelRows.Provider(provider.id, provider.name, provider.kind, provider.ready, provider.agent)), 18) }) else null) { picking = true }
                }
                val projectCwd = activeProject?.cwd?.takeIf { it.isNotBlank() }
                if (cwd != NewTask.AUTO) OptionNote(FolderRefs.homePath(cwd))
                else if (projectCwd != null) OptionNote(tr("Starts in the project's folder: {path}", "path" to FolderRefs.homePath(projectCwd)))
            }
            if (incognitoOn) {
                OptionGroup {
                    val turn: (Boolean) -> Unit = { on ->
                        incognito = on
                        if (on) {
                            pickedProjectId = null
                            repeatSchedule = repeatSchedule.copy(kind = RepeatSchedule.Kind.OFF)
                        }
                    }
                    Row(Modifier.fillMaxWidth().toggleable(incognito, role = Role.Switch, onValueChange = turn).heightIn(min = 52.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Glyphs.Shield, null, Modifier.size(IconSize.row), tint = p.inkMuted)
                        Text(tr("Incognito"), Modifier.weight(1f), color = p.ink)
                        Switch(incognito, null, colors = tdSwitchColors())
                    }
                }
            }
        }
    }
    if (pickingRepeat) {
        RepeatPickerSheet(initial = repeatSchedule, edit = false, onSave = { repeatSchedule = it }, onDismiss = { pickingRepeat = false })
    }
    if (folderRef && api != null) {
        val base = if (cwd == NewTask.AUTO) project?.cwd.orEmpty() else cwd
        FolderRefPicker(api, base, onPick = { label ->
            prompt = dev.taskdesk.mobile.FolderRefs.insertFolder(prompt, label, folderRefFromAt)
            folderRefFromAt = false
        }, onDismiss = { folderRef = false; folderRefFromAt = false })
    }
    if (picking) {
        val n = NewTask("", "", null, model, emptyList(), null)
        ModelSheet(ModelRows.Pick(n.provider ?: "", n.modelId ?: ""), models, providers, favorites, onToggleFavorite, onDismiss = { picking = false },
            traits = traits, onTraits = { traits = it }, loaded = modelsLoaded) { prov, m ->
            picking = false
            val next = if (prov == "auto") "auto" else prov + "\u0000" + m.orEmpty()
            if (next != model) traits = emptyMap()
            model = next
        }
    }
    if (pickingFolder) {
        FolderSearchDialog(
            title = tr("Folder"),
            folders = folders,
            current = cwd,
            noneLabel = tr("Automatic"),
            noneValue = NewTask.AUTO,
            onPick = { folder -> cwd = folder ?: NewTask.AUTO; pickingFolder = false },
            onDismiss = { pickingFolder = false },
        )
    }
    if (creatingProject && onCreateProject != null) {
        ProjectEditDialog(
            project = null,
            folders = folders,
            onDismiss = { creatingProject = false },
            onSave = { name, projCwd, instructions, icon, color ->
                val id = onCreateProject(name, projCwd, instructions, icon, color)
                if (id != null) pickedProjectId = id
                creatingProject = false
            },
        )
    }
}

private fun folderName(cwd: String) = cwd.trimEnd('/').substringAfterLast('/').ifEmpty { cwd }

/** New chat's model in words: "Default", or its name and its options ("Opus 5.6", "Medium"). */
private fun modelWords(model: String, traits: Map<String, JsonPrimitive>, models: List<Model>): Pair<String, String> {
    val n = NewTask("", "", null, model, emptyList(), null)
    val pick = ModelRows.Pick(n.provider ?: "", n.modelId ?: "")
    val detail = ModelOptions.detail(optionsOf(models, pick), traits).split(" · ").filter { it.isNotEmpty() }.joinToString(" · ") { tr(it) }
    val name = when (model) { "" -> tr("Default"); "auto" -> tr("Automatic"); else -> models.firstOrNull { it.provider == pick.provider && it.id == pick.model }?.label?.ifBlank { null } ?: pick.model }
    return name to detail
}

/** The + sheet's rows that belong together, on one card. */
@Composable
private fun OptionGroup(content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(p.surface).border(1.dp, p.line, RoundedCornerShape(14.dp))) { content() }
}

@Composable
private fun OptionNote(text: String) = Text(text, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 14.dp))

/** One option: its name and its value; a tap opens its picker. */
@Composable
private fun OptionRow(label: String, icon: ImageVector, value: String, mark: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 52.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(icon, null, Modifier.size(IconSize.row), tint = p.inkMuted)
        Text(label, color = p.ink, maxLines = 1)
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End)) {
            mark?.invoke()
            Text(value, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(Icons.Filled.ArrowDropDown, null, Modifier.size(IconSize.row), tint = p.inkFaint)
    }
}

/** One source of a file on top of the + sheet. `says`: what a screen reader reads when the label is short. */
@Composable
private fun SourceTile(label: String, icon: ImageVector, enabled: Boolean, modifier: Modifier, says: String = label, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.clip(RoundedCornerShape(14.dp)).background(p.surface).border(1.dp, p.line, RoundedCornerShape(14.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = says }.padding(vertical = 12.dp, horizontal = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, null, Modifier.size(IconSize.row), tint = if (enabled) p.ink else p.inkFaint)
        Text(label, style = MaterialTheme.typography.bodySmall, color = if (enabled) p.ink else p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** What New task starts: `model` "" (the default), "auto", or provider + NUL + model; `traits` the model's options;
 *  `cwd` "auto" lets Dreamshift pick the folder. An incognito task has no folder, place or model of its own. */
data class NewTask(
    val prompt: String,
    val cwd: String,
    val place: String?,
    val model: String,
    val files: List<Uri>,
    val voice: ByteArray?,
    val incognito: Boolean = false,
    val traits: Map<String, JsonPrimitive> = emptyMap(),
    val projectId: String? = null,
    val repeatCron: String? = null,
    val tz: String? = null,
) {
    companion object { const val AUTO = "auto" }
    val provider: String? get() = when (model) { "" -> null; "auto" -> "auto"; else -> model.substringBefore('\u0000') }
    val modelId: String? get() = when (model) { "" -> null; "auto" -> "auto"; else -> model.substringAfter('\u0000') }
}
