package app

import android.annotation.SuppressLint
import android.Manifest
import android.app.*
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.PowerManager
import androidx.core.location.LocationManagerCompat
import core.Fix
import kotlin.math.roundToInt

/**
 * Keeps the walk going with the screen off, and tells the team where somebody is who is available. Runs only between
 * start and finish, or until it is turned off, with a notification that is always visible, so "while using the app" is enough and background location is never asked for.
 */
class Walking : Service(), LocationListener {
    private val model get() = (application as App).model
    private val gps by lazy { getSystemService(LocationManager::class.java) }
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null

    @SuppressLint("MissingPermission", "WakelockTimeout") // released in onDestroy
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "off") { model.launch { stopTelling() }; return START_NOT_STICKY }
        val care = model.care; val walk = care == Model.Care.WALK || care == null; val way = model.way.isNotEmpty()
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("walk", t("Start searching"), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, "walk").setSmallIcon(Icon.createWithResource(this, R.drawable.note)).setContentTitle(if (walk) getString(R.string.app) else t(if (way) "On your way" else "You are available"))
            .setContentText(t(if (walk) "Your walk is recorded even when the screen is off." else if (way) "The team sees where you are, also with the screen off." else "The team sees roughly where you are, also with the screen off.")).setContentIntent(open).setOngoing(true).setCategory(Notification.CATEGORY_NAVIGATION)
        if (!walk && !way) note.addAction(Notification.Action.Builder(null as Icon?, t("Turn off"), PendingIntent.getService(this, 1, Intent(this, Walking::class.java).setAction("off"), PendingIntent.FLAG_IMMUTABLE)).build())
        if (Build.VERSION.SDK_INT >= 31) note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, note.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(1, note.build())
            follow()
        } catch (_: SecurityException) { // the permission was taken away, or the system restarted us in the background
            model.gpsProblem = t("Location access is blocked. Allow it in Settings."); model.serviceEnded()
            if (!model.visible) Watch.ended(this, model)
            stopSelf()
            return START_NOT_STICKY
        }
        // Started again by the system after it had ended us. Some phones go on giving places then, others only when the app is opened.
        if (model.visible) Watch.clear(this) else if (intent == null) { stay(60_000); hands.postDelayed(late, 45_000) }
        Watch.arm(this)
        heard = SystemClock.elapsedRealtime(); hands.removeCallbacks(check); hands.postDelayed(check, 60_000)
        begun = heard
        if (!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) onProviderDisabled(LocationManager.GPS_PROVIDER)
        hold()
        return START_STICKY
    }
    @SuppressLint("MissingPermission")
    private fun follow() {
        val care = model.care; val walk = care == Model.Care.WALK || care == null
        gps.removeUpdates(this)
        val exact = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED; val every = when (care) { Model.Care.WAIT -> 290_000L; Model.Care.WAY -> 5000L; else -> if (model.saving) (model.walk?.mode?.pause ?: 10) * 1000L else 1000L }
        if (walk || exact || Build.VERSION.SDK_INT >= 31) gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, every, 0f, this, Looper.getMainLooper())
        if (!walk && LocationManager.NETWORK_PROVIDER in gps.allProviders) gps.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, maxOf(every, 60_000), 0f, this, Looper.getMainLooper()) // for somebody indoors
    }
    /** Between two positions the phone may sleep when it saves battery. The system wakes it for the next one. */
    @SuppressLint("WakelockTimeout") // released in onDestroy
    private fun hold() {
        awake?.release()
        awake = if ((model.care ?: Model.Care.WALK) == Model.Care.WALK && !model.saving) lock().apply { acquire() } else null
    }
    /** When the phone last gave a place, and when it was last asked again. */
    private var heard = 0L; private var asked = 0L; private var told = false
    private val hands = Handler(Looper.getMainLooper())
    private var begun = 0L
    private val late = Runnable { if (heard == begun && !model.visible) { told = true; Watch.ended(this, model) } }
    private val check = object : Runnable { override fun run() { look(); hands.postDelayed(this, 60_000) } }
    /** Some phones quietly stop the GPS of an app that is not on the screen. Asking anew wakes it, and if not, the person has to know. */
    fun look() {
        if ((model.care ?: Model.Care.WALK) != Model.Care.WALK) return
        val now = SystemClock.elapsedRealtime(); val silent = now - heard
        if (silent > 90_000 && now - asked > 170_000) { asked = now; stay(20_000); listen() }
        if (silent > 5 * 60_000 && !told && !model.visible) { told = true; Watch.say(this, "Nothing is being recorded", "Your phone has not found your position for 5 minutes. Open the app and look.") }
    }
    /** Swiped out of the recent apps. The walk goes on, but on some phones this ends everything. */
    override fun onTaskRemoved(intent: Intent?) { Watch.arm(this, 10_000); super.onTaskRemoved(intent) }
    /** Keeps the phone awake for a moment. */
    fun stay(ms: Long) = lock().acquire(ms)
    /** The battery began or no longer has to last. */
    fun listen() { try { follow(); hold() } catch (_: SecurityException) {} }
    companion object { var now: Walking? = null; private set }
    override fun onCreate() { super.onCreate(); now = this }
    private fun lock() = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "searchtogether:walk")
    override fun onDestroy() { now = null; hands.removeCallbacksAndMessages(null); gps.removeUpdates(this); awake?.release(); awake = null; super.onDestroy() }

    private var exact = 0L
    override fun onLocationChanged(l: Location) {
        heard = SystemClock.elapsedRealtime(); if (told) { told = false; Watch.clear(this) }
        if (l.provider == LocationManager.GPS_PROVIDER) exact = l.time else if (l.time - exact < 3 * 60_000) return // the network only guesses
        if (awake == null) stay(if (model.saving) 1500 else 10_000) // long enough to keep it, or to send it
        if (l.hasAccuracy()) model.fixes.trySend(Fix(l.latitude, l.longitude, l.accuracy.roundToInt().toDouble(), l.time))
    }
    override fun onProviderDisabled(provider: String) { if (provider == LocationManager.GPS_PROVIDER && (model.care != Model.Care.WAIT || !LocationManagerCompat.isLocationEnabled(gps))) model.gpsProblem = t("Location is off on this phone. Turn it on in Settings.") }
    override fun onProviderEnabled(provider: String) { if (provider == LocationManager.GPS_PROVIDER) model.gpsProblem = null }
    @Deprecated("Called by Android 9") override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
}
