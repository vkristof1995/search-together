package app

import android.graphics.*
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.text.format.DateUtils
import core.ApiError
import core.post
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.put

/** The picture that appears when the link of a search is shared. It only ever gets public data. */
@Serializable private data class Public(val name: String, val age: Int? = null, val photo: String? = null, val clothing: String? = null, val seen_at: Double? = null, val seen_place: String? = null)
@Serializable private data class Answer(val case: Public)

private fun draw(info: Public, photo: Bitmap?, day: String): ByteArray {
    val image = Bitmap.createBitmap(1200, 630, Bitmap.Config.ARGB_8888); val g = Canvas(image); g.drawColor(Color.WHITE)
    fun pen(size: Float, bold: Boolean, color: Int) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size; typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT; this.color = color }
    if (photo != null) {
        val k = max(470f / photo.width, 520f / photo.height); val w = (470 / k).toInt(); val h = (520 / k).toInt(); val x = (photo.width - w) / 2; val y = ((photo.height - h) * 0.3).toInt()
        g.drawBitmap(photo, Rect(x, y, x + w, y + h), Rect(0, 0, 470, 520), Paint(Paint.FILTER_BITMAP_FLAG))
    }
    val left = if (photo != null) 520f else 50f; val width = (1150 - left).toInt(); var y = 40f; val ink = 0xff1d1d1f.toInt()
    fun line(text: String, pen: TextPaint) {
        val l = StaticLayout.Builder.obtain(text, 0, text.length, pen, width).setMaxLines(2).setEllipsize(TextUtils.TruncateAt.END).setAlignment(Layout.Alignment.ALIGN_NORMAL).setIncludePad(false).build()
        g.save(); g.translate(left, y); l.draw(g); g.restore(); y += l.height
    }
    val tag = pen(34f, true, Color.WHITE)
    g.drawRoundRect(left, y, left + tag.measureText(t("MISSING")) + 40, y + 56, 28f, 28f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xffd70022.toInt() })
    g.drawText(t("MISSING"), left + 20, y + 40, tag); y += 74
    val name = info.name + (info.age?.let { ", $it" } ?: ""); val title = pen(72f, true, ink)
    while (title.measureText(name) > width && title.textSize > 40) title.textSize -= 4
    line(name, title); y += 14
    for ((label, value) in listOf("Last seen" to listOf(day, info.seen_place.orEmpty()).filter { it.isNotEmpty() }.joinToString(", "), "Clothing" to info.clothing.orEmpty()))
        if (value.isNotEmpty() && y < 410) { line(t(label), pen(24f, false, 0xff66666b.toInt())); line(value, pen(32f, true, ink)); y += 10 }
    g.drawRect(0f, 520f, 1200f, 630f, Paint().apply { color = ink })
    g.drawText(t("Seen them? Call 112"), 50f, 590f, pen(42f, true, Color.WHITE))
    g.drawText(t("Help search"), 1150f, 585f, pen(28f, false, Color.WHITE).apply { textAlign = Paint.Align.RIGHT })
    return ByteArrayOutputStream().also { image.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
}

/** Makes the preview picture again when the server has dropped the old one. Nobody has to know when it fails. */
suspend fun Model.drawCard(context: android.content.Context) {
    val l = live ?: return
    if (!l.staff || l.info.status != "active" || l.info.card != null) return
    try {
        val info = get<Answer>("/api/cases/${l.info.id}/public").case
        val data = withContext(Dispatchers.Default) {
            val photo = info.photo?.let { p -> ByteArrayOutputStream().also { server.download("/photos/$p", it) }.toByteArray().let { BitmapFactory.decodeByteArray(it, 0, it.size) } }
            draw(info, photo, info.seen_at?.let { DateUtils.formatDateTime(context, it.toLong(), DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_NO_YEAR) }.orEmpty())
        }
        val name = upload(data)
        server.post("/api/cases/${l.info.id}/card") { put("photo", name) }
    } catch (_: ApiError) {}
}
