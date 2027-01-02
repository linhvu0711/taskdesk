package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.BotTemplate
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch
import java.util.UUID

/** Hire a Bot as a dialog of its own (the Bots page). */
@Composable
internal fun HireBot(api: Api, bots: List<BotStats>, initial: String, close: () -> Unit, open: (String) -> Unit) {
    val form = rememberHireBot(api, bots, initial, null, {}, open)
    AlertDialog(
        onDismissRequest = { if (!form.busy) close() },
        title = { Text(tr("Hire a Bot")) },
        text = { HireBotFields(form, Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = { TextButton(enabled = form.ready, onClick = form.hire) { Text(tr("Hire a Bot")) } },
        dismissButton = { TextButton(enabled = !form.busy, onClick = close) { Text(tr("Cancel")) } },
    )
}

/** The Bot side of New chat's switch (NewTaskScreen), which keeps what was typed here (`draft`) while it is on Chat. */
@Composable
internal fun HireBotPage(api: Api, bots: List<BotStats>, initial: String, draft: String?, onDraft: (String?) -> Unit, offline: Boolean, modifier: Modifier = Modifier, open: (String) -> Unit) {
    val form = rememberHireBot(api, bots, initial, draft, onDraft, open)
    Column(modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        HireBotFields(form, Modifier.fillMaxWidth())
        Button(enabled = form.ready && !offline, onClick = form.hire, modifier = Modifier.fillMaxWidth()) { Text(tr("Hire a Bot"), Modifier.busy(form.busy)) }
    }
}

internal class HireBotState(
    val templates: List<BotTemplate>, val selected: String, val want: String, val busy: Boolean, val error: String?,
    val pick: (BotTemplate?) -> Unit, val type: (String) -> Unit, val hire: () -> Unit,
) { val ready get() = !busy && want.isNotBlank() }

/** Both entry points start a new chat with the same setup prompt and templates as the web. */
@Composable
private fun rememberHireBot(api: Api, bots: List<BotStats>, initial: String, draft: String?, onDraft: (String?) -> Unit, open: (String) -> Unit): HireBotState {
    var templates by remember { mutableStateOf(emptyList<BotTemplate>()) }
    var selected by rememberSaveable { mutableStateOf("") }
    var want by rememberSaveable { mutableStateOf(draft ?: initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val id = rememberSaveable(want, selected) { UUID.randomUUID().toString().take(8) }
    LaunchedEffect(Unit) { runCatching { api.botTemplates() }.onSuccess { templates = it }.onFailure { error = it.message } }
    val type: (String) -> Unit = { want = it; onDraft(it.takeIf { t -> t != initial }) }
    return HireBotState(templates, selected, want, busy, error,
        pick = { t -> selected = t?.id.orEmpty(); type(if (t == null) initial else tr(t.job)) },
        type = type,
        hire = {
            busy = true
            scope.launch {
                try { val t = api.hireBot(id, want, selected, bots, "", ""); open(t.id); dev.taskdesk.mobile.NewChatUndo.made(tr("Hired a Bot"), t.id) }
                catch (e: Exception) { error = e.message }
                finally { busy = false }
            }
        })
}

@Composable
private fun HireBotFields(form: HireBotState, modifier: Modifier) {
    var expanded by remember { mutableStateOf(false) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box {
            OutlinedButton(enabled = !form.busy, onClick = { expanded = true }) {
                Text(form.templates.firstOrNull { it.id == form.selected }?.let { tr(it.name) } ?: tr("Choose a template"))
            }
            DropdownMenu(expanded, { expanded = false }) {
                DropdownMenuItem(text = { Text(tr("Start from scratch")) }, onClick = { form.pick(null); expanded = false })
                form.templates.forEach { t ->
                    DropdownMenuItem(text = { Column { Text(tr(t.name)); Text(tr(t.tagline), style = MaterialTheme.typography.bodySmall) } },
                        onClick = { form.pick(t); expanded = false })
                }
            }
        }
        OutlinedTextField(form.want, form.type, Modifier.fillMaxWidth(), enabled = !form.busy, label = { Text(tr("Job")) }, maxLines = 6)
        form.error?.let { Text(it, color = LocalPalette.current.danger) }
    }
}
