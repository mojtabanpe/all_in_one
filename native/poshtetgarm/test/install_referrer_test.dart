import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:poshtetgarm_hybrid/install_referrer.dart';

const _app = 'https://poshtetgarm.ir/app/';
const _id = '0f8fad5b-d9cb-469f-a165-70867728950e';

/// A definite first answer from the native side.
Map<dynamic, dynamic> answered(String? referrer, {bool isFinal = true}) => {
  'answered': true,
  'referrer': referrer,
  'final': isFinal,
};

void main() {
  group('installReferrerParams', () {
    test('a valid vid keeps the web handoff in every store flavor', () {
      expect(installReferrerParams('myket', 'vid=$_id'), {'aio_vid': _id});
      expect(installReferrerParams('bazaar', 'vid=$_id'), {'aio_vid': _id});
      expect(installReferrerParams('myket', 'vid=${_id.toUpperCase()}'), {
        'aio_vid': _id,
      });
    });

    test('a query-structured value without utm_campaign names no campaign', () {
      // `vid=x`, `adtrace_reftag=abc123`, `ref=1&utm_source=x`: only a utm_campaign inside counts.
      expect(installReferrerParams('myket', 'vid=x'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
      });
      expect(installReferrerParams('myket', 'adtrace_reftag=abc123'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
      });
      expect(installReferrerParams('myket', 'ref=1&utm_source=x'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
      });
      // The direct flavor is not a store install: nothing but a valid vid.
      expect(installReferrerParams('direct', 'vid=x'), isEmpty);
      expect(installReferrerParams(null, 'vid=x'), isEmpty);
    });

    test('the bazaar flavor tags the store itself like myket', () {
      expect(installReferrerParams('bazaar', 'vid=x'), {
        'utm_source': 'bazaar',
        'utm_medium': 'store',
      });
      expect(installReferrerParams('bazaar', null), {
        'utm_source': 'bazaar',
        'utm_medium': 'store',
      });
      expect(installReferrerParams('bazaar', 'utm_campaign=spring%20sale'), {
        'utm_source': 'bazaar',
        'utm_medium': 'store',
        'utm_campaign': 'spring sale',
      });
    });

    test('a query-structured value contributes only its utm_campaign, wherever it sits', () {
      expect(
        installReferrerParams(
          'myket',
          'utm_source=ads&utm_medium=cpc&utm_campaign=spring%20sale',
        ),
        {
          'utm_source': 'myket',
          'utm_medium': 'store',
          'utm_campaign': 'spring sale',
        },
      );
      expect(installReferrerParams('myket', 'ref=1&utm_campaign=spring'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
        'utm_campaign': 'spring',
      });
      // A utm_* string without a campaign names nothing.
      expect(installReferrerParams('myket', 'utm_source=ads'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
      });
    });

    test(
      'a malformed percent escape drops only the campaign, not the store tag',
      () {
        // `Uri.splitQueryString` would throw on this and lose the whole label.
        expect(installReferrerParams('myket', 'utm_campaign=%E0%A4%A'), {
          'utm_source': 'myket',
          'utm_medium': 'store',
        });
        // One broken pair does not drop a valid campaign next to it.
        expect(
          installReferrerParams('myket', 'broken=%E0%A4%A&utm_campaign=spring'),
          {
            'utm_source': 'myket',
            'utm_medium': 'store',
            'utm_campaign': 'spring',
          },
        );
      },
    );

    test('a plain value becomes the campaign name', () {
      expect(installReferrerParams('myket', 'summer-sale_2026'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
        'utm_campaign': 'summer-sale_2026',
      });
    });

    test(
      'a too long or control-character value is dropped, the store tag stays',
      () {
        expect(installReferrerParams('myket', 'x' * 201), {
          'utm_source': 'myket',
          'utm_medium': 'store',
        });
        expect(installReferrerParams('myket', 'bad\x01name'), {
          'utm_source': 'myket',
          'utm_medium': 'store',
        });
        // 200 chars is still valid (campaignValue maxLength).
        expect(installReferrerParams('myket', 'x' * 200), {
          'utm_source': 'myket',
          'utm_medium': 'store',
          'utm_campaign': 'x' * 200,
        });
      },
    );

    test(
      'a definite empty answer tags the store install without a campaign',
      () {
        expect(installReferrerParams('myket', null), {
          'utm_source': 'myket',
          'utm_medium': 'store',
        });
        expect(installReferrerParams('myket', ''), {
          'utm_source': 'myket',
          'utm_medium': 'store',
        });
        expect(installReferrerParams('bazaar', null), {
          'utm_source': 'bazaar',
          'utm_medium': 'store',
        });
        // The direct flavor: no label at all.
        expect(installReferrerParams('direct', null), isEmpty);
      },
    );
  });

  group('applyInstallAnswer', () {
    test('a definite first answer applies the referrer mapping', () {
      expect(
        applyInstallAnswer(Uri.parse(_app), 'myket', answered(null)).toString(),
        '$_app?utm_source=myket&utm_medium=store',
      );
      expect(
        applyInstallAnswer(
          Uri.parse(_app),
          'myket',
          answered('vid=$_id'),
        ).toString(),
        '$_app?aio_vid=$_id',
      );
      expect(
        applyInstallAnswer(
          Uri.parse(_app),
          'myket',
          answered('utm_campaign=launch'),
        ).toString(),
        '$_app?utm_source=myket&utm_medium=store&utm_campaign=launch',
      );
      expect(
        applyInstallAnswer(Uri.parse(_app), 'bazaar', answered(null)).toString(),
        '$_app?utm_source=bazaar&utm_medium=store',
      );
    });

    test('a temporary error adds nothing and lets the next launch retry', () {
      final url = Uri.parse(_app);
      expect(
        applyInstallAnswer(url, 'myket', answered('summer', isFinal: false)),
        url,
      );
      expect(applyInstallAnswer(url, 'myket', null), url);
    });

    test('later launches of the same install add nothing', () {
      final url = Uri.parse(_app);
      expect(
        applyInstallAnswer(url, 'myket', {
          'answered': false,
          'referrer': null,
          'final': true,
        }),
        url,
      );
    });

    test('an existing query parameter is kept', () {
      expect(
        applyInstallAnswer(
          Uri.parse('$_app?ref=abc123'),
          'myket',
          answered(null),
        ).toString(),
        '$_app?ref=abc123&utm_source=myket&utm_medium=store',
      );
    });
  });

  group('installStartUrl (mock channel)', () {
    const channel = MethodChannel('ir.poshtetgarm.hybrid/install');

    setUp(() => TestWidgetsFlutterBinding.ensureInitialized());
    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });

    test('a timeout applies nothing and acks nothing; the next run retries, applies and acks; '
        'the run after that adds nothing', () async {
      var done = false;
      var referrerCalls = 0;
      var acks = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            if (call.method == 'referrer') {
              referrerCalls++;
              if (done) {
                return {'answered': false, 'referrer': null, 'final': true};
              }
              if (referrerCalls == 1) {
                // The native answer arrives only after the Dart-side timeout.
                await Future.delayed(const Duration(milliseconds: 300));
                return answered('summer');
              }
              return answered('summer');
            }
            if (call.method == 'ack') {
              acks++;
              done = true;
              return null;
            }
            throw MissingPluginException();
          });

      final url = Uri.parse(_app);
      // First run: timeout, the late native answer is lost, nothing applied, no ack.
      expect(
        await installStartUrl(
          url,
          store: 'myket',
          channel: channel,
          timeout: const Duration(milliseconds: 50),
        ),
        url,
      );
      expect(acks, 0);
      // Second run: the answer arrives in time, the label is applied and the install acked.
      expect(
        (await installStartUrl(
          url,
          store: 'myket',
          channel: channel,
          timeout: const Duration(seconds: 3),
        )).toString(),
        '$_app?utm_source=myket&utm_medium=store&utm_campaign=summer',
      );
      expect(acks, 1);
      // Third run: the install is done, the label is not applied again.
      expect(await installStartUrl(url, store: 'myket', channel: channel), url);
      expect(referrerCalls, 3);
      // Let the first (late) mock answer finish so no timer is pending at test end.
      await Future.delayed(const Duration(milliseconds: 350));
    });

    test(
      'a temporary error is not acked, so the next launch retries',
      () async {
        var referrerCalls = 0;
        var acks = 0;
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, (call) async {
              if (call.method == 'referrer') {
                referrerCalls++;
                return answered('summer', isFinal: referrerCalls > 1);
              }
              if (call.method == 'ack') {
                acks++;
                return null;
              }
              throw MissingPluginException();
            });

        final url = Uri.parse(_app);
        expect(
          await installStartUrl(url, store: 'myket', channel: channel),
          url,
        );
        expect(acks, 0);
        expect(
          (await installStartUrl(
            url,
            store: 'myket',
            channel: channel,
          )).toString(),
          '$_app?utm_source=myket&utm_medium=store&utm_campaign=summer',
        );
        expect(acks, 1);
      },
    );

    test('a non-store build never calls the channel', () async {
      var calls = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            throw MissingPluginException();
          });
      final url = Uri.parse(_app);
      expect(await installStartUrl(url, store: null, channel: channel), url);
      expect(calls, 0);
    });
  });
}
