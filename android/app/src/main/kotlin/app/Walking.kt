package app

import android.annotation.SuppressLint
import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Looper
import android.os.PowerManager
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
        if (intent?.action == "off") { model.launch { for (id in duty) available(false, id) }; return START_NOT_STICKY }
        val care = model.care; val walk = care == Model.Care.WALK || care == null
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("walk", t("Start searching"), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, "walk").setSmallIcon(Icon.createWithResource(this, R.drawable.note)).setContentTitle(if (walk) getString(R.string.app) else t("You are available"))
            .setContentText(t(if (walk) "Your walk is recorded even when the screen is off." else "The team sees where you are, also with the screen off.")).setContentIntent(open).setOngoing(true).setCategory(Notification.CATEGORY_NAVIGATION)
        if (!walk) note.addAction(Notification.Action.Builder(null as Icon?, t("Turn off"), PendingIntent.getService(this, 1, Intent(this, Walking::class.java).setAction("off"), PendingIntent.FLAG_IMMUTABLE)).build())
        if (Build.VERSION.SDK_INT >= 31) note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, note.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(1, note.build())
            gps.removeUpdates(this)
            gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, when (care) { Model.Care.WAIT -> 60_000L; Model.Care.WAY -> 5000L; else -> 1000L }, 0f, this, Looper.getMainLooper())
            if (!walk && LocationManager.NETWORK_PROVIDER in gps.allProviders) gps.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 60_000, 0f, this, Looper.getMainLooper()) // for somebody waiting indoors
        } catch (_: SecurityException) { // the permission was taken away, or the system restarted us in the background
            model.gpsProblem = t("Location access is blocked. Allow it in Settings.")
            stopSelf()
            return START_NOT_STICKY
        }
        if (!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) onProviderDisabled(LocationManager.GPS_PROVIDER)
        awake?.release()
        awake = if (walk) lock().apply { acquire() } else null
        return START_STICKY
    }
    private fun lock() = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "searchtogether:walk")
    override fun onDestroy() { gps.removeUpdates(this); awake?.release(); awake = null; super.onDestroy() }

    private var exact = 0L
    override fun onLocationChanged(l: Location) {
        if (l.provider == LocationManager.GPS_PROVIDER) exact = l.time else if (l.time - exact < 3 * 60_000) return // the network only guesses
        if (awake == null) lock().acquire(10_000) // long enough to send it
        if (l.hasAccuracy()) model.fixes.trySend(Fix(l.latitude, l.longitude, l.accuracy.roundToInt().toDouble(), l.time))
    }
    override fun onProviderDisabled(provider: String) { if (provider == LocationManager.GPS_PROVIDER) model.gpsProblem = t("Location is off on this phone. Turn it on in Settings.") }
    override fun onProviderEnabled(provider: String) { if (provider == LocationManager.GPS_PROVIDER) model.gpsProblem = null }
    @Deprecated("Called by Android 9") override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
}
