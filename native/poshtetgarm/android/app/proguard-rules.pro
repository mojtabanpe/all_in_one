# Myket install referrer: keep the AIDL binder interface the SDK binds to.
-keep interface com.myket.installreferrer.** { *; }
-keep class com.myket.installreferrer.** { *; }

# Metrix SDK (https://docs.metrix.ir/fa/technical/android/getting-started)
-keep class ir.metrix.** { *; }
-dontwarn retrofit2.**
-keep class retrofit2.** { *; }
