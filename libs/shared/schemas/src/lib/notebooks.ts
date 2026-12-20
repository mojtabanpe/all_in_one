/**
 * Public "Notebooks" media data (Backend Roadmap Drive folder), shared by the public site and the admin panel.
 *
 * Shape: { id, title, media: [{ type: "audio" | "video", url, label? }] }
 * `url` is a Google Drive preview link
 * (https://drive.google.com/file/d/<FILE_ID>/preview).
 *
 * Real file IDs from the owner's Drive folder
 * 1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1 ("Backend Roadmap"): 8 chapter folders,
 * 18 audio files (chapters 1-3 + متفرقه) and 30 video files (chapters 4-7).
 *
 * Kept as plain TS so admin has no .json import dependency.
 */

export interface NotebookEntry {
  id: string;
  title: string;
  media: MediaItem[];
}

export interface MediaItem {
  type: 'audio' | 'video';
  url: string;
  /** Original file name (without extension), shown next to the player. */
  label?: string;
}

/** Drive folder the files live in. */
const DRIVE_FOLDER = '1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1';

/** Drive preview URL of a file; works as an iframe embed and as a plain link once the file is shared publicly. */
export function driveUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

/**
 * Server-side stream URL for a Drive file: the API proxies the bytes with
 * range support (browsers refuse Drive's direct-download responses inside
 * media elements), admin-only, so native <video>/<audio> controls get
 * seeking and fullscreen. Falls back to the preview URL when no file id
 * is found.
 */
