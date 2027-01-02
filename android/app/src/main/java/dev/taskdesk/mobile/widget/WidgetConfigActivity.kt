package dev.taskdesk.mobile.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.MainActivity
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.Plain
import dev.taskdesk.mobile.ui.SetFoot
import dev.taskdesk.mobile.ui.SettingsPage
import dev.taskdesk.mobile.ui.SettingsRow
import dev.taskdesk.mobile.ui.Skeleton
import dev.taskdesk.mobile.ui.WidgetScene

/** Which widget a place on the home screen shows: when it is added, and again from the launcher's Reconfigure. */
class WidgetConfigActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val place = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Left without a pick: the launcher does not add it.
        setResult(Activity.RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, place))
        if (place == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return }
        val server = SavedServers.current(this)?.takeIf { it != SavedServers.DEMO }
        setContent {
            DreamshiftTheme {
                PickWidget(
                    server,
                    onPick = { id ->
                        WidgetStore.setPick(this, place, WidgetStore.Pick(server!!, id))
                        DreamshiftWidget.redraw(this)
                        setResult(Activity.RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, place))
                        finish()
                    },
                    onApp = { startActivity(Intent(this, MainActivity::class.java)); finish() },
                    onBack = { finish() },
                )
            }
        }
    }
}

@Composable
internal fun PickWidget(server: String?, onPick: (String) -> Unit, onApp: () -> Unit, onBack: () -> Unit, load: suspend (Context, String) -> List<PhoneWidget> = WidgetSync::refresh) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var list by remember { mutableStateOf(server?.let { WidgetStore.list(ctx, it) }) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(server) { if (server != null) runCatching { load(ctx, server) }.onSuccess { list = it }.onFailure { if (list == null) error = it.message ?: tr("Did not work") } }
    SettingsPage(tr("Choose a widget"), onBack) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            // Only what has a home screen size: the iPhone's lock screen ones do not fit here.
            val home = list?.mapNotNull { w -> w.at(System.currentTimeMillis())?.scenes?.let { s -> PhoneWidgets.HOME.firstOrNull { it in s }?.let { Triple(w, it, s.getValue(it)) } } }
            when {
                server == null -> { Plain(tr("Connect this phone to your Dreamshift first.")); SettingsRow(tr("Open Dreamshift"), onClick = onApp) }
                home == null && error != null -> Plain(tr(error!!))
                home == null -> Box(Modifier.fillMaxWidth().padding(vertical = 16.dp), contentAlignment = Alignment.Center) { Skeleton(Modifier, width = 160.dp, height = 160.dp, radius = 24.dp) }
                home.isEmpty() -> { Plain(tr("No widgets yet")); SetFoot(tr("Ask an agent in any chat to design one for your home screen.")); SettingsRow(tr("Open Dreamshift"), onClick = onApp) }
                else -> home.forEach { (w, size, scene) ->
                    Column(
                        Modifier.fillMaxWidth().clickable(onClickLabel = w.name) { onPick(w.id) }.padding(vertical = 16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        WidgetScene(scene, size)
                        Text(w.name, color = LocalPalette.current.ink)
                    }
                }
            }
        }
    }
}
