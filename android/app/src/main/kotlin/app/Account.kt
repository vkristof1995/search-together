package app

import android.content.ClipboardManager
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import core.decode
import core.post
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.put

/** Who somebody is: joining, signing in, and everything about the profile. */

@Composable private fun TermsLinks() {
    val model = LocalModel.current; val go = starter()
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((label, path) in listOf("Terms of use" to "/terms", "Privacy notice" to "/privacy")) TextButton({ go(web(model.server.url(path))) }) { Text(t(label)) }
    }
}

@Composable fun Join(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf("") }; var phone by rememberSaveable { mutableStateOf("") }
    var anonymous by rememberSaveable { mutableStateOf(false) }; var accepted by rememberSaveable { mutableStateOf(false) }
    var signIn by rememberSaveable { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    if (signIn) return Account(false, { signIn = false }, close)
    val ready = accepted && (anonymous || name.isNotBlank())
    Page(t("Join"), close, hero = true, bottom = { // above the keyboard too
        Box(Modifier.windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(horizontal = 16.dp, vertical = 8.dp)) {
            Big(t("Join"), ready, busy = busy) { scope.launch { busy = true; if (model.join(name, anonymous, phone)) close(); busy = false } }
        }
    }) { padding ->
        Form(padding) {
            Hero(t("Help with the search"), t("No account needed. Say who you are, and you can start."))
            Toggle(t("Anonymously"), anonymous) { anonymous = it }
            if (!anonymous) Field(name, { name = it }, t("Your name"), icon = Icons.Outlined.Person)
            Toggle(t("I accept the terms and the privacy notice"), accepted) { accepted = it }
            TermsLinks()
            if (!ready) Hint(t("Write your name or choose anonymous, and accept the terms."))
            Field(phone, { phone = it }, t("Phone number"), KeyboardType.Phone, hint = t("Only the team of this search can see it, to reach you in an emergency."), icon = Icons.Outlined.Phone)
            TextButton({ signIn = true }, Modifier.fillMaxWidth()) { Text(t("I already have an account")) }
        }
    }
}

@Composable fun Terms(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    AlertDialog(close, title = { Text(t("Terms and privacy")) }, text = { Column { Text(t("They have changed. Please read them before you go on.")); TermsLinks() } },
        confirmButton = { TextButton({ scope.launch { if (model.acceptTerms()) close() } }) { Text(t("I accept the terms and the privacy notice")) } },
        dismissButton = { TextButton(close) { Text(t("Cancel")) } })
}

@Composable fun Account(new: Boolean, close: () -> Unit, done: () -> Unit, note: String? = null, police: Boolean = false) {
    var register by rememberSaveable { mutableStateOf(new) }; var accepted by rememberSaveable { mutableStateOf(false) }
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(model.me?.takeIf { !it.anon }?.name.orEmpty()) }
    var email by rememberSaveable { mutableStateOf("") }; var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Page(t(if (register) "Register" else "Sign in"), close, hero = true) { padding ->
        Form(padding) {
            if (police) { Emergency(); Hint(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) }
            Hero(t(if (register) "Create an account" else "Welcome back"), if (!register) t("Sign in to go on where you left off.") else note ?: t("With an account you can start a search and use all your devices."))
            if (register) Field(name, { name = it }, t("Your name"), icon = Icons.Outlined.Person)
            Field(email, { email = it }, t("E-mail"), KeyboardType.Email, icon = Icons.Outlined.Email)
            Field(password, { password = it }, t("Password"), KeyboardType.Password, hint = if (register) t("At least 10 characters. A few random words are easy to remember.") else null)
            val agree = register && !model.joined // who has joined already accepted them
            if (agree) { Toggle(t("I accept the terms and the privacy notice"), accepted) { accepted = it }; TermsLinks() }
            Big(t(if (register) "Register" else "Sign in"), (!agree || accepted) && email.isNotBlank() && password.isNotEmpty(), busy = busy) { scope.launch { busy = true; if (model.account(register, name, email.trim(), password)) done(); busy = false } }
            if (register) TextButton({ register = false }, Modifier.fillMaxWidth()) { Text(t("I already have an account")) }
            if (!register && model.mail) TextButton({ model.launch { if (attempt { server.post("/api/forgot") { put("email", email.trim()) } }) toast = t("If this address has an account, a link is on its way. It works for an hour.") } }, Modifier.fillMaxWidth(), enabled = email.isNotBlank()) { Text(t("Forgotten password")) }
        }
    }
}

