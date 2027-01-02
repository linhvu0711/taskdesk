package dev.taskdesk.mobile.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.widget.RemoteViews
import dev.taskdesk.mobile.MainActivity
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * The home screen widget (docs/phone-widgets.md "Android"): each place shows one of the person's approved widgets, drawn
 * by WidgetPainter into a light and a dark picture (the layout's -night variant shows the right one), with running
 * clocks and tap areas over it. It draws from the phone's copy (WidgetStore), so it also works without the server; the
 * app, a push (`widgets`) and the system's 30-minute update bring new data.
 */
class DreamshiftWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            REDRAW -> redraw(context)
            // requestPinAppWidget's answer: the launcher placed it and names the place.
            PINNED -> {
                val place = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                val server = intent.getStringExtra(SERVER)
                val widget = intent.getStringExtra(WIDGET)
                if (place != AppWidgetManager.INVALID_APPWIDGET_ID && server != null && widget != null) {
                    WidgetStore.setPick(context, place, WidgetStore.Pick(server, widget))
                    redraw(context)
                }
            }
            else -> super.onReceive(context, intent)
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        redraw(context)
        val servers = ids.toList().mapNotNull { WidgetStore.pick(context, it)?.server }.toSet()
        if (servers.isEmpty()) return
        val done = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            // Inside what a broadcast may take; without an answer the last scene stays.
            withTimeoutOrNull(25_000) { for (s in servers) runCatching { WidgetSync.refresh(context.applicationContext, s) } }
            done?.finish()
        }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = redraw(context)
    override fun onDeleted(context: Context, ids: IntArray) = WidgetStore.forget(context, ids)
    override fun onRestored(context: Context, oldIds: IntArray, newIds: IntArray) = WidgetStore.move(context, oldIds, newIds)
    override fun onDisabled(context: Context) { alarm(context)?.let { context.getSystemService(AlarmManager::class.java).cancel(it) } }

    companion object {
        private const val REDRAW = "dev.taskdesk.mobile.widget.REDRAW"
        private const val PINNED = "dev.taskdesk.mobile.widget.PINNED"
        private const val SERVER = "server"
        private const val WIDGET = "widget"
        private fun me(ctx: Context) = ComponentName(ctx, DreamshiftWidget::class.java)
        private fun places(ctx: Context): IntArray = AppWidgetManager.getInstance(ctx)?.getAppWidgetIds(me(ctx)) ?: IntArray(0)
        fun placed(ctx: Context): Boolean = places(ctx).isNotEmpty()

        /** Draws every place again from the phone's copy, and plans the next time something changes by itself. */
        fun redraw(ctx: Context) {
            val m = AppWidgetManager.getInstance(ctx) ?: return
            val ids = places(ctx)
            val now = System.currentTimeMillis()
            var next: Long? = null
            for (id in ids) {
                val w = shown(ctx, id)
                runCatching { m.updateAppWidget(id, views(ctx, id, m.getAppWidgetOptions(id), now)) }
                if (w != null) next = listOfNotNull(next, nextChange(w, now)).minOrNull()
            }
            val pi = alarm(ctx) ?: return
            val am = ctx.getSystemService(AlarmManager::class.java)
            // Not exact and never waking the phone: the next scene of a living widget, or a countdown that ends.
            if (next != null) am.set(AlarmManager.RTC, next, pi) else am.cancel(pi)
        }

        /** When a widget changes without new data: its next scene, or the end of a countdown it shows. */
        fun nextChange(w: PhoneWidget, now: Long): Long? = (
            listOfNotNull(w.nextAfter(now)) + w.at(now)?.scenes?.values.orEmpty().flatMap { s -> s.cmds.filterIsInstance<Cmd.Timer>().map { it.to } }
            ).filter { it > now }.minOrNull()

        private fun alarm(ctx: Context): PendingIntent? =
            PendingIntent.getBroadcast(ctx, 0, Intent(ctx, DreamshiftWidget::class.java).setAction(REDRAW), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        private fun shown(ctx: Context, place: Int): PhoneWidget? = WidgetStore.pick(ctx, place)?.let { p ->
            if (SavedServers.list(ctx).none { it.id == p.server }) null else WidgetStore.list(ctx, p.server)?.firstOrNull { it.id == p.widget }
        }

        /** Asks the launcher to put `widget` on the home screen; false when this one cannot. */
        fun pin(ctx: Context, server: String, widget: String): Boolean {
            val m = AppWidgetManager.getInstance(ctx) ?: return false
            if (!m.isRequestPinAppWidgetSupported) return false
            // The launcher adds the new place's number to this intent, so it cannot be immutable; it names our receiver.
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val back = PendingIntent.getBroadcast(ctx, (server + widget).hashCode(), Intent(ctx, DreamshiftWidget::class.java).setAction(PINNED).putExtra(SERVER, server).putExtra(WIDGET, widget), flags)
            return m.requestPinAppWidget(me(ctx), null, back)
        }

        // ---- one place ----

        internal fun views(ctx: Context, place: Int, options: Bundle, now: Long): RemoteViews {
            val pick = WidgetStore.pick(ctx, place) ?: return words(ctx, place, tr("Tap to choose a widget"), choose = true)
            if (SavedServers.list(ctx).none { it.id == pick.server }) return words(ctx, place, tr("This phone is not connected to this widget’s server any more"), choose = true)
            val list = WidgetStore.list(ctx, pick.server) ?: return words(ctx, place, tr("Open Dreamshift to load this widget"))
            val w = list.firstOrNull { it.id == pick.widget } ?: return words(ctx, place, tr("This widget was removed. Tap to choose another one"), choose = true)
            val scenes = w.at(now)?.scenes.orEmpty()
            val (dw, dh) = sizeDp(ctx, options)
            val s = scenes[PhoneWidgets.sizeFor(scenes, dw, dh)] ?: return words(ctx, place, tr("This widget has no size for the home screen"), choose = true)
            return draw(ctx, place, pick.server, s, dw, dh, now)
        }

        /** The place's size in dp as it is held now (the launcher gives the narrow and the wide side of both ways). */
        private fun sizeDp(ctx: Context, o: Bundle): Pair<Float, Float> {
            val wide = ctx.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
            val w = o.getInt(if (wide) AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH else AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
            val h = o.getInt(if (wide) AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
            return (if (w > 0) w.toFloat() else 160f) to (if (h > 0) h.toFloat() else 160f)
        }

        /** Pixels per dp, lowered when both pictures would be more than the system takes (1.5 screens of memory). */
        internal fun density(ctx: Context, dw: Float, dh: Float): Float {
            val d = ctx.resources.displayMetrics
            val most = 1.5f * d.widthPixels * d.heightPixels * 0.8f / 2
            return min(d.density, sqrt(most / (dw * dh)))
        }

        private fun draw(ctx: Context, place: Int, server: String, s: Scene, dw: Float, dh: Float, now: Long): RemoteViews {
            val k = density(ctx, dw, dh)
            val w = (dw * k).roundToInt()
            val h = (dh * k).roundToInt()
            val radius = (if (Build.VERSION.SDK_INT >= 31) ctx.resources.getDimension(android.R.dimen.system_app_widget_background_radius) / ctx.resources.displayMetrics.density else 20f) * k
            val pictures = HashMap<String, Bitmap?>()
            val picture = { id: String -> pictures.getOrPut(id) { WidgetStore.picture(ctx, server, id) } }
            val v = RemoteViews(ctx.packageName, R.layout.phone_widget)
            v.setImageViewBitmap(R.id.widget_light, WidgetPainter.bitmap(s, w, h, false, now, radius, timers = false, picture = picture))
            v.setImageViewBitmap(R.id.widget_dark, WidgetPainter.bitmap(s, w, h, true, now, radius, timers = false, picture = picture))
            v.setContentDescription(R.id.widget_root, s.label.ifEmpty { "Dreamshift" })
            v.setOnClickPendingIntent(R.id.widget_root, open(ctx, place, 0, server, s.to))
            // The same place in the launcher's pixels, for what lies over the picture.
            val px = ctx.resources.displayMetrics.density
            val f = WidgetPainter.fit(s, dw * px, dh * px)
            fun place(child: RemoteViews, box: Int, x: Float, y: Float, bw: Float, bh: Float) = child.setViewPadding(
                box, (f.dx + x * f.scale).roundToInt().coerceAtLeast(0), (f.dy + y * f.scale).roundToInt().coerceAtLeast(0),
                (dw * px - f.dx - (x + bw) * f.scale).roundToInt().coerceAtLeast(0), (dh * px - f.dy - (y + bh) * f.scale).roundToInt().coerceAtLeast(0),
            )
            for (t in s.cmds.filterIsInstance<Cmd.Timer>().filter { it.to > now }.take(4)) {
                val c = RemoteViews(ctx.packageName, if (t.weight >= 600) R.layout.phone_widget_timer_bold else R.layout.phone_widget_timer)
                place(c, R.id.timer_box, t.x, t.y, t.w, t.h)
                for ((i, id) in listOf(R.id.timer_light, R.id.timer_dark).withIndex()) {
                    c.setChronometer(id, SystemClock.elapsedRealtime() + (t.to - now), null, true)
                    c.setChronometerCountDown(id, true)
                    c.setTextColor(id, t.color[i])
                    c.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_PX, t.size * f.scale)
                    c.setInt(id, "setGravity", Gravity.TOP or when (t.align) { "center" -> Gravity.CENTER_HORIZONTAL; "right" -> Gravity.END; else -> Gravity.START })
                }
                v.addView(R.id.widget_over, c)
            }
            s.links.forEachIndexed { i, l ->
                val c = RemoteViews(ctx.packageName, R.layout.phone_widget_tap)
                place(c, R.id.tap_box, l.x, l.y, l.w, l.h)
                c.setOnClickPendingIntent(R.id.tap, open(ctx, place, i + 1, server, l.to))
                c.setContentDescription(R.id.tap, PhoneWidgets.labelOf(s, l).ifEmpty { tr("Open") })
                v.addView(R.id.widget_over, c)
            }
            return v
        }

        /** A place with nothing to draw says why; a tap chooses a widget or opens the app. */
        private fun words(ctx: Context, place: Int, text: String, choose: Boolean = false): RemoteViews {
            val v = RemoteViews(ctx.packageName, R.layout.phone_widget_words)
            v.setTextViewText(R.id.widget_words, text)
            val i = if (choose) Intent(ctx, WidgetConfigActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, place).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            else Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(ctx, place * 100 + 99, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            return v
        }

        /** The app on what a tap names, on the widget's own server (MainActivity, as a notification's tap). */
        internal fun intentOf(ctx: Context, server: String, to: String?): Intent = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            // An action of its own, so a notification's tap never shares its PendingIntent.
            .setAction("dev.taskdesk.mobile.widget.OPEN")
            .putExtra(MainActivity.EXTRA_SID, server)
            .apply {
                when (val t = PhoneWidgets.target(to)) {
                    is PhoneWidgets.Target.Chat -> putExtra(MainActivity.EXTRA_TASK, t.id)
                    is PhoneWidgets.Target.Page -> putExtra(MainActivity.EXTRA_OPEN, t.id)
                    null -> {}
                }
            }
        private fun open(ctx: Context, place: Int, n: Int, server: String, to: String?): PendingIntent =
            PendingIntent.getActivity(ctx, place * 100 + n, intentOf(ctx, server, to), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
