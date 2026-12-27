package app

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.LruCache
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import core.ApiError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request

val LocalModel = staticCompositionLocalOf<Model> { error("no model") }

class MainActivity : ComponentActivity() {
    private val model get() = (application as App).model

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        loadTexts(this) // the language may have changed since the process started
        if (state == null) intent.data?.let(model::opened)
        setContent { CompositionLocalProvider(LocalModel provides model) { Theme { Root() } } }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); intent.data?.let(model::opened) }
    override fun onStart() { super.onStart(); model.active(true) }
    override fun onStop() { if (!isChangingConfigurations) model.active(false); super.onStop() }
}

/** The phone's own colours where the system has them. */
@Composable private fun Theme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme(); val context = LocalContext.current
    MaterialTheme(when {
        Build.VERSION.SDK_INT >= 31 -> if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        dark -> darkColorScheme()
        else -> lightColorScheme()
    }) { Surface(Modifier.fillMaxSize(), content = content) }
}

@Composable private fun Root() {
    val model = LocalModel.current
    val bar = remember { SnackbarHostState() }
    LaunchedEffect(model.toast) { model.toast?.let { bar.showSnackbar(it, duration = SnackbarDuration.Long); if (model.toast == it) model.toast = null } }
    var profile by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        if (model.caseId == null) Home { profile = true } else Search()
        if (profile) Profile { profile = false }
        when (model.asking) {
            Model.Ask.JOIN -> Join { model.asking = null }
            Model.Ask.TERMS -> Terms { model.asking = null }
            null -> {}
        }
        SnackbarHost(bar, Modifier.align(Alignment.BottomCenter).safeDrawingPadding())
    }
}

/** A full-screen page over the rest, closed with the X or the back gesture. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Page(title: String, close: () -> Unit, actions: @Composable RowScope.() -> Unit = {}, bottom: @Composable () -> Unit = {}, content: @Composable (PaddingValues) -> Unit) {
    BackHandler(onBack = close)
    Scaffold(
        topBar = { TopAppBar({ Text(title) }, navigationIcon = { IconButton(close) { Icon(Icons.Default.Close, t("Close")) } }, actions = actions) },
        bottomBar = bottom, modifier = Modifier.fillMaxSize().imePadding(), content = content,
    )
}
@Composable fun Form(padding: PaddingValues, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(padding).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), content = content)

@Composable fun Field(value: String, change: (String) -> Unit, label: String, keyboard: KeyboardType = KeyboardType.Text, lines: Int = 1, hint: String? = null) = OutlinedTextField(
    value, change, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = lines == 1, minLines = lines, supportingText = hint?.let { { Text(it) } },
    visualTransformation = if (keyboard == KeyboardType.Password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
    keyboardOptions = KeyboardOptions(keyboardType = keyboard, capitalization = if (keyboard == KeyboardType.Text) KeyboardCapitalization.Sentences else KeyboardCapitalization.None),
)
@Composable fun Toggle(label: String, value: Boolean, change: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(value, role = Role.Switch, onValueChange = change).padding(vertical = 4.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) { Text(label, Modifier.weight(1f)); Switch(value, null) }

@Composable fun Item(
    title: @Composable () -> Unit, modifier: Modifier = Modifier, overlineContent: (@Composable () -> Unit)? = null, supportingContent: (@Composable () -> Unit)? = null,
    leadingContent: (@Composable () -> Unit)? = null, trailingContent: (@Composable () -> Unit)? = null,
) = ListItem(modifier = modifier, overlineContent = overlineContent, supportingContent = supportingContent, leadingContent = leadingContent, trailingContent = trailingContent,
    colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent), content = title)

private val pictures = LruCache<String, Bitmap>(40)
@Composable fun picture(name: String?): Bitmap? {
    val server = LocalModel.current.server
    return produceState(name?.let(pictures::get), name) {
        value = name?.let(pictures::get)
        if (name != null && value == null) value = withContext(Dispatchers.IO) {
            runCatching { server.client.newCall(Request.Builder().url(server.url("/photos/$name")).build()).execute().use { r -> BitmapFactory.decodeStream(r.body.byteStream()) } }.getOrNull()
        }?.also { pictures.put(name, it) }
    }.value
}
@Composable fun Face(photo: String?, size: Dp) {
    val shape = Modifier.size(size).clip(CircleShape); val p = picture(photo)
    if (p != null) Image(p.asImageBitmap(), null, shape, contentScale = ContentScale.Crop)
    else Box(shape.background(MaterialTheme.colorScheme.surfaceContainerHighest), Alignment.Center) { Icon(Icons.Default.Person, null, Modifier.size(size / 2)) }
}

fun dial(number: String) = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))

/** The emergency number is always one tap away. */
@Composable fun Emergency(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    Button({ runCatching { context.startActivity(dial("112")) } }, modifier.fillMaxWidth().heightIn(min = 56.dp),
        colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError)) {
        Icon(Icons.Default.Call, null); Spacer(Modifier.width(8.dp)); Text(t("Call 112"), style = MaterialTheme.typography.titleMedium)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Home(profile: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(Modifier.nestedScroll(scroll.nestedScrollConnection), topBar = {
        LargeTopAppBar({ Text(t("Search Together")) }, actions = { IconButton(profile) { Icon(Icons.Outlined.AccountCircle, t("Profile")) } }, scrollBehavior = scroll)
    }) { padding ->
        PullToRefreshBox(busy, { scope.launch { busy = true; model.refresh(); busy = false } }, Modifier.fillMaxSize().padding(top = padding.calculateTopPadding())) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = padding.calculateBottomPadding() + 16.dp)) {
                if (!model.online) item { Item({ Text(t("No internet connection")) }, leadingContent = { Icon(Icons.Default.WifiOff, null) }) }
                if (!model.loaded) item { Box(Modifier.fillMaxWidth().padding(48.dp), Alignment.Center) { CircularProgressIndicator() } }
                items(model.list.filter { it.status == "active" }, { it.id }) { c ->
                    Item(
                        { Text(c.name + (c.age?.let { ", $it" } ?: ""), style = MaterialTheme.typography.titleMedium) },
                        Modifier.clickable { model.solo = false; model.open(c.id) },
                        supportingContent = { Text(t("Last seen {when}", "when" to time(c.seen_at)) + if (c.seen_place.isEmpty()) "" else "\n" + c.seen_place) },
                        leadingContent = { Face(c.photo, 56.dp) },
                        trailingContent = { if (c.live > 0) Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.AutoMirrored.Filled.DirectionsWalk, t("Searching")); Text("${c.live}") } },
                    )
                }
                item {
                    Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
                        Emergency()
                        Text(t("Don’t wait. This site supports the police search, it doesn’t replace it."), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable private fun TermsLinks() {
    val model = LocalModel.current; val context = LocalContext.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((label, path) in listOf("Terms of use" to "/terms", "Privacy notice" to "/privacy"))
            TextButton({ runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(model.server.url(path)))) } }) { Text(t(label)) }
    }
}

