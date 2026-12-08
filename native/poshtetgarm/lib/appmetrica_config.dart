/// Configuration rules shared with `android/app/build.gradle.kts` for optional AppMetrica SDK activation.
///
/// AppMetrica API keys are standard UUIDs (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). When `APPMETRICA_API_KEY`
/// is empty or absent, AppMetrica remains disabled so local builds and CI runs without a key never fail or crash.
final RegExp _appMetricaUuid = RegExp(
  r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
);

/// Sanitizes an `APPMETRICA_API_KEY` value.
///
/// Returns `null` when [raw] is null, blank, or not a valid UUID.
String? parseAppMetricaApiKey(String? raw) {
  final trimmed = raw?.trim() ?? '';
  if (trimmed.isEmpty) return null;
  return _appMetricaUuid.hasMatch(trimmed) ? trimmed : null;
}

/// Normalizes an Android build flavor (`direct`, `bazaar`, `myket`) for AppMetrica's `store` environment tag.
String appMetricaStoreFlavor(String? flavor) {
  switch (flavor?.trim().toLowerCase()) {
    case 'bazaar':
      return 'bazaar';
    case 'myket':
      return 'myket';
    default:
      return 'direct';
  }
}

/// Resolved AppMetrica SDK activation state for a build.
class AppMetricaBuildConfig {
  const AppMetricaBuildConfig({
    required this.apiKey,
    required this.storeFlavor,
  });

  factory AppMetricaBuildConfig.resolve({
    String? rawApiKey,
    String? flavor,
  }) {
    return AppMetricaBuildConfig(
      apiKey: parseAppMetricaApiKey(rawApiKey),
      storeFlavor: appMetricaStoreFlavor(flavor),
    );
  }

  final String? apiKey;
  final String storeFlavor;

  /// True only when `APPMETRICA_API_KEY` is a valid UUID.
  bool get isEnabled => apiKey != null;
}
