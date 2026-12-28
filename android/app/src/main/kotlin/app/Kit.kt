package app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.DocumentsContract
import android.util.LruCache
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Message
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Calendar
import java.util.TimeZone
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request

/** Building blocks shared by every screen. */

/** Tablets and unfolded phones. Decided by the window, not by the device. */
@Composable fun isWide() = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() } >= 600.dp

/** A page over the rest, closed with the X or the back gesture. It fills a phone and floats in the middle of a wide window. hero: it begins with a Hero, which says the title. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Page(title: String, close: () -> Unit, hero: Boolean = false, actions: @Composable RowScope.() -> Unit = {}, bottom: @Composable () -> Unit = {}, content: @Composable (PaddingValues) -> Unit) {
    BackHandler(onBack = close)
    val wide = isWide()
    @Composable fun body(modifier: Modifier) = Scaffold(
        modifier.semantics { paneTitle = title }, bottomBar = bottom, content = content,
        topBar = { TopAppBar({ if (!hero) Text(title) }, navigationIcon = { IconButton(close) { Icon(Icons.Default.Close, t("Close")) } }, actions = actions, windowInsets = if (wide) WindowInsets(0) else TopAppBarDefaults.windowInsets) },
        contentWindowInsets = if (wide) WindowInsets(0) else ScaffoldDefaults.contentWindowInsets,
    )
    if (!wide) return body(Modifier.fillMaxSize().imePadding())
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.scrim.copy(alpha = 0.4f)).clickable(remember { MutableInteractionSource() }, null, onClick = close).safeDrawingPadding().padding(24.dp), Alignment.Center) {
        Surface(Modifier.widthIn(max = 600.dp).heightIn(max = 860.dp).fillMaxSize().clickable(remember { MutableInteractionSource() }, null) {}, RoundedCornerShape(28.dp)) { body(Modifier) }
    }
}
@Composable fun Form(padding: PaddingValues, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(padding).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), content = content)

/** A form that stays open when the server says no. */
@Composable fun FormPage(title: String, button: String, close: () -> Unit, ready: Boolean = true, submit: suspend () -> Boolean, hero: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope(); var busy by remember { mutableStateOf(false) }
    Page(title, close, hero, actions = { Button({ scope.launch { busy = true; if (submit()) close(); busy = false } }, Modifier.padding(end = 8.dp), enabled = ready && !busy) { Text(button) } }) { Form(it, content) }
}