@Composable private fun Join(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf("") }; var phone by rememberSaveable { mutableStateOf("") }
    var anonymous by rememberSaveable { mutableStateOf(false) }; var accepted by rememberSaveable { mutableStateOf(false) }
    var signIn by rememberSaveable { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    if (signIn) return Account(false, { signIn = false }, close)
    Page(t("Join"), close) { padding ->
        Form(padding) {
            Toggle(t("Anonymously"), anonymous) { anonymous = it }
            if (!anonymous) Field(name, { name = it }, t("Your name"))
            Field(phone, { phone = it }, t("Phone number"), KeyboardType.Phone, hint = t("Only the team of this search can see it, to reach you in an emergency."))
            Toggle(t("I accept the terms and the privacy notice"), accepted) { accepted = it }
            TermsLinks()
            Button({ scope.launch { busy = true; if (model.join(name, anonymous, phone)) close(); busy = false } }, Modifier.fillMaxWidth().heightIn(min = 56.dp),
                enabled = !busy && accepted && (anonymous || name.isNotBlank())) { Text(t("Join")) }
            TextButton({ signIn = true }, Modifier.fillMaxWidth()) { Text(t("I already have an account")) }
        }
    }
}

@Composable private fun Terms(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    AlertDialog(close, title = { Text(t("Terms and privacy")) }, text = { TermsLinks() },
        confirmButton = { TextButton({ scope.launch { if (model.acceptTerms()) close() } }) { Text(t("I accept the terms and the privacy notice")) } },
        dismissButton = { TextButton(close) { Text(t("Cancel")) } })
}

@Composable private fun Account(register: Boolean, close: () -> Unit, done: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(model.me?.takeIf { !it.anon }?.name.orEmpty()) }
    var email by rememberSaveable { mutableStateOf("") }; var password by remember { mutableStateOf("") }
    val title = t(if (register) "Register" else "Sign in")
    Page(title, close) { padding ->
        Form(padding) {
            if (register) Field(name, { name = it }, t("Your name"))
            Field(email, { email = it }, t("E-mail"), KeyboardType.Email)
            Field(password, { password = it }, t("Password"), KeyboardType.Password)
            Button({ scope.launch { if (model.account(register, name, email.trim(), password)) done() } }, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = email.isNotBlank() && password.isNotEmpty()) { Text(title) }
        }
    }
}

@Composable private fun Profile(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var account by rememberSaveable { mutableStateOf<Boolean?>(null) } // true: register, false: sign in
    var deleting by rememberSaveable { mutableStateOf(false) }; var password by remember { mutableStateOf("") }
    account?.let { return Account(it, { account = null }, close) }
    Page(t("Profile"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding)) {
            val me = model.me
            if (model.joined) {
                Item({ Text(if (me?.anon == true) t("Anonymous") else me?.name.orEmpty()) }, overlineContent = { Text(t("Your name")) }, leadingContent = { Icon(Icons.Default.Person, null) })
                me?.email?.let { Item({ Text(it) }, overlineContent = { Text(t("E-mail")) }, leadingContent = { Icon(Icons.Default.Email, null) }) }
            } else Item({ Text(t("Join")) }, Modifier.clickable { close(); model.asking = Model.Ask.JOIN }, leadingContent = { Icon(Icons.Default.PersonAdd, null) })
            if (me?.email == null) {
                if (model.joined) Item({ Text(t("Register")) }, Modifier.clickable { account = true }, supportingContent = { Text(t("Without an account you can’t get this profile back.")) }, leadingContent = { Icon(Icons.Default.PersonAdd, null) })
                Item({ Text(t("Sign in")) }, Modifier.clickable { account = false }, leadingContent = { Icon(Icons.AutoMirrored.Filled.Login, null) })
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            Box(Modifier.padding(horizontal = 4.dp)) { TermsLinks() }
            if (model.joined) TextButton({ deleting = true }, Modifier.padding(horizontal = 4.dp), colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(t("Delete my profile")) }
        }
    }
    if (deleting) AlertDialog({ deleting = false }, title = { Text(t("Delete my profile")) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { Text(t("This can’t be undone.")); if (model.me?.email != null) Field(password, { password = it }, t("Password"), KeyboardType.Password) } },
        confirmButton = { TextButton({ deleting = false; scope.launch { if (model.deleteProfile(password)) close() } }) { Text(t("Delete"), color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton({ deleting = false }) { Text(t("Cancel")) } })
}