@Composable fun Profile(close: () -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val save = saver("application/json")
    var page by rememberSaveable { mutableStateOf<String?>(null) }; var password by remember { mutableStateOf("") }
    val back = { page = null }
    when (page) {
        "register" -> return Account(true, back, close)
        "signin" -> return Account(false, back, close)
        "me" -> return EditMe(back)
        "password", "email" -> return Secret(page!!) { page = "account" }
        "devices" -> return Devices { page = "account" }
        "link" -> return DeviceLink { page = "account" }
        "operators" -> return Operators(back)
        "notifications" -> return Notifications(back)
        "guide" -> return Guide(false, back)
        "improve" -> return Improve(back)
    }
    // What one needs about the account itself a few times a year: signing in and out, and one's data.
    if (page == "account" || page == "delete") Page(t("Account"), back) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(16.dp, 8.dp, 16.dp, 24.dp), Arrangement.spacedBy(14.dp)) {
            model.me?.email?.let { mail -> Panel {
                Go(mail, Icons.Default.Email, t("Change e-mail address")) { page = "email" }
                Go(t("Change password"), Icons.Default.Password) { page = "password" }
                Go(t("Signed-in devices"), Icons.Default.Devices) { page = "devices" }
                Go(t("Use on another device"), Icons.Default.QrCode) { page = "link" }
                Go(t("Sign out"), Icons.AutoMirrored.Filled.Logout) { model.launch { signOut() }; close() }
            } }
            Panel {
                Go(t("Download my data"), Icons.Default.Download) { save("/api/me/data", "my-data.json") }
                Go(t("Delete my profile"), Icons.Default.Delete, danger = true) { password = ""; page = "delete" }
            }
        }
    }
    else Page(t("Profile"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(16.dp, 8.dp, 16.dp, 24.dp), Arrangement.spacedBy(14.dp)) {
            val me = model.me; val account = me?.email != null
            if (model.joined) Panel { Item({ Text(if (me?.anon == true) t("Anonymous") else me?.name.orEmpty(), style = MaterialTheme.typography.titleLarge) }, Modifier.clickable { page = "me" }, supportingContent = { Text(t("Edit profile")) }, leadingContent = { Face(me?.avatar?.takeIf { !me.anon }, 64.dp) }) }
            else Column(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(16.dp)) {
                Hero(t("Help with the search"), t("No account needed. Say who you are, and you can start."))
                Big(t("Join")) { close(); model.asking = Model.Ask.JOIN }
            }
            // Until it is confirmed, a forgotten password can't be replaced.
            if (account && !me.verified && model.mail) Panel { Go(t("Send the link again"), Icons.Default.MarkEmailUnread, t("Your e-mail address is not confirmed yet.")) { model.launch { if (attempt { server.post("/api/me/verify") }) toast = t("Sent. Check your e-mail.") } } }
            if (!account) Panel {
                if (model.joined) Go(t("Register"), Icons.Default.PersonAdd, t("Without an account you can’t get this profile back.")) { page = "register" }
                Go(t(if (model.joined) "Sign in" else "I already have an account"), Icons.AutoMirrored.Filled.Login) { page = "signin" }
            }
            Panel {
                if (model.joined) Go(t("Notifications"), Icons.Default.Notifications) { page = "notifications" }
                if (model.joined) Go(t("Account"), Icons.Default.AccountCircle) { page = "account" }
                Go(t("How it works"), Icons.AutoMirrored.Filled.Help) { page = "guide" }
                if (Telemetry.offered) Go(t("Help improve the app"), Icons.Default.MonitorHeart) { page = "improve" }
                if (me?.admin == true) Go(t("Operators"), Icons.Default.AdminPanelSettings) { page = "operators" }
            }
            Panel {
                Go(t("I have an invitation"), Icons.Default.ContentPaste, t("Copy the link you received, then paste it here.")) {
                    val text = context.getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                    if (model.use(text)) close() else model.toast = t("This is not an invitation link.")
                }
            }
            TermsLinks()
        }
    }
    val keep = { page = "account" }
    if (page == "delete") AlertDialog(keep, title = { Text(t("Delete my profile")) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { Text(t("This can’t be undone.")); if (model.me?.email != null) Field(password, { password = it }, t("Password"), KeyboardType.Password) } },
        confirmButton = { TextButton({ back(); model.launch { if (deleteProfile(password)) close() } }) { Text(t("Delete"), color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(keep) { Text(t("Cancel")) } })
}

@Composable private fun EditMe(close: () -> Unit) {
    val model = LocalModel.current; val me = model.me
    var name by rememberSaveable { mutableStateOf(me?.name.orEmpty()) }; var phone by rememberSaveable { mutableStateOf(me?.phone.orEmpty()) }
    var anon by rememberSaveable { mutableStateOf(me?.anon == true) }; var photo by rememberPhoto()
    FormPage(t("Profile"), t("Save"), close, anon || name.isNotBlank(), {
        var avatar = me?.avatar
        (photo == null || anon || model.attempt { avatar = model.upload(photo!!) }) && model.update("/api/me") { put("name", name); put("anon", anon); put("phone", phone); put("avatar", avatar) }
    }) {
        Toggle(t("Anonymously"), anon, t("Nobody can see your name, not even the team. Your location is still on the map while you search. You can switch any time, and it applies to your earlier posts too.")) { anon = it }
        if (!anon) { PhotoField(t(if (me?.avatar == null) "Profile picture" else "Change picture"), me?.avatar, photo) { photo = it }; Field(name, { name = it }, t("Your name")) }
        Field(phone, { phone = it }, t("Phone number"), KeyboardType.Phone, hint = t("Only the team of this search can see it, to reach you in an emergency."))
    }
}

/** kind: password, email or reset (a new password from a link). */
@Composable fun Secret(kind: String, close: () -> Unit) {
    val model = LocalModel.current
    var email by rememberSaveable { mutableStateOf("") }; var old by remember { mutableStateOf("") }; var new by remember { mutableStateOf("") }
    val title = when (kind) { "password" -> "Change password"; "email" -> "Change e-mail address"; else -> "New password" }
    FormPage(t(title), t("Save"), close, hero = true, submit = {
        when (kind) {
            "password" -> model.attempt { model.server.post("/api/me/password") { put("old", old); put("password", new) } }
            "email" -> model.update("/api/me/email") { put("email", email.trim()); put("password", old) }
            else -> model.attempt { model.server.post("/api/links/${model.reset}") { put("password", new) } }.also { if (it) model.refresh() }
        }
    }) {
        Hero(t(title), t(when (kind) { "email" -> "You will sign in with the new address."; else -> "All your other devices will be signed out." }), when (kind) { "email" -> Icons.Outlined.Email; "key" -> Icons.Outlined.Key; else -> Icons.Outlined.Lock })
        if (kind == "email") Field(email, { email = it }, t("New e-mail address"), KeyboardType.Email, icon = Icons.Outlined.Email)
        if (kind != "reset") Field(old, { old = it }, t(when (kind) { "password" -> "Current password"; else -> "Password" }), KeyboardType.Password)
        if (kind == "password" || kind == "reset") Field(new, { new = it }, t("New password"), KeyboardType.Password, hint = t("At least 10 characters. A few random words are easy to remember."))
    }
}

@Serializable private data class Device(val id: Long, val device: String? = null, val last_t: Double? = null, val current: Boolean = false)
@Composable private fun Devices(close: () -> Unit) {
    val model = LocalModel.current; var list by remember { mutableStateOf(emptyList<Device>()) }
    suspend fun load() { model.attempt { list = model.get("/api/me/devices") } }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { load() }
    Page(t("Signed-in devices"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding)) {
            for (d in list) Item({ Text(d.device?.ifEmpty { null } ?: t("Unknown device")) }, supportingContent = { Text(if (d.current) t("this device") else t("last used {when}", "when" to time(d.last_t ?: 0.0))) },
                trailingContent = { if (!d.current) OutlinedButton({ scope.launch { model.attempt { model.server.post("/api/me/devices/${d.id}", "DELETE") }; load() } }) { Text(t("Sign out")) } })
        }
    }
}

