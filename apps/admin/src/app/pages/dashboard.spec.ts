import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Dashboard } from './dashboard';

describe('Dashboard churn by channel', () => {
  it('shows separate app clients, preserves zero counts and explains what is measured', async () => {
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Dashboard);
    const http = TestBed.inject(HttpTestingController);
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne((request) => request.url.endsWith('/growth/clients'))
      .flush({
        from: '2026-10-16',
        to: '2026-11-14',
        rows: [
          { client: 'bazaar', visitors: 7 },
          { client: 'myket', visitors: 0 },
          { client: 'direct_apk', visitors: 3 },
          { client: 'pwa', visitors: 4 },
          { client: 'web', visitors: 5 },
        ],
      });
    for (let round = 0; round < 3; round++) {
      for (const request of http.match(() => true))
        request.flush(null, { status: 500, statusText: 'Server Error' });
      await new Promise((resolve) => setTimeout(resolve));
    }
    await fixture.whenStable();
    const table = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('table'),
    ].find((element) => element.textContent?.includes('APK'));
    expect(table).toBeDefined();
    if (!table) throw new Error('App distribution table is missing');
    expect(table.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(table.textContent).toContain('کافه‌بازار');
    expect(table.textContent).toContain('مایکت');
    expect(table.textContent).toContain('۰');
    expect(table.textContent).toContain('PWA');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '#account-activation',
      ),
    ).not.toBeNull();
    http.verify();
  });
  it('lists each channel with its churn and never-active share, then the total', async () => {
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Dashboard);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http
      .expectOne((request) => request.url.endsWith('/growth/churn'))
      .flush({
        inactiveDays: 14,
        from: '2026-08-10',
        to: '2026-11-07',
        totals: { signups: 39, mature: 28, churned: 13, neverActive: 4 },
        rows: [
          {
            source: 'telegram',
            medium: 'social',
            signups: 31,
            mature: 24,
            churned: 10,
            neverActive: 3,
          },
          {
            source: 'direct',
            medium: 'unknown',
            signups: 8,
            mature: 4,
            churned: 3,
            neverActive: 1,
          },
        ],
      });
    // The dashboard's other sections fail; they show their own retry buttons.
    for (let round = 0; round < 3; round++) {
      for (const request of http.match(() => true))
        request.flush(null, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    await fixture.whenStable();
    const table = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('table'),
    ].find((t) => t.textContent?.includes('telegram / social'));
    expect(table).toBeTruthy();
    const rows = [...table!.querySelectorAll('tbody tr')].map((row) =>
      row.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('telegram / social');
    expect(rows[0]).toContain('۴۱٫۷٪'); // 10 of 24 churned
    expect(rows[0]).toContain('(۱۰/۲۴)');
    expect(rows[1]).toContain('۷۵٪'); // 3 of 4
    expect(rows[2]).toContain('جمع همهٔ کانال‌ها');
    // A failed section (here every other one) shows its retry button instead of freezing the page.
    expect(fixture.nativeElement.textContent).toContain(
      'دریافت دوباره آمار نگهداشت',
    );

    const select = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLSelectElement>('#retention-channel')!;
    select.value = 'source=telegram&medium=social';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    TestBed.tick();
    http
      .expectOne((request) =>
        request.url.endsWith(
          '/growth/retention-cohorts?source=telegram&medium=social',
        ),
      )
      .flush([]);

    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    TestBed.tick();
    http
      .expectOne((request) => request.url.endsWith('/growth/retention-cohorts'))
      .flush([]);
  });

  it('groups reports into tabs so only one section is visible at a time', async () => {
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Dashboard);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    for (let round = 0; round < 3; round++) {
      for (const request of http.match(() => true))
        request.flush(null, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const triggers = [
      ...el.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ];
    expect(triggers.map((b) => b.textContent?.trim())).toEqual([
      'خلاصه و جذب',
      'شروع و اعلان',
      'فعال‌سازی و بازگشت',
      'کانال‌ها و کمپین‌ها',
      'نسخه‌ها و دستگاه‌ها',
    ]);

    const visiblePanels = () =>
      [...el.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(
        (panel) => !panel.hidden,
      );
    expect(visiblePanels()).toHaveLength(1);
    expect(visiblePanels()[0].textContent).toContain('جذب و ثبت‌نام');

    triggers[4].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(visiblePanels()).toHaveLength(1);
    expect(visiblePanels()[0].textContent).toContain(
      'استفاده به تفکیک نسخهٔ برنامه',
    );
  });

  it('shows SMS delivery counts alongside accepted, legacy untracked and 48h return counts', async () => {
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Dashboard);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne((request) => request.url.endsWith('/growth/sms-notices'))
      .flush({
        days: 30,
        returnHours: 48,
        reachableNow: 12,
        rows: [
          {
            kind: 'ACCOUNT_READY',
            sent: 10,
            delivered: 6,
            failed: 1,
            pending: 1,
            untracked: 2,
            mature: 8,
            returned: 2,
            lastSentAt: '2026-12-07T08:00:00.000Z',
          },
          {
            kind: 'TRIAL_ENDING',
            sent: 4,
            delivered: 0,
            failed: 0,
            pending: 0,
            untracked: 4,
            mature: 4,
            returned: 0,
            lastSentAt: '2026-12-01T08:00:00.000Z',
          },
        ],
        totals: {
          sent: 14,
          delivered: 6,
          failed: 1,
          pending: 1,
          untracked: 6,
          mature: 12,
          returned: 2,
          lastSentAt: '2026-12-07T08:00:00.000Z',
        },
      });
    for (let round = 0; round < 3; round++) {
      for (const request of http.match(() => true))
        request.flush(null, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    await fixture.whenStable();

    const table = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('table'),
    ].find((element) => element.textContent?.includes('تحویل‌شده'));
    expect(table).toBeDefined();
    if (!table) throw new Error('SMS delivery table is missing');
    const bodyRows = [...table.querySelectorAll('tbody tr')];
    expect(bodyRows).toHaveLength(3);
    expect(table.textContent).toContain('پذیرفته‌شده');
    expect(table.textContent).toContain('ناموفق');
    expect(table.textContent).toContain('در انتظار/نامشخص');
    expect(table.textContent).toContain('بدون شناسه (قدیمی)');
    // ACCOUNT_READY: 6 delivered out of 8 tracked = 75%
    expect(bodyRows[0].textContent).toContain('۷۵');
    // TRIAL_ENDING: all 4 are legacy untracked -> delivered cell shows em-dash, untracked shows ۴
    expect(bodyRows[1].textContent).toContain('—');
    expect(bodyRows[1].textContent).toContain('۴');
    http.verify();
  });
});