@Composable fun Field(value: String, change: (String) -> Unit, label: String, keyboard: KeyboardType = KeyboardType.Text, lines: Int = 1, hint: String? = null, icon: ImageVector? = null) {
    val secret = keyboard == KeyboardType.Password; var shown by remember { mutableStateOf(false) }
    OutlinedTextField(
        value, change, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = lines == 1, minLines = lines, supportingText = hint?.let { { Text(it) } }, shape = RoundedCornerShape(16.dp),
        leadingIcon = (icon ?: if (secret) Icons.Outlined.Lock else null)?.let { { Icon(it, null) } },
        trailingIcon = if (secret) ({ IconButton({ shown = !shown }) { Icon(if (shown) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, t(if (shown) "Hide password" else "Show password")) } }) else null,
        visualTransformation = if (secret && !shown) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, capitalization = if (keyboard == KeyboardType.Text) KeyboardCapitalization.Sentences else KeyboardCapitalization.None),
    )
}
/** The top of a page: a picture, what the page is, and why it is there. */
@Composable fun Hero(title: String, text: String, icon: ImageVector? = null) = Column(Modifier.fillMaxWidth().padding(bottom = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
    val box = Modifier.size(80.dp).clip(RoundedCornerShape(24.dp))
    if (icon != null) Box(box.background(MaterialTheme.colorScheme.primaryContainer), Alignment.Center) { Icon(icon, null, Modifier.size(38.dp), MaterialTheme.colorScheme.onPrimaryContainer) }
    else Box(box.background(colorResource(R.color.icon)), Alignment.Center) { Image(painterResource(R.drawable.mark), null, Modifier.requiredSize(120.dp)) } // the drawing has the margin of a launcher icon
    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
    Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
}
@Composable fun Toggle(label: String, value: Boolean, hint: String? = null, icon: ImageVector? = null, change: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(value, role = Role.Switch, onValueChange = change).padding(vertical = 4.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) { if (icon != null) Icon(icon, null, tint = MaterialTheme.colorScheme.primary); Column(Modifier.weight(1f)) { Text(label, style = MaterialTheme.typography.bodyLarge); if (hint != null) Hint(hint) }; Switch(value, null) }
@Composable fun Hint(text: String, modifier: Modifier = Modifier) = Text(text, modifier, MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
@Composable fun Heading(text: String) = Text(text, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp).semantics { heading() }, MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
@Composable fun Big(label: String, enabled: Boolean = true, danger: Boolean = false, busy: Boolean = false, onClick: () -> Unit) = Button(onClick, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled && !busy,
    colors = if (danger) ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors()) { if (busy) CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 3.dp) else Text(label, style = MaterialTheme.typography.titleMedium) }
@Composable fun Stepper(label: String, hint: String?, value: Int, change: (Int) -> Unit) = Row(verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) { Text(label, style = MaterialTheme.typography.bodyLarge); if (hint != null) Hint(hint) }
    FilledTonalIconButton({ change(value - 1) }, enabled = value > 1) { Icon(Icons.Default.Remove, t("One fewer")) }
    Text("$value", Modifier.widthIn(min = 40.dp), style = MaterialTheme.typography.titleLarge, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    FilledTonalIconButton({ change(value + 1) }, enabled = value < 500) { Icon(Icons.Default.Add, t("One more")) }
}

@Composable fun Item(
    title: @Composable () -> Unit, modifier: Modifier = Modifier, overlineContent: (@Composable () -> Unit)? = null, supportingContent: (@Composable () -> Unit)? = null,
    leadingContent: (@Composable () -> Unit)? = null, trailingContent: (@Composable () -> Unit)? = null,
) = ListItem(modifier = modifier, overlineContent = overlineContent, supportingContent = supportingContent, leadingContent = leadingContent, trailingContent = trailingContent,
    colors = ListItemDefaults.colors(containerColor = Color.Transparent), content = title)
/** A card around the lines that belong together. */
@Composable fun Panel(content: @Composable ColumnScope.() -> Unit) = Card(Modifier.fillMaxWidth(), RoundedCornerShape(20.dp), CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainer), content = content)
/** A line that does something. */
@Composable fun Go(title: String, icon: ImageVector, hint: String? = null, danger: Boolean = false, onClick: () -> Unit) {
    val c = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified
    Item({ Text(title, color = c) }, Modifier.clickable(role = Role.Button, onClick = onClick), supportingContent = hint?.ifEmpty { null }?.let { { Text(it) } }, leadingContent = { Icon(icon, null, tint = if (danger) c else LocalContentColor.current) })
}

@Composable fun Confirm(title: String, text: String?, button: String, danger: Boolean = false, close: () -> Unit, no: String = t("Cancel"), act: () -> Unit) = AlertDialog(close, title = { Text(title) }, text = text?.let { { Text(it) } },
    confirmButton = { TextButton({ close(); act() }) { Text(button, color = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified) } }, dismissButton = { TextButton(close) { Text(no) } })
/** Asks for one short text. */
@Composable fun Prompt(title: String, label: String, start: String, button: String, lines: Int = 1, empty: Boolean = false, hint: String? = null, close: () -> Unit, done: (String) -> Unit) {
    var text by remember { mutableStateOf(start) }
    AlertDialog(close, title = { Text(title) }, text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { if (hint != null) Hint(hint); Field(text, { text = it }, label, lines = lines) } },
        confirmButton = { TextButton({ close(); done(text.trim()) }, enabled = empty || text.isNotBlank()) { Text(button) } }, dismissButton = { TextButton(close) { Text(t("Cancel")) } })
}

