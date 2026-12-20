package ir.poshtetgarm.poshtetgarm_hybrid

import android.app.Application
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.cafebazaar.referrersdk.ReferrerClient
import com.cafebazaar.servicebase.state.ClientError
import com.cafebazaar.servicebase.state.ClientStateListener

/**
 * Cafe Bazaar's install referrer (com.github.cafebazaar:referrersdk). A definite answer (a value or none) is
 * delivered on the main thread exactly once; a failed connection is reported as not final so the next launch
 * retries, mirroring the Myket flavor.
 */
fun queryInstallReferrer(context: Context, done: (referrer: String?, final: Boolean) -> Unit) {
    val main = Handler(Looper.getMainLooper())
    var answered = false
    val client = ReferrerClient.getClient(context.applicationContext as Application)
    fun answer(referrer: String?, final: Boolean) {
        main.post {
            if (answered) return@post
            answered = true
            runCatching { client.endConnection() }
            done(referrer, final)
        }
    }
    try {
        client.startConnection(object : ClientStateListener {
            override fun onReady() {
                val value = runCatching { client.getReferrerDetails()?.getReferrer() }.getOrNull()
                answer(value?.takeIf { it.isNotEmpty() }, true)
            }

            override fun onError(error: ClientError) {
                when (error) {
                    // Bazaar missing or incompatible: definite "no referrer", do not ask again this install.
                    ClientError.ERROR_BAZAAR_IS_NOT_INSTALL,
                    ClientError.ERROR_BAZAAR_IS_NOT_COMPATIBLE -> answer(null, true)
                    // Connection problems: temporary, the next launch retries.
                    else -> answer(null, false)
                }
            }
        })
    } catch (_: Exception) {
        answer(null, false)
    }
}
