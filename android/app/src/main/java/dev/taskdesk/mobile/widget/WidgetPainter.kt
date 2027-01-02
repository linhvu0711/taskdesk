package dev.taskdesk.mobile.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Draws a phone widget's scene, the same commands as the web (PhoneWidget.tsx) and the iPhone: the one painter for the
 *  home screen and the app's previews. */
object WidgetPainter {
    /** Where a scene of its design size lands in `w` x `h`: one scale, in the middle. */
    class Fit(val scale: Float, val dx: Float, val dy: Float)
    fun fit(s: Scene, w: Float, h: Float): Fit {
        val k = min(w / s.w, h / s.h)
        return Fit(k, (w - s.w * k) / 2, (h - s.h * k) / 2)
    }

    /**
     * The whole widget: its background over all of `w` x `h` (rounded by `radius`), the scene in the middle.
     * `timers`: also draws what a countdown reads at `now` (the home screen puts a running clock there instead).
     */
    fun draw(c: Canvas, s: Scene, w: Float, h: Float, dark: Boolean, now: Long, radius: Float = 0f, timers: Boolean = true, picture: (String) -> Bitmap?) {
        val all = RectF(0f, 0f, w, h)
        c.save()
        val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { use(s.bg, all, dark) }
        if (radius > 0) {
            c.drawRoundRect(all, radius, radius, bg)
            c.clipPath(Path().apply { addRoundRect(all, radius, radius, Path.Direction.CW) })
        } else c.drawRect(all, bg)
        val f = fit(s, w, h)
        c.translate(f.dx, f.dy)
        c.scale(f.scale, f.scale)
        for (cmd in s.cmds) when (cmd) {
            is Cmd.Path -> path(c, cmd, dark)
            is Cmd.Text -> text(c, cmd.s, cmd.x, cmd.y, cmd.w, cmd.h, paintOf(cmd.size, cmd.weight, cmd.font, cmd.color, dark), cmd.align, cmd.lines, cmd.rotate)
            is Cmd.Timer -> if (timers || cmd.to <= now) text(c, PhoneWidgets.countdown(cmd.to, now), cmd.x, cmd.y, cmd.w, cmd.h, paintOf(cmd.size, cmd.weight, cmd.font, cmd.color, dark).apply { fontFeatureSettings = "tnum" }, cmd.align, 1, 0f)
            is Cmd.Image -> picture(cmd.id)?.let { image(c, cmd, it) }
        }
        c.restore()
    }

    private fun Paint.use(p: Paint2, box: RectF, dark: Boolean) {
        val i = if (dark) 1 else 0
        color = p.a[i]
        val b = p.b ?: return
        // CSS's angle over the shape's own box (90: left to right, 180: top to bottom), as the web's objectBoundingBox.
        val a = Math.toRadians(p.angle.toDouble())
        val x = sin(a).toFloat() / 2 * box.width()
        val y = -cos(a).toFloat() / 2 * box.height()
        color = -0x1000000
        shader = LinearGradient(box.centerX() - x, box.centerY() - y, box.centerX() + x, box.centerY() + y, p.a[i], b[i], Shader.TileMode.CLAMP)
    }

    /** "M 1 2 L 3 4 C … Z"; null when it is not one. */
    fun pathOf(d: String): Path? {
        val t = d.split(' ').filter { it.isNotEmpty() }
        val p = Path()
        var i = 0
        while (i < t.size) {
            val n = when (t[i]) { "M", "L" -> 2; "C" -> 6; "Z" -> 0; else -> return null }
            if (i + n >= t.size) return null
            val v = FloatArray(n) { t[i + 1 + it].toFloatOrNull() ?: return null }
            when (t[i]) {
                "M" -> p.moveTo(v[0], v[1])
                "L" -> p.lineTo(v[0], v[1])
                "C" -> p.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5])
                else -> p.close()
            }
            i += n + 1
        }
        return p
    }

    private fun path(c: Canvas, cmd: Cmd.Path, dark: Boolean) {
        val p = pathOf(cmd.d) ?: return
        cmd.fill?.let { f ->
            val box = RectF()
            @Suppress("DEPRECATION")
            p.computeBounds(box, true)
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; use(f, box, dark) })
        }
        cmd.stroke?.let { s ->
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                color = s[if (dark) 1 else 0]
                strokeWidth = cmd.width
                if (cmd.round) { strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
                // SVG doubles an odd list; Android wants pairs.
                if (cmd.dash.isNotEmpty()) pathEffect = DashPathEffect((if (cmd.dash.size % 2 == 0) cmd.dash else cmd.dash + cmd.dash).toFloatArray(), 0f)
            })
        }
    }

    private fun paintOf(size: Float, weight: Int, font: String, color: List<Int>, dark: Boolean) = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        textSize = size
        this.color = color[if (dark) 1 else 0]
        // Android has no rounded system font: it reads as the plain one.
        val family = when (font) { "serif" -> Typeface.SERIF; "mono" -> Typeface.MONOSPACE; else -> Typeface.SANS_SERIF }
        typeface = Typeface.create(family, weight.coerceIn(1, 1000), false)
    }

    private fun text(c: Canvas, s: String, x: Float, y: Float, w: Float, h: Float, p: TextPaint, align: String, lines: Int, rotate: Float) {
        val width = max(1, w.toInt())
        val l = StaticLayout.Builder.obtain(s, 0, s.length, p, width)
            .setAlignment(when (align) { "center" -> Layout.Alignment.ALIGN_CENTER; "right" -> Layout.Alignment.ALIGN_OPPOSITE; else -> Layout.Alignment.ALIGN_NORMAL })
            .setIncludePad(false).setMaxLines(lines).setEllipsize(TextUtils.TruncateAt.END).build()
        c.save()
        if (rotate != 0f) c.rotate(rotate, x + w / 2, y + h / 2)
        c.clipRect(x, y, x + w, y + h)
        c.translate(x, y)
        l.draw(c)
        c.restore()
    }

    /** The picture fills its box and is cut at the sides, never stretched. */
    private fun image(c: Canvas, cmd: Cmd.Image, b: Bitmap) {
        if (cmd.w <= 0 || cmd.h <= 0) return
        val to = RectF(cmd.x, cmd.y, cmd.x + cmd.w, cmd.y + cmd.h)
        val k = max(cmd.w / b.width, cmd.h / b.height)
        val sw = (cmd.w / k).toInt().coerceIn(1, b.width)
        val sh = (cmd.h / k).toInt().coerceIn(1, b.height)
        val from = Rect((b.width - sw) / 2, (b.height - sh) / 2, (b.width - sw) / 2 + sw, (b.height - sh) / 2 + sh)
        c.save()
        if (cmd.r > 0) c.clipPath(Path().apply { addRoundRect(to, cmd.r, cmd.r, Path.Direction.CW) })
        c.drawBitmap(b, from, to, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        c.restore()
    }

    fun bitmap(s: Scene, w: Int, h: Int, dark: Boolean, now: Long, radius: Float = 0f, timers: Boolean = true, picture: (String) -> Bitmap?): Bitmap =
        Bitmap.createBitmap(max(1, w), max(1, h), Bitmap.Config.ARGB_8888).also { draw(Canvas(it), s, w.toFloat(), h.toFloat(), dark, now, radius, timers, picture) }
}