/** A day and a time that are not in the future. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun WhenField(label: String, value: Long, change: (Long) -> Unit) {
    var picking by remember { mutableIntStateOf(0) }
    Item({ Text(time(value.toDouble())) }, Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { picking = 1 }, overlineContent = { Text(label) }, leadingContent = { Icon(Icons.Default.Schedule, null) })
    val now = Calendar.getInstance().apply { timeInMillis = value }
    if (picking == 1) {
        val day = rememberDatePickerState(value + TimeZone.getDefault().getOffset(value), selectableDates = object : SelectableDates { override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= System.currentTimeMillis() + 50_400_000 })
        DatePickerDialog({ picking = 0 }, { TextButton({
            day.selectedDateMillis?.let { utc ->
                val d = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = utc }
                now.set(d[Calendar.YEAR], d[Calendar.MONTH], d[Calendar.DAY_OF_MONTH]); change(minOf(now.timeInMillis, System.currentTimeMillis()))
            }
            picking = 2
        }) { Text(t("Next")) } }, dismissButton = { TextButton({ picking = 0 }) { Text(t("Cancel")) } }) { DatePicker(day) }
    }
    if (picking == 2) {
        val clock = rememberTimePickerState(now[Calendar.HOUR_OF_DAY], now[Calendar.MINUTE], true)
        AlertDialog({ picking = 0 }, title = { Text(label) }, text = { TimePicker(clock) }, dismissButton = { TextButton({ picking = 0 }) { Text(t("Cancel")) } }, confirmButton = { TextButton({
            now.set(Calendar.HOUR_OF_DAY, clock.hour); now.set(Calendar.MINUTE, clock.minute); change(minOf(now.timeInMillis, System.currentTimeMillis())); picking = 0
        }) { Text(t("Save")) } })
    }
}

private val pictures = LruCache<String, Bitmap>(40)
@Composable fun picture(name: String?): Bitmap? {
    val model = LocalModel.current
    return produceState(name?.let(pictures::get), name, model.online) { // tried again when the signal is back
        value = name?.let(pictures::get)
        if (name != null && value == null) value = withContext(Dispatchers.IO) {
            model.photo(name)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        }?.also { pictures.put(name, it) }
    }.value
}
@Composable fun Photo(name: String?, height: Dp = 240.dp) { picture(name)?.let { Image(it.asImageBitmap(), null, Modifier.heightIn(max = height).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Fit) } }
@Composable fun Face(photo: String?, size: Dp) = Face(picture(photo), size)
@Composable private fun Face(p: Bitmap?, size: Dp) {
    val shape = Modifier.size(size).clip(CircleShape)
    if (p != null) Image(p.asImageBitmap(), null, shape, contentScale = ContentScale.Crop)
    else Box(shape.background(MaterialTheme.colorScheme.surfaceContainerHighest), Alignment.Center) { Icon(Icons.Default.Person, null, Modifier.size(size / 2)) }
}
/**
 * A chosen photo that is still there after the app was put away. The saved state only has the name of a file:
 * Android closes an app whose saved state is bigger than about half a megabyte, and a photo often is.
 */
@Composable fun rememberPhoto(): MutableState<ByteArray?> {
    val dir = File(LocalContext.current.cacheDir, "chosen")
    return rememberSaveable(saver = Saver<MutableState<ByteArray?>, String>(
        save = { it.value?.let { x -> runCatching {
            dir.mkdirs()
            for (f in dir.listFiles().orEmpty()) if (System.currentTimeMillis() - f.lastModified() > 86_400_000) f.delete()
            File(dir, "${x.contentHashCode()}.jpg").apply { writeBytes(x) }.name
        }.getOrNull() } },
        restore = { name -> mutableStateOf(File(dir, name).takeIf { it.isFile }?.readBytes()) },
    )) { mutableStateOf(null) }
}
@Composable fun PhotoField(label: String, old: String?, photo: ByteArray?, change: (ByteArray) -> Unit) {
    val context = LocalContext.current; val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri -> if (uri != null) scope.launch { shrink(context, uri)?.let(change) } }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }.padding(vertical = 4.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        val new = remember(photo) { photo?.let { BitmapFactory.decodeByteArray(it, 0, it.size) } }
        if (new != null) Face(new, 64.dp) else Face(old, 64.dp)
        Text(label, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium)
    }
}

