import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:poshtetgarm_hybrid/adtrace_config.dart';

void main() {
  group('parseAdtraceAppToken', () {
    test('returns null for null, empty, or whitespace-only values', () {
      expect(parseAdtraceAppToken(null), isNull);
      expect(parseAdtraceAppToken(''), isNull);
      expect(parseAdtraceAppToken('   \t\n  '), isNull);
    });

    test('trims and accepts valid AdTrace app tokens', () {
      expect(parseAdtraceAppToken('  abc123XYZ789  '), 'abc123XYZ789');
      expect(parseAdtraceAppToken('token_123-abc'), 'token_123-abc');
    });

    test('rejects tokens containing whitespace or unsafe characters', () {
      expect(parseAdtraceAppToken('bad token'), isNull);
      expect(parseAdtraceAppToken('bad"quote'), isNull);
      expect(parseAdtraceAppToken(r'bad$token'), isNull);
    });
  });

  group('AdtraceBuildConfig', () {
    test('stays safely disabled when ADTRACE_APP_TOKEN is missing or invalid', () {
      final missing = AdtraceBuildConfig.resolve();
      expect(missing.isEnabled, isFalse);
      expect(missing.appToken, isNull);
      expect(missing.environment, 'production');

      final invalid = AdtraceBuildConfig.resolve(
        rawAppToken: 'invalid token!',
        isDebug: true,
      );
      expect(invalid.isEnabled, isFalse);
      expect(invalid.environment, 'sandbox');
    });

    test('enables AdTrace with production/sandbox environment when token is valid', () {
      final release = AdtraceBuildConfig.resolve(
        rawAppToken: '  sampleToken12  ',
        isDebug: false,
      );
      expect(release.isEnabled, isTrue);
      expect(release.appToken, 'sampleToken12');
      expect(release.environment, 'production');

      final debug = AdtraceBuildConfig.resolve(
        rawAppToken: 'sampleToken12',
        isDebug: true,
      );
      expect(debug.isEnabled, isTrue);
      expect(debug.environment, 'sandbox');
    });
  });

  group('Android AdTrace wiring', () {
    test('wires Gradle, Application, Manifest, and ProGuard safely without hardcoded tokens', () {
      final gradle = File('android/app/build.gradle.kts').readAsStringSync();
      final manifest =
          File('android/app/src/main/AndroidManifest.xml').readAsStringSync();
      final application = File(
        'android/app/src/main/kotlin/ir/poshtetgarm/poshtetgarm_hybrid/PoshtetgarmApplication.kt',
      ).readAsStringSync();
      final proguard = File('android/app/proguard-rules.pro').readAsStringSync();

      expect(gradle, contains('io.adtrace:android-sdk:3.0.1'));
      expect(gradle, contains('com.android.installreferrer:installreferrer:2.2'));
      expect(gradle, contains('com.google.android.gms:play-services-ads-identifier:18.0.0'));
      expect(gradle, contains('com.github.cafebazaar:referrersdk:1.2.0'));
      expect(gradle, contains('io.adtrace:android-sdk-plugin-cafebazaar:3.0.1'));
      expect(gradle, contains('io.adtrace:android-sdk-plugin-myket:3.0.1'));
      expect(gradle, contains('ADTRACE_APP_TOKEN'));

      expect(manifest, contains('android:name=".PoshtetgarmApplication"'));
      expect(manifest, contains('android.permission.ACCESS_NETWORK_STATE'));
      expect(manifest, contains('android.permission.ACCESS_WIFI_STATE'));

      expect(application, contains('if (appToken.isEmpty()) return'));
      expect(application, contains('AdTraceConfig.ENVIRONMENT_SANDBOX'));
      expect(application, contains('AdTraceConfig.ENVIRONMENT_PRODUCTION'));
      expect(application, contains('AdTrace.onCreate(config)'));

      expect(proguard, contains('-keep public class io.adtrace.sdk.** { *; }'));
      expect(proguard, contains('-keep public class com.android.installreferrer.** { *; }'));
    });
  });
}
