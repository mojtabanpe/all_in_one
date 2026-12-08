/// Configuration rules shared with `android/app/build.gradle.kts` for optional Metrix SDK initialization.
///
/// Metrix Android SDK 2.10.0 (`ir.metrix:core`) reads both `ir.metrix.APPLICATION_ID` (`METRIX_APP_ID`) and
/// `ir.metrix.API_KEY` (`METRIX_API_KEY`). When either is absent or invalid, Metrix must stay disabled so
/// local builds and CI runs without keys never fail or crash on startup.
final RegExp _allowedMetrixChars = RegExp(r'^[A-Za-z0-9._:+/=-]+$');

/// Sanitizes a Metrix credential value (`METRIX_APP_ID` or `METRIX_API_KEY`).
///
/// Returns `null` when [raw] is null, blank, or contains characters unsafe for Android manifest placeholders.
String? parseMetrixCredential(String? raw) {
  final trimmed = raw?.trim() ?? '';
  if (trimmed.isEmpty) return null;
  if (!_allowedMetrixChars.hasMatch(trimmed)) return null;
  return trimmed;
}

/// Maps an Android build flavor (`direct`, `bazaar`, `myket`) to the `metrix_storeName` manifest value.
String metrixStoreNameForFlavor(String? flavor) {
  switch (flavor?.trim().toLowerCase()) {
    case 'bazaar':
      return 'Bazaar';
    case 'myket':
      return 'Myket';
    default:
      return 'Direct';
  }
}

/// Resolved Metrix SDK activation state for a build.
class MetrixBuildConfig {
  const MetrixBuildConfig({
    required this.appId,
    required this.apiKey,
    required this.storeName,
  });

  factory MetrixBuildConfig.resolve({
    String? rawAppId,
    String? rawApiKey,
    String? flavor,
  }) {
    return MetrixBuildConfig(
      appId: parseMetrixCredential(rawAppId),
      apiKey: parseMetrixCredential(rawApiKey),
      storeName: metrixStoreNameForFlavor(flavor),
    );
  }

  final String? appId;
  final String? apiKey;
  final String storeName;

  /// True only when both `METRIX_APP_ID` and `METRIX_API_KEY` are present and valid.
  bool get isEnabled => appId != null && apiKey != null;

  /// Mirrors `metrix_developer_mode`: true whenever Metrix is not configured.
  bool get developerMode => !isEnabled;
}
