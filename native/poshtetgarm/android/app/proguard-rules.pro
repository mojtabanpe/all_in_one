# Myket install referrer: keep the AIDL binder interface the SDK binds to.
-keep interface com.myket.installreferrer.** { *; }
-keep class com.myket.installreferrer.** { *; }

# AppMetrica SDK (reinforces consumer rules bundled in io.appmetrica.analytics:analytics).
-keep class io.appmetrica.analytics.** { *; }
