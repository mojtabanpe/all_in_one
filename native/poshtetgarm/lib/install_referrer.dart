import 'dart:async';

import 'package:flutter/services.dart';

import 'store_billing.dart';

/// Store install handoff (growth roadmap, «Store install attribution»): the landing page puts only the random
/// growth visitor ID into the Myket link (`referrer=vid=<id>`). On the first launch the store build reads the raw
/// referrer once and opens the app with `?aio_vid=<id>` (so an in-app signup inherits the web visit's source) or,
/// in the Myket flavor, with `utm_source=myket&utm_medium=store` plus a cleaned `utm_campaign` when the referrer
/// carries one (so a store install is no longer reported as «no source»). The raw referrer is never logged or
/// forwarded, only the cleaned campaign name crosses (directive 78).
const _channel = MethodChannel('ir.poshtetgarm.hybrid/install');
const _myketInstall = {'utm_source': 'myket', 'utm_medium': 'store'};
final _uuid = RegExp(
  r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  caseSensitive: false,
);

/// The visitor ID in a store referrer, or null for anything else.
String? visitorFromReferrer(String? referrer) {
  if (referrer == null || !referrer.startsWith('vid=')) return null;
  final id = referrer.substring(4);
  return _uuid.hasMatch(id) ? id.toLowerCase() : null;
}

/// The campaign name a Myket referrer carries: a `utm_*` string contributes only its `utm_campaign`, any other
/// value is the campaign name itself. Null when it does not fit `campaignValue` (1..200 chars, no control chars).
String? campaignFromReferrer(String referrer) {
  var value = referrer;
  if (value.startsWith('utm_')) {
    value = Uri.splitQueryString(value)['utm_campaign'] ?? '';
  }
  if (value.isEmpty || value.length > 200) return null;
  if (value.codeUnits.any((code) => code < 32 || code == 127)) return null;
  return value;
}

/// The query parameters the first launch of a store install adds. A valid `vid=` keeps the web handoff in every
/// store flavor; only the Myket flavor tags the store itself (`utm_source=myket&utm_medium=store`).
Map<String, String> installReferrerParams(String? store, String? referrer) {
  final id = visitorFromReferrer(referrer);
  if (id != null) return {'aio_vid': id};
  if (store != 'myket') return const {};
  final campaign = referrer == null ? null : campaignFromReferrer(referrer);
  return campaign == null
      ? _myketInstall
      : {..._myketInstall, 'utm_campaign': campaign};
}

Uri withVisitor(Uri url, String? visitorId) => visitorId == null
    ? url
    : url.replace(
        queryParameters: {...url.queryParameters, 'aio_vid': visitorId},
      );

Uri withInstallParams(Uri url, Map<String, String> params) => params.isEmpty
    ? url
    : url.replace(queryParameters: {...url.queryParameters, ...params});

/// Applies the native channel's answer to the start URL. The native side answers only once per install
/// (`answered=false` on later launches) and reports a temporary store error as `final=false` so the next launch
/// retries: neither may add parameters.
Uri applyInstallAnswer(Uri url, String? store, Map<dynamic, dynamic>? result) {
  if (result?['answered'] != true || result?['final'] != true) return url;
  final referrer = result?['referrer'] as String?;
  return withInstallParams(url, installReferrerParams(store, referrer));
}

/// The first page to open. A missing or failed channel answer opens [url] as is, so attribution never delays
/// or blocks opening the app.
Future<Uri> installStartUrl(Uri url) async {
  if (buildStore == null) return url;
  try {
    final result = await _channel
        .invokeMethod<Map<dynamic, dynamic>>('referrer')
        .timeout(const Duration(seconds: 3));
    return applyInstallAnswer(url, buildStore, result);
  } catch (_) {
    return url; // Attribution never delays or blocks opening the app.
  }
}
