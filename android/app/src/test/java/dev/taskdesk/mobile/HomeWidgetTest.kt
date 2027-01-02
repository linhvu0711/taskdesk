package dev.taskdesk.mobile

import android.app.AlarmManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.view.View
import android.widget.Chronometer
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.ui.WidgetsPage
import dev.taskdesk.mobile.widget.DreamshiftWidget
import dev.taskdesk.mobile.widget.PhoneWidgets
import dev.taskdesk.mobile.widget.WidgetPainter
import dev.taskdesk.mobile.widget.WidgetStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The home screen widget as the launcher inflates it, its stored data, and Settings › Widgets. With
 *  TASKDESK_SHOTS=<folder> the drawings are written there to look at. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = android.app.Application::class, sdk = [34], qualifiers = "w411dp-h891dp-420dpi")
class HomeWidgetTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val text = javaClass.getResource("/phone-widgets.json")!!.readText()
    private val list = PhoneWidgets.parse(dev.taskdesk.mobile.api.json.parseToJsonElement(text))
    private val shots = System.getenv("TASKDESK_SHOTS")?.takeIf { it.isNotEmpty() }?.let(::File)
    private fun shot(name: String, b: Bitmap) { shots?.let { d -> d.mkdirs(); File(d, "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) } } }

    private fun page(name: String) {
        compose.waitForIdle()
        val v = compose.activity.window.decorView
        compose.runOnUiThread { shot(name, Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888).also { v.draw(android.graphics.Canvas(it)) }) }
    }
    @org.junit.Before fun keystore() = FakeKeystore.install()

    private fun inflate(now: Long = System.currentTimeMillis(), place: Int = 7): View {
        val v = DreamshiftWidget.views(ctx, place, android.os.Bundle().apply {
            putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 340); putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 170)
        }, now).apply(ctx, android.widget.FrameLayout(ctx))
        v.measure(View.MeasureSpec.makeMeasureSpec(892, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(446, View.MeasureSpec.EXACTLY))
        v.layout(0, 0, 892, 446)
        return v
    }

    @Test fun drawsEveryDesignInLightAndDark() {
        for (w in list) for ((size, s) in w.entries[0].scenes) for (dark in listOf(false, true)) {
            val b = WidgetPainter.bitmap(s, (s.w * 3).toInt(), (s.h * 3).toInt(), dark, 0, 60f) { null }
            shot("${w.name}-$size-${if (dark) "dark" else "light"}", b)
            val colours = (0 until b.width step 7).flatMap { x -> (0 until b.height step 7).map { y -> b.getPixel(x, y) } }.toSet()
            assertTrue("${w.name} $size is empty", colours.size > 3)
            assertEquals("rounded corner", 0, b.getPixel(0, 0) ushr 24)
        }
    }

    @Test fun gradientsFollowTheCssAngle() {
        fun at(angle: Int): Pair<Int, Int> {
            val s = PhoneWidgets.scenes(dev.taskdesk.mobile.api.json.parseToJsonElement("""{"small":{"w":100,"h":100,"bg":{"a":["#000000","#000000"],"b":["#ffffff","#ffffff"],"angle":$angle}}}""")).getValue("small")
            val b = WidgetPainter.bitmap(s, 100, 100, false, 0) { null }
            return (b.getPixel(95, 50) and 0xFF) to (b.getPixel(50, 95) and 0xFF)
        }
        val (right, across) = at(90)
        assertTrue("90 goes to the right", right > 230 && across in 110..145)
        val (side, down) = at(180)
        assertTrue("180 goes down", down > 230 && side in 110..145)
    }

    private fun pair(token: String = "secret-token") = SavedServers.add(ctx, Pairing("server.example", 5272, token, MeshLink("https://net.example", "srv")))

    @Test fun aPlaceSaysWhatIsMissingAndThenDraws() {
        assertEquals("Tap to choose a widget", inflate().findViewById<TextView>(R.id.widget_words).text.toString())
        val server = pair()
        WidgetStore.setPick(ctx, 7, WidgetStore.Pick(server, list[1].id))
        assertEquals("Open Dreamshift to load this widget", inflate().findViewById<TextView>(R.id.widget_words).text.toString())
        assertTrue(WidgetStore.save(ctx, server, "secret-token", text))
        val v = inflate()
        assertNull(v.findViewById<View>(R.id.widget_words))
        assertTrue(v.findViewById<View>(R.id.widget_root).contentDescription.contains("Winter running"))
        assertEquals(View.VISIBLE, v.findViewById<View>(R.id.widget_light).visibility)
        WidgetStore.setPick(ctx, 7, WidgetStore.Pick(server, "gone"))
        assertTrue(inflate().findViewById<TextView>(R.id.widget_words).text.startsWith("This widget was removed"))
        // Signed out: nothing of it stays, and an answer still on its way is not kept.
        SavedServers.remove(ctx, server)
        assertNull(WidgetStore.list(ctx, server))
        assertEquals(false, WidgetStore.save(ctx, server, "secret-token", text))
        assertTrue(inflate().findViewById<TextView>(R.id.widget_words).text.startsWith("This phone is not connected"))
    }

    @Test fun aNewKeyForTheSameServerStartsEmpty() {
        val server = pair()
        WidgetStore.save(ctx, server, "secret-token", text)
        assertEquals(server, pair("someone-else"))
        assertNull(WidgetStore.list(ctx, server))
        assertEquals(false, WidgetStore.save(ctx, server, "secret-token", text))
    }

    @Test fun clocksRunAndTapAreasOpenTheirChat() {
        val server = pair()
        val now = System.currentTimeMillis()
        WidgetStore.save(ctx, server, "secret-token", """{"widgets":[{"id":"c","name":"C","entries":[{"from":0,"scenes":{"medium":{"w":340,"h":160,"label":"Train","to":"todos",
            "cmds":[{"t":"text","x":10,"y":100,"w":100,"h":20,"s":"Ask Bea","size":14,"weight":400,"font":"sans","color":["#000000","#ffffff"],"align":"left","lines":1},{"t":"timer","x":20,"y":30,"w":120,"h":40,"to":${now + 90_000},"size":30,"weight":700,"font":"sans","color":["#112233","#ffffff"],"align":"left"}],
            "links":[{"x":0,"y":90,"w":170,"h":40,"to":"chat:t9"}]}}}]}]}""")
        WidgetStore.setPick(ctx, 7, WidgetStore.Pick(server, "c"))
        val v = inflate(now)
        val clock = v.findViewById<Chronometer>(R.id.timer_light)
        assertTrue(clock.isCountDown)
        assertEquals(0xFF112233.toInt(), clock.currentTextColor)
        val tap = v.findViewById<View>(R.id.tap)
        assertEquals("Ask Bea", tap.contentDescription)
        assertTrue(tap.width in 400..500)
        val to = DreamshiftWidget.intentOf(ctx, server, "chat:t9")
        assertEquals(listOf("t9", server), listOf(to.getStringExtra(MainActivity.EXTRA_TASK), to.getStringExtra(MainActivity.EXTRA_SID)))
        // Over: drawn as 0:00, no clock that would count below zero.
        assertNull(inflate(now + 100_000).findViewById<View>(R.id.timer_light))
    }

    @Test fun twoBigPicturesStayUnderTheSystemsLimit() {
        val k = DreamshiftWidget.density(ctx, 411f, 891f)
        val d = ctx.resources.displayMetrics
        assertTrue(2 * 411 * k * 891 * k * 4 < 1.5 * d.widthPixels * d.heightPixels * 4)
        assertEquals(d.density, DreamshiftWidget.density(ctx, 160f, 160f), 0.01f)
    }

    @Test fun theNextSceneIsPlanned() {
        val server = pair()
        val m = AppWidgetManager.getInstance(ctx)
        val place = shadowOf(m).createWidget(DreamshiftWidget::class.java, R.layout.phone_widget_words)
        val at = System.currentTimeMillis() + 3_600_000
        WidgetStore.save(ctx, server, "secret-token", """{"widgets":[{"id":"l","entries":[{"from":0,"scenes":{"small":{"w":160,"h":160}}},{"from":$at,"scenes":{"small":{"w":160,"h":160}}}]}]}""")
        WidgetStore.setPick(ctx, place, WidgetStore.Pick(server, "l"))
        DreamshiftWidget.redraw(ctx)
        val alarms = shadowOf(ctx.getSystemService(AlarmManager::class.java)).scheduledAlarms
        assertEquals(listOf(place), m.getAppWidgetIds(ComponentName(ctx, DreamshiftWidget::class.java)).toList())
        @Suppress("DEPRECATION")
        assertEquals(listOf(at), alarms.map { it.triggerAtTime })
    }

    @Test fun choosingAWidget() {
        val server = pair()
        var picked = ""
        compose.setContent { DreamshiftTheme { dev.taskdesk.mobile.widget.PickWidget(server, { picked = it }, {}, {}, { _, _ -> list }) } }
        page("choose")
        compose.onNodeWithText("Winter running").performScrollTo().performClick()
        assertEquals(list[1].id, picked)
    }

    @Test fun theCardShowsTheDesignAndWhatItReads() {
        val card = dev.taskdesk.mobile.api.json.decodeFromString(dev.taskdesk.mobile.api.ChatEvent.serializer(), """{"id":"c1","ts":1,"kind":"ask","question":"Put “Today” on your home screen?","context":"It reads your open to-dos.","options":[{"label":"Add widget","reply":"widget-yes"},{"label":"Not now","reply":"widget-no"}],"proposal":{"kind":"widget","widget":"w1","version":2}}""")
        assertEquals(listOf("w1", 2), listOf(card.proposal?.widget, card.proposal?.version))
        compose.setContent { DreamshiftTheme { androidx.compose.material3.Surface { dev.taskdesk.mobile.ui.WidgetProposal("w1", 2) { _, _, _ -> list[0].entries[0].scenes } } } }
        page("card-preview")
        compose.onNodeWithText("Medium").assertExists()
    }

    @Test fun settingsShowsTheWidgetsAndAsksBeforeRemoving() {
        val sent = mutableListOf<Pair<String, Map<String, Any?>?>>()
        compose.setContent { DreamshiftTheme { WidgetsPage({ path, method, body -> if (method == "POST") sent += path to body; if (method == "POST") """{"widgets":[]}""" else text }, false, {}, {}) } }
        compose.waitForIdle()
        page("settings")
        compose.onNodeWithText("Today").assertExists()
        compose.onAllNodesWithText("Remove").let { it[0].performScrollTo().performClick() }
        compose.onNodeWithText("Remove “Today”?").assertExists()
        assertEquals(0, sent.size)
        compose.onNodeWithText("It goes from every phone that shows it.").assertExists()
        compose.onAllNodesWithText("Remove").let { nodes -> nodes[nodes.fetchSemanticsNodes().size - 1].performClick() }
        compose.waitForIdle()
        assertEquals(listOf("/api/phone-widgets/${list[0].id}" to mapOf<String, Any?>("remove" to true)), sent)
        compose.onNodeWithText("No widgets yet").assertExists()
        assertNotEquals(0, list.size)
    }
}

