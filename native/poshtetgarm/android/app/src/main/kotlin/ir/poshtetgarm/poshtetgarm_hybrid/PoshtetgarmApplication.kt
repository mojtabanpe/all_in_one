package ir.poshtetgarm.poshtetgarm_hybrid

import android.app.Application
import io.adtrace.sdk.AdTrace
import io.adtrace.sdk.AdTraceConfig

/**
 * Initializes AdTrace SDK 3.0.1 when ADTRACE_APP_TOKEN is configured at build time.
 * Session tracking is automatic in AdTrace 3.x via SystemLifecycleContentProvider.
 * When the token is empty (local builds or CI before setup), initialization is skipped safely.
 */
class PoshtetgarmApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val appToken = BuildConfig.ADTRACE_APP_TOKEN.trim()
        if (appToken.isEmpty()) return
        runCatching {
            val environment = if (BuildConfig.DEBUG) {
                AdTraceConfig.ENVIRONMENT_SANDBOX
            } else {
                AdTraceConfig.ENVIRONMENT_PRODUCTION
            }
            val config = AdTraceConfig(this, appToken, environment)
            AdTrace.onCreate(config)
        }
    }
}