@Serializable private data class Code(val code: String)
@Composable private fun DeviceLink(close: () -> Unit) {
    val model = LocalModel.current; var url by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { model.attempt { url = model.server.url("/join/" + decode<Code>(model.server.post("/api/me/link")).code) } }
    Page(t("Use on another device"), close) { padding ->
        Form(padding) {
            Text(t("Scan it with the other phone, or open the link there. Works once, for 15 minutes. Don’t give it to anyone: they could act in your name."))
            url?.let { QR(it); CopyLink(it) }
        }
    }
}

@Serializable private data class Operator(val id: String, val name: String, val avatar: String? = null, val mine: Boolean = false)
/** Who runs the whole site. */
@Composable private fun Operators(close: () -> Unit) {
    val model = LocalModel.current; val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf(emptyList<Operator>()) }; var url by remember { mutableStateOf<String?>(null) }; var removing by remember { mutableStateOf<Operator?>(null) }
    suspend fun load() { model.attempt { list = model.get("/api/operators") } }
    LaunchedEffect(Unit) { load() }
    Page(t("Operators"), close) { padding ->
        Column(Modifier.verticalScroll(rememberScrollState()).padding(padding).padding(bottom = 16.dp)) {
            Text(t("They can see and change every search, including phone numbers. Only invite people you trust completely."), Modifier.padding(16.dp))
            for (o in list) Item({ Text(who(o.name)) }, leadingContent = { Face(o.avatar, 40.dp) }, trailingContent = { if (!o.mine) OutlinedButton({ removing = o }) { Text(t("Remove")) } })
            val link = url
            if (link == null) Go(t("Invite an operator"), Icons.Default.PersonAdd) { scope.launch { model.attempt { url = model.server.url("/join/" + decode<Code>(model.server.post("/api/operators")).code) } } }
            else { Text(t("Send it only to the person you mean. Works once, for 24 hours. They will need an account."), Modifier.padding(16.dp)); QR(link); CopyLink(link) }
        }
    }
    removing?.let { o -> Confirm(t("Remove this operator?"), t("They keep their account and their role in single searches."), t("Remove"), true, { removing = null }) { scope.launch { model.attempt { model.server.post("/api/operators/${o.id}", "DELETE") }; load() } } }
}
