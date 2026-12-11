# استقرار «Poshtetgarm» روی poshtetgarm.ir

این اپ جای Recall را روی `poshtetgarm.ir` می‌گیرد. حساب‌های انتخاب‌شده Recall با دسته‌ها، کارت‌ها و متن‌هایشان با `deploy/import-recall.sh <email>...` منتقل می‌شوند (رمزها همان می‌مانند).

هر push شامل تغییر کد یا تنظیمات روی `master` پس از سبز شدن CI خودکار دیپلوی می‌شود (`.github/workflows/deploy.yml`): ایمیج‌ها روی GitHub ساخته و در GHCR (`ghcr.io/mojtabanpe/all-in-one-{api,public,web}:<commit>`) push می‌شوند، runner سرور (`aio-server`) آن‌ها را pull می‌کند و با `deploy/release.sh` بالا می‌آورد و اگر سالم نبودند به نسخه قبلی برمی‌گردد.

### انتقال ایمیج‌ها به سرور

- **مسیر اصلی: GHCR (`deploy/pull-images.sh`).** سرور فقط لایه‌هایی را می‌گیرد که ندارد. در `deploy/images.dockerfile` وابستگی‌های زمان اجرای api در مرحلهٔ `api-deps` (حذف بسته‌های فرانت‌اند، `devDependencies` غیر از `prisma` و `tslib`، و باینری‌های غیر `linux/x64` در `onnxruntime-node` و `onnxruntime-web`) و مدل محلی بررسی دامنه در مرحلهٔ `scope-model` پیش از `COPY . .` ساخته می‌شوند؛ بنابراین هر دو لایهٔ بزرگ api (حدود ۱۴۵ مگابایت برای `node_modules` و ۷۰ مگابایت برای `/app/models`) تا وقتی `package.json` یا `pnpm-lock.yaml` عوض نشده یکسان می‌مانند و در هر انتشار عادی فقط لایهٔ کوچک `dist/apps/api` (حدود ۶٫۲ مگابایت) منتقل می‌شود. اگر `dockerd` روی سرور در اتصال مستقیم TLS به `pkg-containers.githubusercontent.com` (شبکهٔ CDN گیت‌هاب برای لایه‌های GHCR) با timeout مواجه شود، `deploy/pull-images.sh` مانیفست OCI را از `ghcr.io` می‌خواند، پیشوند لایه‌های موجود در ایمیج‌های محلی `all-in-one-<target>` روی سرور را بازاستفاده می‌کند، فقط لایه‌های تغییریافته را با ادامهٔ دانلود (`-C -`)، بررسی SHA-256 و عبور خودکار از پروکسی محلی سرور (`127.0.0.1:7890`) دریافت می‌کند، آرشیو OCI را با `docker load` بارگذاری می‌کند و سلامت rootfs ایمیج را پیش از ادامهٔ استقرار می‌سنجد.
- اندازه‌ها (۷ آذر ۱۴۰۵، PG-013): api حدود ۳۰۰ مگابایت فشرده (لایهٔ `node_modules` حدود ۱۴۵ مگابایت، لایهٔ `/app/models` حدود ۷۰ مگابایت، لایهٔ برنامه حدود ۶٫۲ مگابایت؛ پیش از PG-013 کل ایمیج ۶۳۴ مگابایت فشرده / ۳٫۰۷ گیگابایت بازشده بود)، public ‏۸۱، web ‏۲۷. دریافت دلتا در انتشارهای عادی حدود ۱۵ تا ۳۰ ثانیه طول می‌کشد. کش GHA فقط با گام `crazy-max/ghaction-github-runtime` به `docker buildx` می‌رسد؛ بدون آن بی‌صدا نادیده گرفته می‌شود و لایهٔ بزرگ هر بار عوض می‌شود.
- **مسیر جایگزین: artifact.** اگر دریافت از GHCR کاملاً شکست بخورد، job `bundle` روی GitHub هر ایمیج را جدا (`image-api`، `image-public`، `image-web`) آپلود می‌کند و `deploy/fetch-images.sh` روی سرور آن‌ها را با curl دانلود می‌کند: ادامه از جای قطع‌شده (`-C -`)، قطع و تکرار انتقالی که ۳۰ ثانیه کندتر از ۱۰۰ KB/s باشد (با جابه‌جایی خودکار به پروکسی محلی `127.0.0.1:7890` در تلاش‌های زوج)، تا ۱۰ بار تلاش، و بررسی SHA-256 و سالم بودن gzip پیش از `docker load`. فایل ناقص هیچ‌وقت به Docker نمی‌رسد (۱۵ آبان ۱۴۰۵ `download-artifact` فایل بریده را موفق گزارش کرده بود).
- اجرای دوباره همان انتشار: Actions ← Deploy ← Run workflow.
- اگر تمام تغییرات push فقط فایل‌های `.md`، `.mdx`، `.rst` یا مسیرهای `docs/`، `design-system/` و `graphify-out/` باشند، CI اجرا می‌شود ولی ساخت ایمیج و دیپلوی انجام نمی‌شود. کل بازهٔ push بررسی می‌شود؛ ترکیب کد و مستندات دیپلوی می‌شود. اجرای دستی Deploy همچنان در دسترس است.