/** The phone's Keystore in memory: Robolectric has none, and the saved servers keep their tokens with it. */
private object FakeKeystore {
    val keys = HashMap<String, java.security.Key>()
    fun install() {
        keys.clear()
        if (java.security.Security.getProvider("AndroidKeyStore") == null) java.security.Security.addProvider(P())
    }
    class P : java.security.Provider("AndroidKeyStore", 1.0, "in memory, for tests") {
        init {
            putService(object : Service(this, "KeyStore", "AndroidKeyStore", Store::class.java.name, null, null) { override fun newInstance(p: Any?) = Store() })
            putService(object : Service(this, "KeyGenerator", "AES", Gen::class.java.name, null, null) { override fun newInstance(p: Any?) = Gen() })
        }
    }
    class Gen : javax.crypto.KeyGeneratorSpi() {
        private var alias = ""
        override fun engineInit(r: java.security.SecureRandom?) {}
        override fun engineInit(bits: Int, r: java.security.SecureRandom?) {}
        override fun engineInit(s: java.security.spec.AlgorithmParameterSpec?, r: java.security.SecureRandom?) { alias = (s as android.security.keystore.KeyGenParameterSpec).keystoreAlias }
        override fun engineGenerateKey(): javax.crypto.SecretKey = javax.crypto.spec.SecretKeySpec(java.security.SecureRandom().generateSeed(32), "AES").also { keys[alias] = it }
    }
    class Store : java.security.KeyStoreSpi() {
        override fun engineGetKey(a: String, p: CharArray?) = keys[a]
        override fun engineDeleteEntry(a: String) { keys.remove(a) }
        override fun engineContainsAlias(a: String) = a in keys
        override fun engineIsKeyEntry(a: String) = a in keys
        override fun engineAliases() = java.util.Collections.enumeration(keys.keys)
        override fun engineSize() = keys.size
        override fun engineLoad(s: java.io.InputStream?, p: CharArray?) {}
        override fun engineStore(s: java.io.OutputStream?, p: CharArray?) {}
        override fun engineGetCertificateChain(a: String) = null
        override fun engineGetCertificate(a: String) = null
        override fun engineGetCertificateAlias(c: java.security.cert.Certificate?) = null
        override fun engineGetCreationDate(a: String) = null
        override fun engineIsCertificateEntry(a: String) = false
        override fun engineSetCertificateEntry(a: String, c: java.security.cert.Certificate?) {}
        override fun engineSetKeyEntry(a: String, k: java.security.Key, p: CharArray?, c: Array<out java.security.cert.Certificate>?) { keys[a] = k }
        override fun engineSetKeyEntry(a: String, k: ByteArray?, c: Array<out java.security.cert.Certificate>?) {}
    }
}
