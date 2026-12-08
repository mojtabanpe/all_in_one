# پوستهٔ بومی Poshtetgarm

کد قابل ساخت پوستهٔ Android و macOS در این پوشه نگهداری می‌شود. این پوشه تنها منبع پوسته است (دستور ۱۵۵). نسخهٔ موجود در `/Users/mojtabanpe/Projects/personal/hybrid/Poshtetgarm` قدیمی است (1.0.2، بدون پرداخت استور) و نباید از آن ساخته یا در آن ویرایش شود.

## ساخت اندروید

گردش‌کار **Android APK** در GitHub، Flutter 3.47.6 و Java 17 را نصب می‌کند، تحلیل و تست‌ها را اجرا و APK را در Artifacts همان اجرا ذخیره می‌کند. اجرا با تغییر این پوشه یا دکمهٔ Run workflow ممکن است. ساخت محلی:

```sh
flutter pub get
sh scripts/build-android.sh
```

اسکریپت تنظیم Dart را از `android/app/google-services.json` تولید می‌کند تا پیکربندی Dart و منابع بومی Android یکسان باشند. این فایل فقط تنظیمات عمومی اپ Firebase است و طبق مستندات Firebase محرمانه نیست. هیچ کلید حساب سرویس، کلید امضای انتشار یا مسیر SDK محلی در مخزن نیست.

خروجی: `build/app/outputs/flutter-apk/app-release.apk`. بیلد محلی بدون `ANDROID_KEYSTORE_PATH` با کلید debug امضا می‌شود و فقط برای آزمون است. در GitHub هر سه flavor (`direct`، `bazaar`، `myket`) از ۱.۰.۶ با کلید انتشار ثابت (secrets `ANDROID_KEYSTORE_*`) امضا می‌شوند تا هر نسخه روی قبلی نصب شود.

## اتریبیوشن نصب (AppMetrica / Tapsell CPI)

پوستهٔ اندروید به **AppMetrica Android SDK نسخهٔ `8.6.0`** (`io.appmetrica.analytics:analytics:8.6.0`) متصل است و در هر سه flavor (`direct`، `bazaar`، `myket`) در `PoshtetgarmApplication.onCreate()` با `AppMetrica.activate` و `AppMetrica.enableActivityAutoTracking` راه‌اندازی می‌شود و نام flavor را در `store` ثبت می‌کند.

برای فعال‌شدن AppMetrica در بیلدهای GitHub (پیش‌نیاز کمپین نصبی تپسل CPI):

1. در پنل `appmetrica.yandex.com` اپلیکیشن اندروید با پکیج `ir.poshtetgarm.poshtetgarm_hybrid` را بسازید و **API key (UUID)** آن را کپی کنید.
2. در مخزن GitHub مسیر **Settings → Secrets and variables → Actions**، متغیر یا سکرت زیر را ثبت کنید:
   - `APPMETRICA_API_KEY`: کلید UUID اپلیکیشن از پنل AppMetrica
3. در پنل AppMetrica ترکر **Tapsell CPI** را برای استور هدف (کافه‌بازار / مایکت) بسازید و لینک ترکر را به تپسل بدهید.

در بیلدهای محلی یا پیش از ثبت `APPMETRICA_API_KEY`، هیچ کلیدی در مخزن نیست و وقتی این مقدار خالی باشد مقداردهی AppMetrica به‌طور کامل رد می‌شود تا بیلد و اجرا بدون خطا یا کرش انجام شود. برای ساخت محلی با کلید می‌توان آن را به‌صورت متغیر محیطی یا Gradle property (`-PAPPMETRICA_API_KEY=<uuid>`) داد.

## اعلان

Firebase: `poshtetgarm`، Android package: `ir.poshtetgarm.poshtetgarm_hybrid`.

فعال‌سازی از «حساب کاربری ← اعلان‌ها» است. سرور از GitHub Environment secret به نام `FCM_SERVICE_ACCOUNT_JSON` استفاده می‌کند؛ این کلید هرگز داخل فایل نصب نیست. یادآوری تسک، عادت و مرور زبان مشترک با PWA است. تست روی گوشی واقعی در foreground، background و لمس اعلان، پس از نصب APK لازم است.

مک بدون عضویت Apple Developer و APNs، پوش بومی واقعی نمی‌گیرد. ساخت عادی مک ad-hoc باقی می‌ماند؛ الگوهای `DebugProfilePush.entitlements` و `ReleasePush.entitlements` فقط پس از تنظیم حساب و provisioning معتبر استفاده می‌شوند. PWA مستقل کار می‌کند.

راهنمای سرور و فعال‌سازی: [native-push.md](../../docs/native-push.md).
