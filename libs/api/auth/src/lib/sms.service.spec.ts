import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { iranMobile } from '@all-in-one/shared/schemas';
import {
  FARAZ_API,
  FARAZ_SEND_REQUEST_API,
  FARAZ_SIMPLE_API,
  SmsService,
  extractFarazMessageId,
  latinDigits,
  mapFarazItemStatus,
  smsDate,
  smsRecipient,
  smsTemplateReady,
} from './sms.service';

const KEY = 'test-only-faraz-key';
const service = (config: Record<string, string> = {}) =>
  new SmsService(
    new ConfigService({
      SMS_ENABLED: 'true',
      FARAZ_SMS_API_KEY: KEY,
      ...config,
    }),
  );

function reply(status: number, body: unknown) {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('SmsService (Faraz)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is off without the switch or the key, and sends nothing', async () => {
    const fetchMock = reply(200, {});
    for (const config of [
      { SMS_ENABLED: 'false' },
      { FARAZ_SMS_API_KEY: ' ' },
    ]) {
      const sms = service(config);
      expect(sms.enabled).toBe(false);
      await expect(
        sms.send('AUTH_CODE', '+989121234567', {
          code: '123456',
          minutes: '5',
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      sms.notify('SUBSCRIPTION_ACTIVATED', '+989121234567', {
        plan: 'ماهانه',
        expiry_date: '1405/09/16',
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the approved pattern from the account line with the key as Api-Key', async () => {
    const fetchMock = reply(201, {
      status: 'success',
      data: 1,
      messages: null,
    });
    await service().send('SUBSCRIPTION_ACTIVATED', '+989121234567', {
      plan: 'ماهانه',
      expiry_date: '1405/09/16',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(FARAZ_API);
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Api-Key': KEY,
    });
    expect(JSON.parse(init.body)).toEqual({
      code: 'K1pz92FHPc',
      attributes: { plan: 'ماهانه', expiry_date: '1405/09/16' },
      recipient: '09121234567',
      line_number: '3000505',
      number_format: 'english',
    });
  });

  it('fails without exposing the key or the code when Faraz refuses', async () => {
    const warn = vi.spyOn(
      (service() as unknown as { logger: { warn: () => void } }).logger,
      'warn',
    );
    for (const [status, body] of [
      [401, { status: 'error', data: null, message: 'Unauthorized' }],
      [
        422,
        {
          status: 'error',
          data: null,
          messages: { recipient: ['09121234567 is invalid'] },
        },
      ],
      [
        200,
        { status: 'error', data: null, messages: 'pattern 654321 not found' },
      ],
    ] as const) {
      reply(status, body);
      const sms = service();
      const logged = vi.spyOn(
        (sms as unknown as { logger: { warn: (m: string) => void } }).logger,
        'warn',
      );
      await expect(
        sms.send('AUTH_CODE', '+989121234567', {
          code: '654321',
          minutes: '5',
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      const message = String(logged.mock.calls[0]?.[0]);
      expect(message).toContain('AUTH_CODE failed');
      expect(message).not.toContain(KEY);
      expect(message).not.toContain('654321');
      expect(message).not.toContain('912');
      expect(message).toMatch(
        /HTTP (401 Unauthorized|422 recipient|200 pattern)/,
      );
    }
    warn.mockRestore();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(KEY)));
    await expect(
      service().send('AUTH_CODE', '+989121234567', {
        code: '123456',
        minutes: '5',
      }),
    ).rejects.toThrow('پیامک ارسال نشد');
  });

  it('never lets a failed notice escape', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(() =>
      service().notify('SUBSCRIPTION_ACTIVATED', '+989121234567', {
        plan: 'ماهانه',
        expiry_date: '1405/09/16',
      }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('writes %expiry_date% as a Tehran Solar Hijri day with Latin digits', () => {
    expect(smsDate(new Date('2026-11-07T12:00:00Z'))).toBe('1405/08/16');
    // 22:00 UTC is already the next day in Tehran.
    expect(smsDate(new Date('2026-12-06T22:00:00Z'))).toBe('1405/09/16');
  });

  it('marks all four approved informational patterns ready and sends their exact Faraz codes', async () => {
    expect(smsTemplateReady('COMEBACK')).toBe(false);
    const cases = [
      ['ACCOUNT_READY', 'EkV3od7vUW', {}],
      ['FIRST_STEP', 'F2bVOXrsTw', {}],
      ['DAILY_SUMMARY', 'eICfcvBClP', { count: '5' }],
      ['TRIAL_ENDING', 'am2ahldXzr', { days: '1' }],
    ] as const;
    for (const [template, code, attributes] of cases) {
      expect(smsTemplateReady(template)).toBe(true);
      const fetchMock = reply(200, {
        status: 'success',
        data: 1,
        messages: null,
      });
      await service().send(template, '+989121234567', attributes as never);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(FARAZ_API);
      expect(JSON.parse(init.body)).toEqual({
        code,
        attributes,
        recipient: '09121234567',
        line_number: '3000505',
        number_format: 'english',
      });
    }
  });

  it('returns the Faraz send_request id from pattern and simple sends', async () => {
    reply(200, { status: 'success', data: 38083615, messages: null });
    expect(await service().send('ACCOUNT_READY', '+989121234567', {})).toBe(
      '38083615',
    );

    reply(200, { status: 'success', data: { id: 38027927 }, message: '' });
    expect(await service().sendText('09121234567', 'تست')).toBe('38027927');

    expect(extractFarazMessageId({ send_request_id: '991' })).toBe('991');
    expect(extractFarazMessageId(null)).toBeNull();
  });

  it('maps Faraz delivery statuses and polls send_request items without leaking secrets', async () => {
    expect(mapFarazItemStatus('delivered')).toBe('DELIVERED');
    expect(mapFarazItemStatus('blacklist')).toBe('FAILED');
    expect(mapFarazItemStatus('delivery-failure')).toBe('FAILED');
    expect(mapFarazItemStatus('send-failure')).toBe('FAILED');
    expect(mapFarazItemStatus('system-error')).toBe('FAILED');
    expect(mapFarazItemStatus('sent')).toBe('PENDING');
    expect(mapFarazItemStatus('in-queue')).toBe('PENDING');
    expect(mapFarazItemStatus('not-started')).toBe('PENDING');
    expect(mapFarazItemStatus('delivery-undetermined')).toBe('UNKNOWN');

    const deliveredAt = '2026-12-07T11:56:59.000000Z';
    const fetchMock = reply(200, {
      status: 'success',
      data: { data: [{ status: 'delivered', updated_at: deliveredAt }] },
    });
    const res = await service().checkDelivery('38083615');
    expect(res).toEqual({
      status: 'DELIVERED',
      deliveredAt: new Date(deliveredAt),
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${FARAZ_SEND_REQUEST_API}/38083615/items`,
    );
    expect(fetchMock.mock.calls[0][1].headers['Api-Key']).toBe(KEY);

    // Fallback to send_request when items array is empty (e.g. rejected before dispatch).
    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: 'success', data: { data: [] } }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'success',
            data: { sendRequest: { status: 'rejected' } },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fallbackFetch);
    expect(await service().checkDelivery('38083616')).toEqual({
      status: 'FAILED',
      deliveredAt: null,
    });

    // Rejects invalid ids or disabled SMS without calling fetch.
    const unused = reply(200, {});
    expect(await service().checkDelivery('../bad')).toBeNull();
    expect(
      await service({ SMS_ENABLED: 'false' }).checkDelivery('38083615'),
    ).toBeNull();
    expect(unused).not.toHaveBeenCalled();

    // Never leaks the key on HTTP failure.
    const sms = service();
    const logged = vi.spyOn(
      (sms as unknown as { logger: { warn: (m: string) => void } }).logger,
      'warn',
    );
    reply(500, { status: 'error', message: KEY });
    expect(await sms.checkDelivery('38083615')).toBeNull();
    expect(String(logged.mock.calls[0]?.[0])).not.toContain(KEY);
  });
});

describe('SmsService plain text (no pattern)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const TEXT = 'یادآوری: مرور امروز کارت‌هایت آماده است.';
  const ok = () =>
    reply(200, { status: 'success', data: { id: 1 }, messages: null });
  const sent = (fetchMock: ReturnType<typeof vi.fn>) => {
    const [url, init] = fetchMock.mock.calls[0];
    return { url, init, body: JSON.parse(init.body) };
  };

  it('posts the text to /sms/simple with the key as Api-Key and the Gam payload', async () => {
    const fetchMock = ok();
    await service().sendText('+989121234567', `  ${TEXT}  `);
    const { url, init, body } = sent(fetchMock);
    expect(url).toBe(FARAZ_SIMPLE_API);
    expect(url).toBe('https://api.iranpayamak.com/ws/v1/sms/simple');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Api-Key': KEY,
    });
    expect(body).toEqual({
      text: TEXT,
      line_number: '3000505',
      recipients: ['09121234567'],
      number_format: 'english',
      schedule: null,
    });
  });

  it.each([
    ['+989121234567', '09121234567'],
    ['00989121234567', '09121234567'],
    ['989121234567', '09121234567'],
    ['9121234567', '09121234567'],
    ['09121234567', '09121234567'],
    ['۰۹۱۲۱۲۳۴۵۶۷', '09121234567'],
    ['٠٩١٢١٢٣٤٥٦٧', '09121234567'],
    ['+۹۸ ۹۱۲-۱۲۳-۴۵۶۷', '09121234567'],
  ])('normalizes recipient %s', async (input, expected) => {
    expect(smsRecipient(input)).toBe(expected);
    const fetchMock = ok();
    await service().sendText(input, TEXT);
    expect(sent(fetchMock).body.recipients).toEqual([expected]);
  });

  it('converts Persian and Arabic digits to Latin', () => {
    expect(latinDigits('۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩ abc')).toBe(
      '0123456789 0123456789 abc',
    );
  });

  it('uses FARAZ_SMS_SIMPLE_SENDER, then FARAZ_SMS_SENDER, then the public line', async () => {
    const cases: [Record<string, string>, string][] = [
      [
        {
          FARAZ_SMS_SIMPLE_SENDER: '۹۰۰۰۱۲۳۴',
          FARAZ_SMS_SENDER: '3000999',
        },
        '90001234',
      ],
      [
        { FARAZ_SMS_SIMPLE_SENDER: ' ', FARAZ_SMS_SENDER: '3000999' },
        '3000999',
      ],
      [{ FARAZ_SMS_SENDER: '+983000999' }, '3000999'],
      [{}, '3000505'],
    ];
    for (const [config, line] of cases) {
      const fetchMock = ok();
      await service(config).sendText('09121234567', TEXT);
      expect(sent(fetchMock).body.line_number).toBe(line);
    }
  });

  it('keeps the pattern line on FARAZ_SMS_SENDER when a simple line is set', async () => {
    const fetchMock = ok();
    await service({ FARAZ_SMS_SIMPLE_SENDER: '90001234' }).send(
      'AUTH_CODE',
      '+989121234567',
      { code: '123456', minutes: '5' },
    );
    expect(sent(fetchMock).url).toBe(FARAZ_API);
    expect(sent(fetchMock).body.line_number).toBe('3000505');
  });

  it('sends nothing when SMS is off or the text or number is empty', async () => {
    const fetchMock = ok();
    for (const config of [
      { SMS_ENABLED: 'false' },
      { FARAZ_SMS_API_KEY: ' ' },
    ]) {
      await expect(
        service(config).sendText('09121234567', TEXT),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      service(config).notifyText('09121234567', TEXT);
    }
    for (const text of ['', '   ', '\n\t']) {
      await expect(
        service().sendText('09121234567', text),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      service().notifyText('09121234567', text);
    }
    await expect(service().sendText(' ', TEXT)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    service().notifyText(null, TEXT);
    service().notifyText(undefined, TEXT);
    service().notifyText('', TEXT);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails without exposing the key, number or text', async () => {
    for (const [status, body, expected] of [
      [
        401,
        { status: 'error', message: 'Unauthorized' },
        /^SMS text failed: HTTP 401$/,
      ],
      [
        422,
        {
          status: 'error',
          messages: { recipients: ['09121234567 bad'], text: [TEXT] },
        },
        /^SMS text failed: HTTP 422 recipients,text$/,
      ],
      [
        200,
        { status: 'error', messages: `«${TEXT}» rejected for 09121234567` },
        /^SMS text failed: HTTP 200$/,
      ],
      [500, 'not json', /^SMS text failed: HTTP 500$/],
    ] as const) {
      reply(status, body);
      const sms = service();
      const logged = vi.spyOn(
        (sms as unknown as { logger: { warn: (m: string) => void } }).logger,
        'warn',
      );
      await expect(sms.sendText('+989121234567', TEXT)).rejects.toThrow(
        'پیامک ارسال نشد',
      );
      const message = String(logged.mock.calls[0]?.[0]);
      expect(message).toMatch(expected);
      expect(message).not.toContain(KEY);
      expect(message).not.toContain('912');
      expect(message).not.toContain('یادآوری');
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error(`${KEY} 09121234567 ${TEXT}`)),
    );
    const sms = service();
    const logged = vi.spyOn(
      (sms as unknown as { logger: { warn: (m: string) => void } }).logger,
      'warn',
    );
    await expect(sms.sendText('09121234567', TEXT)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(logged).toHaveBeenCalledWith('SMS text failed: unreachable');
  });

  it('notifyText sends in the background and never lets a failure escape', async () => {
    const fetchMock = ok();
    expect(service().notifyText('+989121234567', TEXT)).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent(fetchMock).body.recipients).toEqual(['09121234567']);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(() => service().notifyText('+989121234567', TEXT)).not.toThrow();
    reply(500, { status: 'error' });
    expect(() => service().notifyText('+989121234567', TEXT)).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('iranMobile', () => {
  it.each([
    ['09121234567', '+989121234567'],
    ['9121234567', '+989121234567'],
    ['+98 912 123 4567', '+989121234567'],
    ['00989121234567', '+989121234567'],
    ['۰۹۱۲۱۲۳۴۵۶۷', '+989121234567'],
    ['0912-123-4567', '+989121234567'],
  ])('reads %s', (input, expected) => {
    expect(iranMobile(input)).toBe(expected);
  });

  it.each(['02112345678', '0912123456', '+14155550100', '0912123456789', ''])(
    'rejects %s',
    (input) => {
      expect(iranMobile(input)).toBeNull();
    },
  );
});
