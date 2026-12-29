@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
package app

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import android.util.Log
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.CaptureVideo
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Clock
import androidx.media3.effect.Presentation
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import core.isVideo
import java.io.File
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

private const val MOST = 6
private fun chosen(context: Context) = File(context.cacheDir, "chosen").apply { mkdirs(); for (f in listFiles().orEmpty()) if (System.currentTimeMillis() - f.lastModified() > 86_400_000) f.delete() }
private fun isFilm(name: String) = name.endsWith(".mp4")

/** The first minute, small enough for a weak signal. Encoding it again leaves out the place and the device. */
private suspend fun small(context: Context, uri: Uri, to: File, software: Boolean = false): Boolean = suspendCancellableCoroutine { k ->
    val item = MediaItem.Builder().setUri(uri).setClippingConfiguration(MediaItem.ClippingConfiguration.Builder().setEndPositionMs(60_000).build()).build()
    val t = Transformer.Builder(context).setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
        .setEncoderFactory(DefaultEncoderFactory.Builder(context).setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(2_500_000).build()).build())
        .apply { if (software) setAssetLoaderFactory(DefaultAssetLoaderFactory(context, DefaultDecoderFactory.Builder(context).setMediaCodecSelector(MediaCodecSelector.PREFER_SOFTWARE).build(), Clock.DEFAULT, null)) }
        .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) = k.resume(true)
            override fun onError(composition: Composition, result: ExportResult, e: ExportException) { Log.w("Media", "The video could not be made smaller", e); k.resume(false) }
        }).build()
    k.invokeOnCancellation { context.mainExecutor.execute { t.cancel() } }
    runCatching { t.start(EditedMediaItem.Builder(item).setEffects(Effects(emptyList(), listOf(Presentation.createForShortSide(540)))).build(), to.path) }.onFailure { if (k.isActive) k.resume(false) }
}

