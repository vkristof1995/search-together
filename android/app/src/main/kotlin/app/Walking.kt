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
 * Keeps the walk going with the screen off. Runs only between start and finish, with a notification that is always
 * visible, so "while using the app" is enough and background location is never asked for.
 */
class Walking : Service(), LocationListener {
    private val model get() = (application as App).model
    private val gps by lazy { getSystemService(LocationManager::class.java) }
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null

    @SuppressLint("MissingPermission", "WakelockTimeout") // released in onDestroy
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("walk", t("Start searching"), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, "walk").setSmallIcon(Icon.createWithResource(this, R.drawable.note)).setContentTitle(getString(R.string.app))
            .setContentText(t("Your walk is recorded even when the screen is off.")).setContentIntent(open).setOngoing(true).setCategory(Notification.CATEGORY_NAVIGATION)
        if (Build.VERSION.SDK_INT >= 31) note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, note.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(1, note.build())
            gps.removeUpdates(this)
            gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0f, this, Looper.getMainLooper())
        } catch (_: SecurityException) { // the permission was taken away, or the system restarted us in the background
            model.gpsProblem = t("Location access is blocked. Allow it in Settings.")
            stopSelf()
            return START_NOT_STICKY
        }
        if (!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) onProviderDisabled(LocationManager.GPS_PROVIDER)
        if (awake == null) awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "searchtogether:walk").apply { acquire() }
        return START_STICKY
    }
    override fun onDestroy() { gps.removeUpdates(this); awake?.release(); awake = null; super.onDestroy() }

    override fun onLocationChanged(l: Location) {
        if (l.hasAccuracy()) model.fixes.trySend(Fix(l.latitude, l.longitude, l.accuracy.roundToInt().toDouble(), l.time))
    }
    override fun onProviderDisabled(provider: String) { model.gpsProblem = t("Location is off on this phone. Turn it on in Settings.") }
    override fun onProviderEnabled(provider: String) { model.gpsProblem = null }
    @Deprecated("Called by Android 9") override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
}
