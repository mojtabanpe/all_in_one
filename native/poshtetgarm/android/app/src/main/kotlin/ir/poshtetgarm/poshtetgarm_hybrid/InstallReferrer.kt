package ir.poshtetgarm.poshtetgarm_hybrid

import android.content.Context

/**
 * Reads the store install referrer once per install (growth roadmap, «Store install attribution»). Each flavor
 * provides `queryInstallReferrer`; a definite answer (a value, none, or unsupported) is reported once so later
 * launches answer `answered=false` without touching the store, while a failed connection is reported as
 * `final=false` and tried again on the next launch. The install is marked done only when the Dart side calls
 * [ack] after it actually received and applied the answer, so a Dart-side timeout never loses the label: the
 * next launch simply asks again.
 */
object InstallReferrer {
    private const val PREFS = "install_referrer"
    private const val DONE = "done"

    fun read(context: Context, done: (answered: Boolean, referrer: String?, final: Boolean) -> Unit) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getBoolean(DONE, false)) return done(false, null, true)
        queryInstallReferrer(context.applicationContext) { referrer, final ->
            done(true, referrer, final)
        }
    }

    /** Marks the install as read; called by the Dart side only after it applied a definite answer. */
    fun ack(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putBoolean(DONE, true).apply()
    }
}
