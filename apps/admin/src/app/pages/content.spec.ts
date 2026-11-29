import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Content } from './content';

describe('Admin Content page', () => {
  it('shows an error with retry, not zero, when the dialogue report fails', async () => {
    TestBed.configureTestingModule({
      imports: [Content],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Content);
    const http = TestBed.inject(HttpTestingController);
    const el = fixture.nativeElement as HTMLElement;
    const usage = () =>
      http.expectOne((req) => req.url.endsWith('/english/dialogues/usage'));
    const render = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    fixture.detectChanges();

    const failing = usage();
    for (const request of http.match(() => true)) request.flush([]);
    expect(el.textContent).not.toContain('۰ گفتگو');
    failing.flush(null, { status: 500, statusText: 'Server Error' });
    await render();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain(
      'گزارش گفتگوهای آمادهٔ شدوینگ دریافت نشد.',
    );
    expect(el.textContent).not.toContain('۰ گفتگو');
    expect(el.textContent).toContain('رژیم‌ها');

    [...el.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('تلاش دوباره'))!
      .click();
    TestBed.tick();
    usage().flush([
      {
        slug: 'a1-cafe',
        level: 'A1',
        title: 'At the cafe',
        opens: 3,
        users: 2,
        finishes: 1,
        avgScore: 80,
        opens7d: 3,
      },
    ]);
    await render();

    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toContain('At the cafe');
    http.verify();
  });
});
