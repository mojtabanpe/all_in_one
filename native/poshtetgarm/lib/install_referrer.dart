import 'dart:async';

import 'package:flutter/services.dart';

import 'store_billing.dart';

/// Store install handoff (growth roadmap, «Store install attribution»): the landing page puts only the random
/// growth visitor ID into the store links (`referrer=vid=<id>`). On the first launch the store build reads the raw
/// referrer once and opens the app with `?aio_vid=<id>` (so an in-app signup inherits the web visit's source) or,
/// in the bazaar/myket flavors, with `utm_source=<store>&utm_medium=store` plus a cleaned `utm_campaign` when the
/// referrer carries one (so a store install is no longer reported as «no source»). The raw referrer is never
/// logged or forwarded, only the cleaned campaign name crosses (directive 78).
const _channel = MethodChannel('ir.poshtetgarm.hybrid/install');

/// The store flavors whose installs are tagged: `utm_source=<store>&utm_medium=store`.
const _storeFlavors = {'bazaar', 'myket'};

/// The install tag of a store flavor: `utm_source=<store>&utm_medium=store`.
Map<String, String> _storeInstall(String store) => {
      'utm_source': store,
      'utm_medium': 'store',
    };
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

/// The `key` parameter of a query-structured value, parsed pair by pair: one malformed percent escape drops
/// only its own pair, and an undecodable campaign value drops only the campaign (never the whole value).
String? _queryParam(String query, String key) {
  for (final pair in query.split('&')) {
    final eq = pair.indexOf('=');
    final String name;
    try {
      name = Uri.decodeQueryComponent(eq < 0 ? pair : pair.substring(0, eq));
    } catch (_) {
      continue;
    }
    if (name != key) continue;
    try {
      return Uri.decodeQueryComponent(eq < 0 ? '' : pair.substring(eq + 1));
    } catch (_) {
      return null;
    }
  }
  return null;
}

/// The campaign name a Myket referrer carries: a value with query structure (`=` or `&`) contributes only its
/// `utm_campaign`, wherever it sits; a plain name (no `=` or `&`) is the campaign itself. Null when it does
/// not fit `campaignValue` (1..200 chars, no control chars).
String? campaignFromReferrer(String referrer) {
  var value = referrer;
  if (value.contains('=') || value.contains('&')) {
    value = _queryParam(value, 'utm_campaign') ?? '';
  }
  if (value.isEmpty || value.length > 200) return null;
  if (value.codeUnits.any((code) => code < 32 || code == 127)) return null;
  return value;
}

/// The query parameters the first launch of a store install adds. A valid `vid=` keeps the web handoff in every
/// store flavor; the bazaar and myket flavors also tag the store itself
/// (`utm_source=bazaar|myket&utm_medium=store`).
Map<String, String> installReferrerParams(String? store, String? referrer) {
  final id = visitorFromReferrer(referrer);
  if (id != null) return {'aio_vid': id};
  if (store == null || !_storeFlavors.contains(store)) return const {};
  final install = _storeInstall(store);
  final campaign = referrer == null ? null : campaignFromReferrer(referrer);
  return campaign == null ? install : {...install, 'utm_campaign': campaign};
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

/// Whether the native answer is definite and was applied, so the install can be marked done ([_ackMethod]).
bool _isDefiniteAnswer(Map<dynamic, dynamic>? result) =>
    result?['answered'] == true && result?['final'] == true;

const _ackMethod = 'ack';

/// The first page to open. A missing or failed channel answer opens [url] as is, so attribution never delays
/// or blocks opening the app. A definite answer is acknowledged ([_ackMethod]) only after it was applied, so the
/// native side marks the install done exactly then; a timeout therefore leaves it undone and the next launch
/// retries.
Future<Uri> installStartUrl(
  Uri url, {
  String? store,
  MethodChannel? channel,
  Duration timeout = const Duration(seconds: 3),
}) async {
  final flavor = store ?? buildStore;
  if (flavor == null) return url;
  final ch = channel ?? _channel;
  try {
    final result = await ch
        .invokeMethod<Map<dynamic, dynamic>>('referrer')
        .timeout(timeout);
    final start = applyInstallAnswer(url, flavor, result);
    if (_isDefiniteAnswer(result)) {
      ch.invokeMethod(_ackMethod).ignore();
    }
    return start;
  } catch (_) {
    return url; // Attribution never delays or blocks opening the app.
  }
}