export function notebookStreamUrl(previewUrl: string): string {
  const match = previewUrl.match(/\/file\/d\/([^/]+)\//);
  return match ? `/api/notebooks/stream?id=${match[1]}` : previewUrl;
}

function audio(fileId: string, label: string): MediaItem {
  return { type: 'audio', url: driveUrl(fileId), label };
}

function video(fileId: string, label: string): MediaItem {
  return { type: 'video', url: driveUrl(fileId), label };
}

export const NOTEBOOKS: NotebookEntry[] = [
  {
    id: 'chapter-01',
    title: 'فصل ۱ - مبانی برنامه‌نویسی',
    media: [
      audio(
        '1WhQdR8rX6lzu-kZzvd3Gum-OnlkBYvsu',
        'جلسه ۱ - انتخاب زبان، JavaScript یا Python',
      ),
      audio(
        '1WtaORb9l72S0nuuMJdRjTGK6beTwraff',
        'جلسه ۲ - مفاهیم پایه برنامه‌نویسی و OOP',
      ),
      audio('1M2Q9TSh3i8NEzVjVWnJCVbKOIYw7qK0j', 'جلسه ۳ - خط فرمان و Git'),
      audio('1tORDW7wdur0J4o-yRnFYSgcauJgWS0ze', 'جلسه ۴ - مبانی HTTP'),
    ],
  },
  {
    id: 'chapter-02',
    title: 'فصل ۲ - مبانی سمت سرور',
    media: [
      audio('1thJlqhBJci7MHvoYZNlwYYtLbVmkVOon', 'جلسه ۱ - Node.js یا Python'),
      audio('1kl5Qy68babSEsf8xEiWbYT6uOebCfWR-', 'جلسه ۲ - ساخت REST API'),
      audio('11PLE7abHeGcoyI2i5suXZqBfFc6BM2T7', 'جلسه ۳ - مبانی SQL'),
      audio(
        '1zyHq75BQwe8SHqFMYF97L4HFLCcdRKCQ',
        'جلسه ۴ - احراز هویت از bcrypt تا JWT',
      ),
    ],
  },
  {
    id: 'chapter-03',
    title: 'فصل ۳ - مهارت‌های محیط پروداکشن',
    media: [
      audio(
        '17Aq4w5XQvVJZ5iRsEd4dt-8h7JoUCqX3',
        'جلسه ۱ - طراحی دیتابیس و مایگریشن',
      ),
      audio('1CuPbV8Vu-_Zk-u6NzneOQ3oKRQdWMGI8', 'جلسه ۲ - ابزارهای ORM'),
      audio(
        '1zOhcqnp62cxmSGToTTj0reBY4U_zCc4B',
        'جلسه ۳ - مستندسازی API (OpenAPI و Swagger)',
      ),
      audio(
        '1Wfxb58_A9U2UY-TYaILEBDwbFAhfJzPS',
        'جلسه ۴ - تست واحد، یکپارچگی و بار',
      ),
      audio(
        '1LJxnO3WVDN81bDuQj3Dw1qlmfFnOzBd8',
        'جلسه ۵ - پیکربندی، مدیریت رازها و لاگ',
      ),
    ],
  },
  {
    id: 'chapter-04',
    title: 'فصل ۴ - پیشرفته و استقرار',
    media: [
      video(
        '1qkq_DCL5upSqETPLjN0lhcKaNh-M96Wh',
        'جلسه ۱ - استراتژی کش با Redis',
      ),
      video(
        '1ovEqwkxwvGvQh92JNBKARKm8JEv0RB1f',
        'جلسه ۱ - بخش ۲ - استراتژی کش با Redis، مثال عملی و نکته‌های پیشرفته',
      ),
      video(
        '19RBiWRqt1PzS2hkml8KvUCFHU2-iZbHP',
        'جلسه ۲ - کانتینری کردن با Docker',
      ),
      video(
        '1S_hirTO0gsOO145eDfJ4uKyoXD7fgVIk',
        'جلسه ۲ - بخش ۲ - کانتینری کردن با Docker، مثال عملی و نکته‌های پیشرفته',
      ),
      video(
        '1Q7Tn4GcfCgoWRnnC9c3ISH5BhIlCE6EH',
        'جلسه ۳ - پلتفرم‌های استقرار (Railway، Render، Workers)',
      ),
      video(
        '1EE31Qk8Xd53AlmvsLwm1rm0buVMWF2UJ',
        'جلسه ۳ - بخش ۲ - پلتفرم‌های استقرار، مثال عملی و مقایسه',
      ),
      video(
        '1QcBodqR7N0tC4mldpKqfNQS86x_HcmnF',
        'جلسه ۴ - CI-CD با GitHub Actions',
      ),
      video(
        '1ERnjo2F47m1KeMn1UY2pgUsJIOpfYyU9',
        'جلسه ۴ - بخش ۲ - CI-CD، مثال عملی و نکته‌های پیشرفته',
      ),
      video(
        '1WzTTZ-jigcXp7cirQdbtiNmGqwaGWK0K',
        'جلسه ۵ - مانیتورینگ و Error Tracking',
      ),
      video(
        '1SxH4CLD8BzvSOLvrNWnXPvcskkAiRh3T',
        'جلسه ۵ - بخش ۲ - مانیتورینگ و Error Tracking، مثال عملی',
      ),
    ],
  },
  {
    id: 'misc',
    title: 'متفرقه',
    media: [
      audio(
        '1iAMuZGgjYgFVA8d4bPU1DB-E23-iH4fe',
        'اینترنت چطور کار می‌کند (DNS، TCP-IP، HTTP)',
      ),
      audio(
        '1zFQKprkauDecLPRI6NM-NFHb-jSOmMwj',
        'ترافیک میلیونی، ClickHouse و Materialized View',
      ),
      audio('1sh7W_KyALUlm-Sxe53uU3XpUHidUUXvm', 'مقایسه REST، GraphQL و gRPC'),
      audio(
        '1QMUTZTbZ8NDauPHD4v1V91ywjz-4vtcJ',
        'نقشه راه کامل با Redis، Kafka و Elastic',
      ),
      audio(
        '14F3g32EH1to_MOdSFDNaTckkr1wCgZJO',
        'نقشه راه هشت‌ماهه بک‌اند ۲۰۲۶',
      ),
    ],
  },
  {
    id: 'chapter-05',
    title: 'فصل ۵ - سبک‌های طراحی API',
    media: [
      video('1_mV9U1ZNA969Y6JEkFL8lh4lYCqpnbCU', 'جلسه ۱ - توسعه REST API'),
      video(
        '1MRvp7pEYfabClCLcGMgJl0UdkRzGx1xs',
        'جلسه ۱ - بخش ۲ - توسعه REST API، مثال عملی',
      ),
      video(
        '1zzTcAGtvnDNLVMAYseGmOVJo5LjWVK2q',
        'جلسه ۲ - معماری و عملیات GraphQL',
      ),
      video(
        '16v8-xUp-Bfc5FbyBagFHARlx_UYRL8yP',
        'جلسه ۲ - بخش ۲ - GraphQL، مثال عملی و نکته‌های پیشرفته',
      ),
      video(
        '1ju680YmnppeehQEELVE0IT7eMUg-vOZX',
        'جلسه ۳ - gRPC و Protocol Buffers',
      ),
      video(
        '1sgYyQuPMM7Gh0UTIvRFAuaD7dEs7GGMx',
        'جلسه ۳ - بخش ۲ - gRPC و Protocol Buffers، مثال عملی',
      ),
    ],
  },
  {
    id: 'chapter-06',
    title: 'فصل ۶ - معماری میکروسرویس',
    media: [
      video(
        '1mJ0YoJc62ughfG6PwD4b09qGXf_wrRLZ',
        'جلسه ۱ - مدل‌های ارتباطی در میکروسرویس',
      ),
      video(
        '1K5WIiY__1NqDC6EuqbduBA1QHqUFX1IW',
        'جلسه ۱ - بخش ۲ - مدل‌های ارتباطی، مثال عملی',
      ),
      video(
        '1Hlrb0YBZXw7zU1gSYY_ALNlpPwrLjkFn',
        'جلسه ۲ - تراکنش‌های توزیع‌شده و الگوی Saga',
      ),
      video(
        '1xOuHyGrak_ti8vxtZ0JCmaoHMo4kJkg3',
        'جلسه ۲ - بخش ۲ - Saga، مثال عملی و نکته‌های پیشرفته',
      ),
      video(
        '1GRu_3Kvk0pyL1X2WMNNpLs3CgWE7xqW4',
        'جلسه ۳ - تفکیک میکروسرویس با DDD و API Gateway',
      ),
      video(
        '1GOZGod7JAxAoql4IqtuDwRmMLNne_1o8',
        'جلسه ۳ - بخش ۲ - DDD و API Gateway، مثال عملی',
      ),
    ],
  },
  {
    id: 'chapter-07',
    title: 'فصل ۷ - Redis و کشینگ',
    media: [
      video('1NNoI_bH7T7MceKnVvr6-hB0DycSyxxCZ', 'جلسه ۱ - مبانی کش'),
      video(
        '1m3eZvJ4T3RLjlL4HmobNosvCfai3UjJf',
        'جلسه ۱ - بخش ۲ - مبانی کش، مثال عملی',
      ),
      video(
        '1zCIThINl06GrE41zSlMiG8ZpddSLQhXk',
        'جلسه ۲ - استراتژی‌ها و الگوهای کش',
      ),
      video(
        '1B8CNVFscS1Vz3_Mwpl2ron1IE8iKdT5U',
        'جلسه ۲ - بخش ۲ - الگوهای کش، مثال عملی',
      ),
      video(
        '1AFXeyNFq1cCVBRowfKnyye-Bsg9ZHGHB',
        'جلسه ۳ - ساختارهای داده Redis',
      ),
      video(
        '1thyD7ATI_VTUuqkgqejOkiANc26zqccj',
        'جلسه ۳ - بخش ۲ - ساختارهای داده Redis، مثال عملی',
      ),
      video('17EMyCrd14rrskPBJ5i0tjpsXE2LpKUff', 'جلسه ۴ - مشکلات رایج کش'),
      video(
        '1A8J_mp0HoylOA0KAmQg7lKkTMZGjt7FC',
        'جلسه ۴ - بخش ۲ - مشکلات رایج کش، مثال عملی',
      ),
    ],
  },
];

export const DRIVE_FOLDER_ID = DRIVE_FOLDER;
