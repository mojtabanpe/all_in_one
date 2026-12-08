package ir.poshtetgarm.poshtetgarm_hybrid

import android.app.Application
import io.appmetrica.analytics.AppMetrica
import io.appmetrica.analytics.AppMetricaConfig

/**
 * Initializes AppMetrica when APPMETRICA_API_KEY is configured at build time.
 * When the key is empty (local builds or CI before setup), initialization is skipped safely.
 */
class PoshtetgarmApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val apiKey = BuildConfig.APPMETRICA_API_KEY.trim()
        if (apiKey.isEmpty()) return
        runCatching {
            val config = AppMetricaConfig.newConfigBuilder(apiKey)
                .withLocationTracking(false)
                .build()
            AppMetrica.activate(applicationContext, config)
            AppMetrica.enableActivityAutoTracking(this)
            AppMetrica.putAppEnvironmentValue("store", BuildConfig.STORE_FLAVOR)
        }
    }
}
