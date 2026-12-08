import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:poshtetgarm_hybrid/metrix_config.dart';

void main() {
  group('parseMetrixCredential', () {
    test('returns null for null, empty, or whitespace-only values', () {
      expect(parseMetrixCredential(null), isNull);
      expect(parseMetrixCredential(''), isNull);
      expect(parseMetrixCredential('   \t\n  '), isNull);
    });

    test('trims valid credentials and accepts standard token characters', () {
      expect(parseMetrixCredential('  abc123_def-456  '), 'abc123_def-456');
      expect(parseMetrixCredential('key+part/1=2:3.4'), 'key+part/1=2:3.4');
    });

    test('rejects unsafe XML or whitespace-embedded values', () {
      expect(parseMetrixCredential('bad value'), isNull);
      expect(parseMetrixCredential('bad"quote'), isNull);
      expect(parseMetrixCredential('bad<tag>'), isNull);
      expect(parseMetrixCredential(r'bad$placeholder'), isNull);
    });
  });

  group('metrixStoreNameForFlavor', () {
    test('maps bazaar, myket, and direct flavors', () {
      expect(metrixStoreNameForFlavor('bazaar'), 'Bazaar');
      expect(metrixStoreNameForFlavor('MYKET'), 'Myket');
      expect(metrixStoreNameForFlavor('direct'), 'Direct');
      expect(metrixStoreNameForFlavor(null), 'Direct');
      expect(metrixStoreNameForFlavor(''), 'Direct');
    });
  });

  group('MetrixBuildConfig', () {
    test('stays safely disabled when METRIX_APP_ID or METRIX_API_KEY is missing', () {
      final bothMissing = MetrixBuildConfig.resolve(flavor: 'bazaar');
      expect(bothMissing.isEnabled, isFalse);
      expect(bothMissing.developerMode, isTrue);
      expect(bothMissing.storeName, 'Bazaar');

      final onlyAppId = MetrixBuildConfig.resolve(
        rawAppId: 'app-id-123',
        rawApiKey: '',
        flavor: 'myket',
      );
      expect(onlyAppId.isEnabled, isFalse);
      expect(onlyAppId.developerMode, isTrue);

      final onlyApiKey = MetrixBuildConfig.resolve(
        rawAppId: '   ',
        rawApiKey: 'api-key-456',
        flavor: 'direct',
      );
      expect(onlyApiKey.isEnabled, isFalse);
      expect(onlyApiKey.developerMode, isTrue);
    });

    test('enables Metrix only when both credentials are present and valid', () {
      final enabled = MetrixBuildConfig.resolve(
        rawAppId: '  sample_app_id  ',
        rawApiKey: '  sample_api_key  ',
        flavor: 'myket',
      );
      expect(enabled.isEnabled, isTrue);
      expect(enabled.developerMode, isFalse);
      expect(enabled.appId, 'sample_app_id');
      expect(enabled.apiKey, 'sample_api_key');
      expect(enabled.storeName, 'Myket');
    });
  });

  group('Android Metrix manifest and Gradle wiring', () {
    test('wires placeholders safely without hardcoded credentials', () {
      final gradle = File('android/app/build.gradle.kts').readAsStringSync();
      final manifest =
          File('android/app/src/main/AndroidManifest.xml').readAsStringSync();

      expect(gradle, contains('ir.metrix.attribution:metrix:2.10.0'));
      expect(gradle, contains('ir.metrix.analytics:metrix:2.10.0'));
      expect(gradle, contains('metrixCredential("METRIX_APP_ID")'));
      expect(gradle, contains('metrixCredential("METRIX_API_KEY")'));
      expect(gradle, contains('manifestPlaceholders["metrixEnabled"]'));
      expect(gradle, contains('manifestPlaceholders["metrixStoreName"] = "Direct"'));
      expect(gradle, contains('manifestPlaceholders["metrixStoreName"] = "Bazaar"'));
      expect(gradle, contains('manifestPlaceholders["metrixStoreName"] = "Myket"'));

      expect(
        manifest,
        contains('android:name="ir.metrix.APPLICATION_ID" android:value="\${metrixAppId}"'),
      );
      expect(
        manifest,
        contains('android:name="ir.metrix.API_KEY" android:value="\${metrixApiKey}"'),
      );
      expect(
        manifest,
        contains('android:name="metrix_storeName" android:value="\${metrixStoreName}"'),
      );
      expect(
        manifest,
        contains('android:name="metrix_developer_mode" android:value="\${metrixDeveloperMode}"'),
      );
      expect(
        manifest,
        contains('android:name="ir.metrix.internal.init.Initializer"'),
      );
      expect(manifest, contains('android:enabled="\${metrixEnabled}"'));
    });
  });
}
