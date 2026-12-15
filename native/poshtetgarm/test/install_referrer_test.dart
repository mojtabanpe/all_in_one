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

    test('an invalid vid is another value: myket tags the store', () {
      expect(installReferrerParams('myket', 'vid=x'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
        'utm_campaign': 'vid=x',
      });
      // Other flavors keep the old behavior: nothing but a valid vid.
      expect(installReferrerParams('bazaar', 'vid=x'), isEmpty);
      expect(installReferrerParams(null, 'vid=x'), isEmpty);
    });

    test('a utm_* string contributes only its utm_campaign', () {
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
      // A utm_* string without a campaign names nothing.
      expect(installReferrerParams('myket', 'utm_source=ads'), {
        'utm_source': 'myket',
        'utm_medium': 'store',
      });
    });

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
        // Other flavors: no label at all.
        expect(installReferrerParams('bazaar', null), isEmpty);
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
}