/** Choosing pictures and videos, or taking them, with what was chosen below. `videos`: nobody who found somebody should wait until one is ready. */
@Composable fun Enclosing(files: List<String>, videos: Boolean, making: MutableIntState, change: (List<String>) -> Unit) {
    val model = LocalModel.current; val context = LocalContext.current; val scope = rememberCoroutineScope()
    val now by rememberUpdatedState(files); val set by rememberUpdatedState(change)
    var working by making // whoever sends the report before that would lose them
    val shot = remember { File(context.cacheDir, "camera/photo.jpg") }; val film = remember { File(context.cacheDir, "camera/film.mp4") }
    fun add(name: String) { if (now.size < MOST) set(now + name) }
    suspend fun take(uri: Uri, isVideo: Boolean) {
        val to = File(chosen(context), "${UUID.randomUUID()}.${if (isVideo) "mp4" else "jpg"}")
        if (!isVideo) { val x = shrink(context, uri); if (x == null) model.toast = t("This picture can’t be opened") else { withContext(Dispatchers.IO) { to.writeBytes(x) }; add(to.name) }; return }
        working++
        try {
            val long = withContext(Dispatchers.IO) { runCatching { MediaMetadataRetriever().run { setDataSource(context, uri); extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLong().also { release() } } }.getOrNull() } ?: 0
            if (long > 61_000) model.toast = t("Only the first minute of the video is sent.")
            // The chip of some phones can't do it. The server wipes the place from a short one as it is.
            val ok = small(context, uri, to) || small(context, uri, to, true) || (long in 1..61_000 && withContext(Dispatchers.IO) { runCatching { context.contentResolver.openInputStream(uri)!!.use { i -> to.outputStream().use(i::copyTo) }; isVideo(to.inputStream().use { it.readNBytes(16) }) }.getOrDefault(false) })
            if (ok && to.length() in 1..40_000_000) add(to.name) else { to.delete(); model.toast = t("This video can’t be used") }
        } finally { working-- }
    }
    val pick = rememberLauncherForActivityResult(PickMultipleVisualMedia(MOST)) { all -> scope.launch { for (u in all.take(MOST - now.size)) take(u, context.contentResolver.getType(u)?.startsWith("video/") == true) } }
    val camera = rememberLauncherForActivityResult(TakePicture()) { if (it) scope.launch { take(Uri.fromFile(shot), false); shot.delete() } }
    val filming = rememberLauncherForActivityResult(object : CaptureVideo() { override fun createIntent(context: Context, input: Uri): Intent = super.createIntent(context, input).putExtra(MediaStore.EXTRA_DURATION_LIMIT, 60) }) {
        if (film.length() > 0) scope.launch { take(Uri.fromFile(film), true); film.delete() }
    }
    fun open(f: File, go: (Uri) -> Unit) { f.parentFile!!.mkdirs(); runCatching { go(FileProvider.getUriForFile(context, context.packageName + ".files", f)) } }
    if (files.size < MOST) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilledTonalButton({ pick.launch(PickVisualMediaRequest(if (videos) PickVisualMedia.ImageAndVideo else PickVisualMedia.ImageOnly)) }) { Icon(Icons.Default.Image, null); Spacer(Modifier.width(8.dp)); Text(t(if (videos) "Add photos or videos" else "Add a photo")) }
        if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            FilledTonalButton({ open(shot) { camera.launch(it) } }) { Icon(Icons.Default.PhotoCamera, null); Spacer(Modifier.width(8.dp)); Text(t("Camera")) }
            if (videos) FilledTonalButton({ open(film) { filming.launch(it) } }) { Icon(Icons.Default.Videocam, null); Spacer(Modifier.width(8.dp)); Text(t("Video")) }
        }
    }
    if (working > 0) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) { CircularProgressIndicator(Modifier.size(24.dp)); Text(t("Preparing the video…")) }
    if (files.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
        for (name in files) key(name) {
            val image by produceState<Bitmap?>(null, name) { value = withContext(Dispatchers.IO) { runCatching {
                val f = File(chosen(context), name)
                if (isFilm(name)) MediaMetadataRetriever().run { setDataSource(f.path); getFrameAtTime(0).also { release() } } else BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = 4 })
            }.getOrNull() } }
            Box(Modifier.size(88.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
                image?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                if (isFilm(name)) Icon(Icons.Default.PlayArrow, null, Modifier.align(Alignment.Center).background(Color.Black.copy(alpha = 0.6f), CircleShape).padding(4.dp).size(24.dp), Color.White)
                FilledIconButton({ change(files - name) }, Modifier.align(Alignment.TopEnd).padding(2.dp).size(32.dp), colors = IconButtonDefaults.filledIconButtonColors(Color.Black.copy(alpha = 0.6f), Color.White)) { Icon(Icons.Default.Close, t("Remove"), Modifier.size(18.dp)) }
            }
        }
    }
}
/** The files behind the names that [Enclosing] gave. */
fun enclosed(context: Context, names: List<String>) = names.map { File(chosen(context), it) }.filter { it.isFile }

/** What came with a report: pictures, and videos that open when they are touched. */
@Composable fun Enclosures(names: List<String>, height: androidx.compose.ui.unit.Dp = 240.dp) {
    val model = LocalModel.current; var play by rememberSaveable { mutableStateOf<String?>(null) }
    if (names.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (f in names) if (isFilm(f)) FilledTonalButton({ play = f }, Modifier.fillMaxWidth().heightIn(min = 56.dp)) { Icon(Icons.Default.PlayArrow, null); Spacer(Modifier.width(8.dp)); Text(t("Video")) } else Photo(f, height)
    }
    play?.let { f ->
        Dialog({ play = null }, DialogProperties(usePlatformDefaultWidth = false)) {
            Box(Modifier.fillMaxSize().background(Color.Black), Alignment.Center) {
                var wait by remember { mutableStateOf(true) }
                AndroidView({ c -> VideoView(c).apply {
                    setMediaController(MediaController(c).also { it.setAnchorView(this) })
                    setOnPreparedListener { wait = false; start() }
                    setOnErrorListener { _, _, _ -> model.toast = t("Can’t reach the server"); play = null; true }
                    setVideoURI(Uri.parse(model.server.url("/photos/$f")))
                } }, Modifier.fillMaxWidth(), onRelease = { it.stopPlayback() })
                if (wait) CircularProgressIndicator(color = Color.White)
                IconButton({ play = null }, Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(8.dp)) { Icon(Icons.Default.Close, t("Close"), tint = Color.White) }
            }
        }
    }
}
