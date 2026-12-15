package ir.poshtetgarm.poshtetgarm_hybrid

import android.content.Context

/**
 * Reads the store install referrer once per install (growth roadmap, «Store install attribution»). Each flavor
 * provides `queryInstallReferrer`; a definite answer (a value, none, or unsupported) is remembered so later
 * launches answer `answered=false` without touching the store, while a failed connection is reported as
 * `final=false` and tried again on the next launch. The Dart side tells the two apart so a temporary error
 * never labels the install and never stops the next launch from retrying.
 */
object InstallReferrer {
    private const val PREFS = "install_referrer"
    private const val DONE = "done"

    fun read(context: Context, done: (answered: Boolean, referrer: String?, final: Boolean) -> Unit) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getBoolean(DONE, false)) return done(false, null, true)
        queryInstallReferrer(context.applicationContext) { referrer, final ->
            if (final) prefs.edit().putBoolean(DONE, true).apply()
            done(true, referrer, final)
        }
    }
}
