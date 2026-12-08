/// Configuration rules shared with `android/app/build.gradle.kts` for optional AdTrace SDK initialization.
///
/// When `ADTRACE_APP_TOKEN` is empty or absent, AdTrace stays disabled so local builds and CI runs
/// without a token never fail or crash on startup.
final RegExp _adtraceTokenChars = RegExp(r'^[A-Za-z0-9_-]+$');

/// Sanitizes an `ADTRACE_APP_TOKEN` value.
///
/// Returns `null` when [raw] is null, blank, or contains unsafe characters.
String? parseAdtraceAppToken(String? raw) {
  final trimmed = raw?.trim() ?? '';
  if (trimmed.isEmpty) return null;
  return _adtraceTokenChars.hasMatch(trimmed) ? trimmed : null;
}

/// Resolved AdTrace SDK activation state for a build.
class AdtraceBuildConfig {
  const AdtraceBuildConfig({
    required this.appToken,
    required this.environment,
  });

  factory AdtraceBuildConfig.resolve({
    String? rawAppToken,
    bool isDebug = false,
  }) {
    return AdtraceBuildConfig(
      appToken: parseAdtraceAppToken(rawAppToken),
      environment: isDebug ? 'sandbox' : 'production',
    );
  }

  final String? appToken;
  final String environment;

  /// True only when `ADTRACE_APP_TOKEN` is non-empty and valid.
  bool get isEnabled => appToken != null;
}
