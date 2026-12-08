# Myket install referrer: keep the AIDL binder interface the SDK binds to.
-keep interface com.myket.installreferrer.** { *; }
-keep class com.myket.installreferrer.** { *; }

# AdTrace SDK (https://github.com/adtrace/adtrace_sdk_android#qs-proguard)
-keep public class io.adtrace.sdk.** { *; }
-keep class com.google.android.gms.common.ConnectionResult {
    int SUCCESS;
}
-keep class com.google.android.gms.ads.identifier.AdvertisingIdClient {
    com.google.android.gms.ads.identifier.AdvertisingIdClient$Info getAdvertisingIdInfo(android.content.Context);
}
-keep class com.google.android.gms.ads.identifier.AdvertisingIdClient$Info {
    java.lang.String getId();
    boolean isLimitAdTrackingEnabled();
}
-keep public class com.android.installreferrer.** { *; }