نسخهٔ برنامه در حساب کاربری، کنار تنظیم زبان نمایش داده می‌شود. نسخهٔ پایه در `package.json` است؛ گردش‌کار Deploy پیش از ساخت ایمیج‌ها با `tools/scripts/write-app-version.mjs` شمارهٔ اجرای همان انتشار را به پچ پایه اضافه و در خروجی برنامه ثبت می‌کند. برای نمونه، پایهٔ `0.1.0` در اجرای ۴۲ نسخهٔ `0.1.42` می‌شود. اجرای مجدد همان انتشار نسخه را تغییر نمی‌دهد؛ انتشارهای بعدی پچ بزرگ‌تری می‌گیرند. انتشار ناموفق ممکن است باعث پرش شماره شود. برگشت به ایمیج قبلی، نسخهٔ همان ایمیج را نمایش می‌دهد. برای تغییر major/minor، نسخهٔ پایه و مقدار توسعه در `libs/web/shared/src/lib/release-version.ts` را با هم تغییر دهید.

| مسیر                                                                             | چه چیزی                           | پورت محلی                  |
| -------------------------------------------------------------------------------- | --------------------------------- | -------------------------- |
| `/`                                                                              | سایت معرفی (Angular SSR)          | `127.0.0.1:4322` یا `4332` |
| `/app/`                                                                          | اپ کاربر (PWA، قابل نصب روی گوشی) | فایل ثابت در کانتینر web   |
| `/admin/`                                                                        | پنل مدیر                          | فایل ثابت در کانتینر web   |
| `/api/` و `/authorize`، `/token`، `/register`، `/revoke`، `/.well-known/oauth-*` | api و اتصال ChatGPT               | `127.0.0.1:4321` یا `4331` |

کانتینر `web` (nginx) روی `127.0.0.1:4320` همه این مسیرها را پخش می‌کند. Nginx خود سرور فقط HTTPS را می‌گیرد و همه چیز را به آن می‌فرستد. Postgres روی `127.0.0.1:15433` و Redis روی `127.0.0.1:16380` است. هیچ‌کدام از این پورت‌ها عمومی نیستند. هوش مصنوعی از تنظیمات مدیریت‌شدهٔ سرور استفاده می‌کند. برای یک درگاه محلی مورداعتماد، مثل 9Router روی همین سرور، می‌توان `AI_ALLOW_PRIVATE_URLS=true` گذاشت.

## ۱. پوشه‌ها و تنظیمات خصوصی

```sh
sudo install -d -m 750 -o recall-deploy -g recall-deploy /opt/all-in-one /opt/all-in-one/shared
cp deploy/.env.example /opt/all-in-one/shared/.env          # JWT_SECRET، SMTP_URL و تنظیمات MANAGED_AI را پر کنید
cp deploy/compose.env.example /opt/all-in-one/shared/compose.env   # رمز Postgres
chmod 600 /opt/all-in-one/shared/.env /opt/all-in-one/shared/compose.env
```