/** Decoding and compressing it again leaves out the metadata, which can contain the place where the picture was taken. */
suspend fun shrink(context: Context, uri: Uri): ByteArray? = withContext(Dispatchers.IO) {
    runCatching {
        val image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
            val k = 1600.0 / max(info.size.width, info.size.height)
            if (k < 1) d.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        ByteArrayOutputStream().also { image.compress(Bitmap.CompressFormat.JPEG, 82, it) }.toByteArray()
    }.getOrNull()
}

fun dial(number: String) = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))
/** Starts another app. Nothing happens on a device that has none for it. */
@Composable fun starter(): (Intent) -> Unit { val context = LocalContext.current; return { runCatching { context.startActivity(it) } } }
fun web(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url))
fun shared(text: String): Intent = Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)
fun texting(number: String) = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", number, null))
/** Two buttons at the end of a person's row: a message, in the app or as SMS, and a call. */
@Composable fun Call(number: String?, person: String? = null) {
    val go = starter(); val model = LocalModel.current; val with = person?.takeIf { it != model.me?.id }; // nobody writes to themselves
    val phone = number?.ifBlank { null }; var menu by remember { mutableStateOf(false) }
    if (phone != null || with != null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box {
            FilledTonalIconButton({ if (phone != null && with != null) menu = true else if (with != null) model.wish = Model.Wish.Talk(with) else go(texting(phone!!)) }) { Icon(Icons.AutoMirrored.Filled.Message, t(if (with == null) "Text message" else "Message")) }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text(t("Message in the app")) }, { menu = false; model.wish = Model.Wish.Talk(with!!) }, leadingIcon = { Icon(Icons.Default.Forum, null) })
                DropdownMenuItem({ Text(t("Text message")) }, { menu = false; go(texting(phone!!)) }, leadingIcon = { Icon(Icons.AutoMirrored.Filled.Message, null) })
            }
        }
        if (phone != null) FilledTonalIconButton({ go(dial(phone)) }) { Icon(Icons.Default.Call, t("Call")) }
    }
}

/** The emergency number is always one tap away. */
@Composable fun Emergency(modifier: Modifier = Modifier) {
    val go = starter()
    Button({ go(dial("112")) }, modifier.fillMaxWidth().heightIn(min = 56.dp), colors = ButtonDefaults.buttonColors(Color(0xFFD70022), Color.White)) {
        Icon(Icons.Default.Call, null); Spacer(Modifier.width(8.dp)); Text(t("Call 112"), style = MaterialTheme.typography.titleMedium)
    }
}

/** Saves a file from the server where the person chooses. */
@Composable fun saver(mime: String): (path: String, name: String) -> Unit {
    val model = LocalModel.current; val context = LocalContext.current
    var from by remember { mutableStateOf("") }
    val choose = rememberLauncherForActivityResult(CreateDocument(mime)) { uri ->
        val path = from
        if (uri != null) model.launch {
            val ok = attempt { withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri, "wt")!!.use { server.download(path, it) } } }
            if (ok) toast = t("Saved") else withContext(Dispatchers.IO) { runCatching { DocumentsContract.deleteDocument(context.contentResolver, uri) } } // half a file is worse than none
        }
    }
    return { path, name -> from = path; runCatching { choose.launch(name) } }
}

@Composable fun QR(text: String) {
    val picture = remember(text) {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.MARGIN to 2))
        Bitmap.createBitmap(IntArray(m.width * m.height) { if (m[it % m.width, it / m.width]) android.graphics.Color.BLACK else android.graphics.Color.WHITE }, m.width, m.height, Bitmap.Config.ARGB_8888)
    }
    Box(Modifier.fillMaxWidth(), Alignment.Center) { Image(picture.asImageBitmap(), t("QR code"), Modifier.size(240.dp).clip(RoundedCornerShape(16.dp)), filterQuality = FilterQuality.None) }
}
