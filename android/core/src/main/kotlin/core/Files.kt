package core

import java.io.InputStream
import java.io.StringReader
import java.time.OffsetDateTime
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler

/** Handheld GPS units, sports watches and dog collars save their track as a GPX file. */
fun gpx(file: InputStream): List<Fix> {
    val points = mutableListOf<Fix>()
    val reader = object : DefaultHandler() {
        var at: Pair<Double, Double>? = null; var time = ""; val text = StringBuilder()
        override fun resolveEntity(publicId: String?, systemId: String?) = InputSource(StringReader("")) // nothing outside the file is read
        override fun startElement(uri: String?, name: String, q: String?, a: Attributes) {
            text.clear()
            if (name == "trkpt") { val lat = a.getValue("lat")?.toDoubleOrNull(); val lng = a.getValue("lon")?.toDoubleOrNull(); at = if (lat != null && lng != null) lat to lng else null; time = "" }
        }
        override fun characters(c: CharArray, start: Int, length: Int) { text.appendRange(c, start, start + length) }
        override fun endElement(uri: String?, name: String, q: String?) {
            if (name == "time") time = text.trim().toString()
            if (name != "trkpt") return
            val (lat, lng) = at ?: return
            val t = runCatching { OffsetDateTime.parse(time).toInstant().toEpochMilli() }.getOrNull() ?: return
            if (points.isEmpty() || t - points.last().t >= 3000) points += Fix(lat, lng, 10.0, t)
        }
    }
    try { SAXParserFactory.newInstance().apply { isNamespaceAware = true }.newSAXParser().parse(file, reader) } catch (_: SAXException) {} // what came before the damage still counts
    return points
}

/** The size of a saved backup and the name at its very end: only a complete download has it. */
fun receipt(zip: InputStream): Pair<Long, String?> {
    var end = ByteArray(0); var size = 0L; val part = ByteArray(1 shl 16)
    while (true) { val n = zip.read(part); if (n < 0) break; size += n; end = (end + part.copyOf(n)).let { it.copyOfRange(maxOf(0, it.size - 60), it.size) } }
    return size to Regex("search-together:([\\w-]+)$").find(end.toString(Charsets.ISO_8859_1))?.groupValues?.get(1)
}
