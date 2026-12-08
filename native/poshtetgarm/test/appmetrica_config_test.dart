import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:poshtetgarm_hybrid/appmetrica_config.dart';

void main() {
  group('parseAppMetricaApiKey', () {
    test('returns null for null, empty, or whitespace-only values', () {
      expect(parseAppMetricaApiKey(null), isNull);
      expect(parseAppMetricaApiKey(''), isNull);
      expect(parseAppMetricaApiKey('   \t\n  '), isNull);
    });

    test('trims and accepts valid UUID API keys', () {
      const uuid = '11111111-2222-3333-4444-555555555555';
      expect(parseAppMetricaApiKey('  $uuid  '), uuid);
      expect(parseAppMetricaApiKey(uuid.toUpperCase()), uuid.toUpperCase());
    });

    test('rejects non-UUID or unsafe values', () {
      expect(parseAppMetricaApiKey('not-a-uuid'), isNull);
      expect(parseAppMetricaApiKey('11111111-2222-3333-4444-55555555555g'), isNull);
      expect(parseAppMetricaApiKey('11111111-2222-3333-4444-555555555555"'), isNull);
    });
  });

  group('appMetricaStoreFlavor', () {
    test('normalizes bazaar, myket, and direct flavors', () {
      expect(appMetricaStoreFlavor('bazaar'), 'bazaar');
      expect(appMetricaStoreFlavor('MYKET'), 'myket');
      expect(appMetricaStoreFlavor('direct'), 'direct');
      expect(appMetricaStoreFlavor(null), 'direct');
      expect(appMetricaStoreFlavor(''), 'direct');
    });
  });

  group('AppMetricaBuildConfig', () {
    test('stays safely disabled when APPMETRICA_API_KEY is missing or invalid', () {
      final missing = AppMetricaBuildConfig.resolve(flavor: 'bazaar');
      expect(missing.isEnabled, isFalse);
      expect(missing.apiKey, isNull);
      expect(missing.storeFlavor, 'bazaar');

      final invalid = AppMetricaBuildConfig.resolve(
        rawApiKey: 'invalid-key',
        flavor: 'myket',
      );
      expect(invalid.isEnabled, isFalse);
      expect(invalid.storeFlavor, 'myket');
    });

    test('enables AppMetrica when APPMETRICA_API_KEY is a valid UUID', () {
      const uuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
      final enabled = AppMetricaBuildConfig.resolve(
        rawApiKey: ' $uuid ',
        flavor: 'myket',
      );
      expect(enabled.isEnabled, isTrue);
      expect(enabled.apiKey, uuid);
      expect(enabled.storeFlavor, 'myket');
    });
  });

  group('Android AppMetrica wiring', () {
    test('wires Gradle, Application, Manifest, and ProGuard safely without hardcoded keys', () {
      final gradle = File('android/app/build.gradle.kts').readAsStringSync();
      final manifest =
          File('android/app/src/main/AndroidManifest.xml').readAsStringSync();
      final application = File(
        'android/app/src/main/kotlin/ir/poshtetgarm/poshtetgarm_hybrid/PoshtetgarmApplication.kt',
      ).readAsStringSync();
      final proguard = File('android/app/proguard-rules.pro').readAsStringSync();

      expect(gradle, contains('io.appmetrica.analytics:analytics:8.6.0'));
      expect(gradle, contains('APPMETRICA_API_KEY'));
      expect(gradle, contains('buildConfigField("String", "STORE_FLAVOR", "\\"direct\\"")'));
      expect(gradle, contains('buildConfigField("String", "STORE_FLAVOR", "\\"bazaar\\"")'));
      expect(gradle, contains('buildConfigField("String", "STORE_FLAVOR", "\\"myket\\"")'));

      expect(manifest, contains('android:name=".PoshtetgarmApplication"'));

      expect(application, contains('if (apiKey.isEmpty()) return'));
      expect(application, contains('AppMetricaConfig.newConfigBuilder(apiKey)'));
      expect(application, contains('AppMetrica.activate(applicationContext, config)'));
      expect(application, contains('AppMetrica.enableActivityAutoTracking(this)'));
      expect(application, contains('AppMetrica.putAppEnvironmentValue("store", BuildConfig.STORE_FLAVOR)'));

      expect(proguard, contains('-keep class io.appmetrica.analytics.** { *; }'));
    });
  });
}
