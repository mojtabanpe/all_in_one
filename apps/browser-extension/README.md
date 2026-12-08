# افزونهٔ تب جدید مرورگر پشتت‌گرم (Poshtetgarm)

نسخهٔ اول افزونهٔ تب جدید مرورگر پشتت‌گرم با Manifest V3 و کد مشترک برای **Chrome / Edge** و **Firefox**.

## امکانات نسخهٔ اول (صرفاً امکانات خود پشتت‌گرم)

- **تقویم شمسی و ساعت تهران** (با تقویم ماهانهٔ تعاملی، قابل استفاده حتی پیش از ورود)
- **کارهای امروز و معوق برنامه‌ریز** (تیک زدن سریع و افزودن سریع کار)
- **عادت‌های امروز** (ثبت سریع انجام عادت و نمایش زنجیره)
- **پومودورو** (تایمر ۲۵ / ۵ / ۱۵ دقیقه با ثبت خودکار جلسهٔ تمرکز در پشتت‌گرم)
- **مرور سریع انگلیسی (Recall)** (نمایش تعداد سررسید، مرور سریع کارت و ورود مستقیم به جلسهٔ مرور)
- **خلاصهٔ سلامت** (کالری و وعده‌های امروز + تمرین‌های هفته)
- **دستیار هوش مصنوعی پشتت‌گرم** (ارسال سریع پیام به دستیار درون‌برنامه‌ای)
- **حالت روشن و تیره** + طراحی فارسی راست‌به‌چپ با فونت Vazirmatn Variable و ارقام فارسی

## ساخت بسته‌ها

```bash
pnpm nx run browser-extension:build
```

خروجی‌ها در `dist/apps/browser-extension/`:

- `chromium/` و `poshtetgarm-newtab-chromium.zip` (برای Chrome و Microsoft Edge)
- `firefox/` و `poshtetgarm-newtab-firefox.zip` (برای Mozilla Firefox)

## راهنمای نصب محلی (تست و استفادهٔ شخصی)

- **Chrome / Edge:**
  1. صفحهٔ `chrome://extensions` (در اج: `edge://extensions`) را باز کنید.
  2. گزینهٔ **Developer mode** را فعال کنید.
  3. روی **Load unpacked** بزنید و پوشهٔ `dist/apps/browser-extension/chromium` را انتخاب کنید.
- **Firefox:**
  1. صفحهٔ `about:debugging#/runtime/this-firefox` را باز کنید.
  2. روی **Load Temporary Add-on…** بزنید و فایل `dist/apps/browser-extension/firefox/manifest.json` (یا `poshtetgarm-newtab-firefox.zip`) را انتخاب کنید.