- `JWT_SECRET`: دست‌کم ۳۲ نویسه تصادفی (`openssl rand -base64 48`).
- `SMTP_URL`: برای بازیابی رمز و تأیید ایمیل هنگام ثبت‌نام لازم است. بدون آن، ثبت‌نام در حالت production خطای «ایمیل در دسترس نیست» می‌دهد.
- `SMTP_PROXY_URL` (اختیاری): نشانی تونل HTTP محلی سرور برای مسیر جایگزین SMTP در صورتی که همهٔ تلاش‌های مستقیم با خطای موقت شبکه یا timeout مواجه شوند.
- `NOCHE_PROXY_URL` (اختیاری؛ پیش‌فرض در `compose.yml` برابر `http://127.0.0.1:7890`): نشانی تونل HTTP محلی سرور که ترافیک منابع قیمت «چند» (الان چند) و «بن‌بست» در نوچه از آن عبور می‌کند.
- `MANAGED_AI_CHAT_URL`، `MANAGED_AI_CHAT_MODEL` و در صورت نیاز `MANAGED_AI_CHAT_KEY`: درگاه و مدل گفت‌وگوی مدیریت‌شده. برای گفتار، متغیرهای `MANAGED_AI_TTS_*` و `MANAGED_AI_STT_*` را تنظیم کنید. کلیدهای واقعی فقط در تنظیمات محرمانهٔ سرور قرار می‌گیرند.

## ۲. ساخت ایمیج‌ها

بهتر است روی CI یا مک ساخته و به سرور فرستاده شوند (سرور کوچک است):

```sh
RELEASE=$(git rev-parse --short HEAD)
for t in api public web; do
  docker build -f deploy/images.dockerfile --target $t -t all-in-one-$t:$RELEASE .
done
docker save all-in-one-api:$RELEASE all-in-one-public:$RELEASE all-in-one-web:$RELEASE | gzip > aio-$RELEASE.tar.gz
scp aio-$RELEASE.tar.gz recall-deploy@194.48.198.106:/opt/all-in-one/
ssh recall-deploy@194.48.198.106 "gunzip -c /opt/all-in-one/aio-$RELEASE.tar.gz | docker load"
```

## ۳. اجرا

```sh
cd /opt/all-in-one/src   # یک نسخه از مخزن
sh deploy/release.sh <commit>
docker compose -f /opt/all-in-one/src/deploy/compose.yml ps
curl -s http://127.0.0.1:4320/api/health
```

**انتشار بدون قطعی (blue/green).** api و سایت دو نسخه دارند: رنگ `a` (پورت‌های `4321` و `4322`) و رنگ `b` (`4331` و `4332`). `deploy/release.sh` انتشار تازه را در رنگ بیکار کنار رنگ زنده بالا می‌آورد، تا سالم شدنش صبر می‌کند، بعد کانتینر `web` را به‌روز می‌کند و فقط آن‌وقت رنگ قبلی را با فرصت تمام کردن درخواست‌های نیمه‌کاره (حداکثر ۹۰ ثانیه) خاموش می‌کند. nginx داخل `web` هر درخواست را به رنگی می‌فرستد که جواب بدهد. رنگ زنده در `/opt/all-in-one/shared/active-colour` و نسخهٔ هر رنگ در `release-a` و `release-b` ثبت می‌شود. اگر انتشار تازه سالم نشود، رنگ زنده دست‌نخورده می‌ماند و خطایی به کاربر نمی‌رسد. تنها مکث باقی‌مانده، راه‌اندازی دوبارهٔ خود کانتینر `web` (حدود نیم ثانیه) است که اپ‌ها درخواست‌های خواندنی‌شان را در آن خودکار دوباره می‌فرستند. `docker compose up -d` را دستی برای همهٔ سرویس‌ها اجرا نکنید.

api هنگام شروع، migrationهای Prisma را با `prisma migrate deploy` اجرا می‌کند، در حالی که نسخهٔ قبلی هنوز جواب می‌دهد. پس migrationها باید افزایشی باشند: ستون یا جدول تازه اضافه کنید و حذف یا تغییر نام ستونی را که نسخهٔ قبلی می‌خواند به انتشار بعدی بسپارید. برای حساب مدیر، اول در `/app/` عادی ثبت‌نام کنید و ایمیل را تأیید کنید، بعد نقشش را عوض کنید:

```sh
docker compose -f deploy/compose.yml exec postgres psql -U aio all_in_one -c "UPDATE users SET role='ADMIN' WHERE email='you@example.com';"
```

## ۴. جابه‌جایی از Recall

1. از دیتابیس Recall یک بکاپ نهایی بگیرید (برای بایگانی؛ منتقل نمی‌شود).
2. `deploy/nginx.conf` را جای server block فعلی `poshtetgarm.ir` بگذارید؛ ابتدا رکورد DNS برای `www.poshtetgarm.ir` را به همین میزبان متصل کنید و مطمئن شوید گواهی نصب‌شده هر دو نام دامنه را پوشش می‌دهد. سپس:
   ```sh
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. Recall را خاموش کنید: `docker compose -p recall stop app`. پایگاه‌داده و Redis آن کاری به این اپ ندارند و پورت‌هایشان (15432، 16379) با این اپ تداخل ندارد.
4. اتصال ChatGPT قبلی (Recall) دیگر کار نمی‌کند. در اپ، «حساب کاربری ← اتصال به ChatGPT» یک کلید تازه بسازید و در ChatGPT اتصال را با نشانی `https://poshtetgarm.ir/api/mcp` از نو بسازید ([docs/chatgpt-mcp.md](../docs/chatgpt-mcp.md)).
5. کسانی که Recall را روی گوشی نصب کرده بودند، اپ تازه را از `https://poshtetgarm.ir/app/` نصب کنند.

## پایش خطا (GlitchTip)

خطاهای api و مرورگر (اپ مشتری و مدیر) در GlitchTip جمع می‌شوند ([AGENTS.md](../AGENTS.md) بند ۱۸۴). تنها روی خود سرور و loopback بالا می‌آید.

0. Docker Hub از سرور 403 می‌دهد؛ ایمیج GlitchTip را گردش‌کار دستی `GlitchTip` (`.github/workflows/glitchtip.yml`) روی GitHub می‌کشد، به GHCR می‌برد، روی سرور می‌گیرد و سرویس را بالا می‌آورد. بعد از هر تغییر نسخه در `deploy/compose.yml` همان را دوباره اجرا کنید.
1. در `/opt/all-in-one/shared/compose.env` یک `GLITCHTIP_SECRET_KEY=$(openssl rand -hex 32)` و موقتاً `GLITCHTIP_REGISTRATION=true` بگذارید و انتشار بعدی را اجرا کنید (دیتابیس `glitchtip` خودکار ساخته می‌شود).
2. از لپ‌تاپ: `ssh -L 4340:127.0.0.1:4340 flashcard` و باز کردن `http://localhost:4340`. حساب و سازمان بسازید، سپس یک پروژه (مثلاً `poshtetgarm`) و `DSN` آن را بردارید.
3. `GLITCHTIP_REGISTRATION` را از `compose.env` پاک کنید. در `/opt/all-in-one/shared/.env` این را بگذارید و انتشار را دوباره اجرا کنید: `GLITCHTIP_DSN=http://<کلید>@127.0.0.1:4340/<شناسه‌ی پروژه>` (نشانی همان `127.0.0.1:4340` بماند، نه آدرس تونل).
4. بدون `GLITCHTIP_DSN` خطاها فقط در لاگ api می‌مانند و چیزی ارسال نمی‌شود.
5. **پایشگر بیرونی دسترس‌پذیری** ([`deploy/uptime-monitor/`](uptime-monitor/README.fa.md)، دستور ۱۹۲): Worker کلودفلر `poshtetgarm-uptime-monitor` هر ۵ دقیقه `/api/health`، `/` و `/app/` را از بیرون ایران بررسی می‌کند و پس از ۲ دور قطعی پیاپی به ربات توسعه‌دهنده خبر می‌دهد. پوستهٔ بومی اندروید/مک نیز خطاهای Dart و بارگذاری صفحه را با `app: 'native'` به `POST /api/monitor/errors` می‌فرستد.

## ۵. بکاپ

```sh
docker compose -f deploy/compose.yml exec -T postgres pg_dump -U aio -Fc all_in_one > /opt/all-in-one/backups/aio-$(date +%F).dump
```

## نکته‌ها

- کانتینرها فقط روی loopback گوش می‌دهند (`API_HOST`، `HOST`، `listen 127.0.0.1:4320`).
- `NG_ALLOWED_HOSTS` باید دامنه باشد؛ وگرنه سایت SSR پاسخ 400 می‌دهد.
- Service worker فقط در `/app/` کار می‌کند و درخواست‌های `/api` را کش نمی‌کند. `index.html`، `ngsw.json`، `ngsw-worker.js` و `push-sw.js` (سرویس‌ورکر ثبت‌شده که `ngsw-worker.js` را بار می‌کند و کلیک اعلان را در آیفون مطمئن می‌کند) با `no-cache` سرو می‌شوند تا نسخه تازه زود برسد و نوار «نسخه تازه آماده است» نشان داده شود.
