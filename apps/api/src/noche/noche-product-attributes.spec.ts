import { describe, expect, it, vi } from 'vitest';
import { NocheCache } from './noche-cache';
import { findRamFilterKeys, NocheDivarClient } from './noche-divar.client';
import {
  cleanProductQuery,
  extractPriceRange,
  extractProductAttributes,
  filterAndRankProducts,
} from './noche-product-attributes';
import {
  NocheShoppingClient,
  type NocheFetchFn,
} from './noche-shopping.client';
import { interpretUnderstanding } from './noche-understand.service';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('PG-087 price-range and attribute parsing', () => {
  it('parses floor, ceiling and reversed range in Persian digits (owner gaming laptop example)', () => {
    const prompt =
      'ی لپتاپ میخوام تا سقف ۲۵۰ میلیون ک بتونم باهاش بازی هم انجام بدم و کف قیمت ۱۵۰ میلیون';
    const range = extractPriceRange(prompt);
    expect(range.minPriceToman).toBe(150_000_000);
    expect(range.maxPriceToman).toBe(250_000_000);

    const attrs = extractProductAttributes(prompt);
    expect(attrs).toEqual({
      category: 'laptop',
      gaming: true,
      discreteGpu: true,
    });

    const query = cleanProductQuery(range.remainder, attrs);
    expect(query).toContain('لپ تاپ');
    expect(query).toContain('گیمینگ');
    expect(query).not.toContain('250');
    expect(query).not.toContain('150');
  });

  it('parses floor-only, ceiling-only, and range phrases accurately', () => {
    expect(extractPriceRange('لپتاپ کف قیمت ۱۵۰ میلیون')).toMatchObject({
      minPriceToman: 150_000_000,
    });
    expect(
      extractPriceRange('لپتاپ کف قیمت ۱۵۰ میلیون').maxPriceToman,
    ).toBeUndefined();

    expect(extractPriceRange('لپتاپ حداقل 120 میلیون')).toMatchObject({
      minPriceToman: 120_000_000,
    });
    expect(extractPriceRange('گوشی بالای ۳۰ میلیون')).toMatchObject({
      minPriceToman: 30_000_000,
    });
    expect(extractPriceRange('لپتاپ ۱۵۰ میلیون به بالا')).toMatchObject({
      minPriceToman: 150_000_000,
    });

    expect(extractPriceRange('گوشی زیر ۲۵ میلیون')).toMatchObject({
      maxPriceToman: 25_000_000,
    });
    expect(extractPriceRange('گوشی تا سقف ۵۰ میلیون')).toMatchObject({
      maxPriceToman: 50_000_000,
    });

    expect(extractPriceRange('لپتاپ از ۱۵۰ تا ۲۵۰ میلیون')).toMatchObject({
      minPriceToman: 150_000_000,
      maxPriceToman: 250_000_000,
    });
    expect(extractPriceRange('لپتاپ بین 150 و 250 میلیون')).toMatchObject({
      minPriceToman: 150_000_000,
      maxPriceToman: 250_000_000,
    });
    expect(extractPriceRange('لپتاپ 150-250 میلیون')).toMatchObject({
      minPriceToman: 150_000_000,
      maxPriceToman: 250_000_000,
    });
    expect(extractPriceRange('هندزفری ۵۰۰ هزار تا ۱.۵ میلیون')).toMatchObject({
      minPriceToman: 500_000,
      maxPriceToman: 1_500_000,
    });
  });

  it('does not confuse non-price numbers with budgets', () => {
    const res = extractPriceRange('سفر برای ۲ نفر از ۵ روز دیگه');
    expect(res.minPriceToman).toBeUndefined();
    expect(res.maxPriceToman).toBeUndefined();
  });

  it('extracts GPU, RAM and explicit Apple preferences', () => {
    expect(extractProductAttributes('لپ تاپ گرافیک مجزا رم ۱۶ گیگ')).toEqual({
      category: 'laptop',
      discreteGpu: true,
      minRamGb: 16,
    });
    expect(extractProductAttributes('مک بوک پرو رم ۳۲')).toEqual({
      category: 'laptop',
      wantsApple: true,
      minRamGb: 32,
    });
  });

  it('filters out MacBook Neo and office laptops for gaming while keeping RTX / gaming models', () => {
    const sample = [
      {
        title:
          'لپ‌تاپ اپل مدل MacBook Neo، پارت‌نامبر LLA، پردازنده Apple A18 Pro، رم 8GB',
        priceToman: 221_890_000,
      },
      {
        title:
          'لپ‌تاپ لنوو مدل IdeaPad Slim 3 15IRH10 با پردازنده Core i7-13620H و 16GB رم DDR5',
        priceToman: 225_000_000,
      },
      {
        title:
          'لپ‌تاپ ایسوس مدل Vivobook 15 X1504VA با پردازنده Core i7-1355U و 8GB رم',
        priceToman: 198_000_000,
      },
      {
        title:
          'لپ‌تاپ اچ‌ پی مدل Victus 15 fa2013dx با پردازنده Core i5-13420H، گرافیک RTX3050 6GB و 144 هرتز',
        priceToman: 243_266_600,
      },
      {
        title:
          'لپ تاپ 15.6 اینچی ایسر مدل Aspire 7 A715-79G-Core 5 210H-RTX3050 4GB-16GB DDR4-FHD 144Hz',
        priceToman: 248_999_000,
      },
    ];

    const filtered = filterAndRankProducts(sample, {
      category: 'laptop',
      gaming: true,
      discreteGpu: true,
    });

    expect(filtered.excludedCount).toBe(3);
    expect(filtered.items.map((i) => i.title)).toEqual([
      expect.stringContaining('Victus 15'),
      expect.stringContaining('Aspire 7'),
    ]);
    expect(filtered.items.some((i) => /MacBook Neo/i.test(i.title))).toBe(
      false,
    );
  });

  it('excludes laptops below requested minimum RAM when RAM is stated in the title', () => {
    const sample = [
      {
        title: 'ASUS TUF Gaming A15 RTX 4050 8GB RAM',
        priceToman: 190_000_000,
      },
      { title: 'Lenovo LOQ 15 RTX 4050 16GB DDR5', priceToman: 210_000_000 },
    ];
    const filtered = filterAndRankProducts(sample, {
      category: 'laptop',
      gaming: true,
      discreteGpu: true,
      minRamGb: 16,
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0].title).toContain('LOQ 15');
  });

  it('maps minimum RAM to Divar laptops filter form keys', () => {
    const form = {
      schema: {
        ui_schema: [
          {
            field: { key: 'ram_memory', type: 'repeated_string' },
            options: [
              { key: '۸ گیگابایت', title: '۸ گیگابایت' },
              { key: '۱۶ گیگابایت', title: '۱۶ گیگابایت' },
              { key: '۳۲ گیگابایت', title: '۳۲ گیگابایت' },
              { key: 'غیره', title: 'غیره' },
            ],
          },
        ],
      },
    };
    expect(findRamFilterKeys(form, 16)).toEqual(['۱۶ گیگابایت', '۳۲ گیگابایت']);
  });
});

describe('PG-087 client and understanding integration', () => {
  it('scans Digikala relevance pages 1..3 for attribute queries and drops MacBook Neo & out-of-range items', async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('api.digikala.com')) {
        const page = new URL(url).searchParams.get('page');
        const products =
          page === '1'
            ? [
                {
                  id: 1,
                  title_fa: 'لپ‌تاپ اپل مدل MacBook Neo Apple A18 Pro رم 8GB',
                  default_variant: { price: { selling_price: 2_218_900_000 } },
                },
                {
                  id: 2,
                  title_fa: 'لپ‌تاپ اچ‌پی Victus 15 RTX3050 6GB 144Hz',
                  default_variant: { price: { selling_price: 2_432_666_000 } },
                },
                {
                  id: 3,
                  title_fa: 'لپ‌تاپ ارزان RTX 2050 گیمینگ',
                  default_variant: { price: { selling_price: 1_100_000_000 } },
                },
              ]
            : page === '3'
              ? [
                  {
                    id: 4,
                    title_fa: 'لپ‌تاپ ایسر Aspire 7 A715 RTX3050 4GB 16GB DDR4',
                    default_variant: {
                      price: { selling_price: 2_489_990_000 },
                    },
                  },
                ]
              : [];
        return jsonResponse({
          data: {
            widgets: products.map((data) => ({ type: 'product', data })),
          },
        });
      }
      return jsonResponse({ results: [] });
    });

    const client = new NocheShoppingClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const result = await client.search(
      {
        query: 'لپ تاپ گیمینگ',
        minPriceToman: 150_000_000,
        maxPriceToman: 250_000_000,
        sort: 'cheapest',
      },
      {
        attributes: { category: 'laptop', gaming: true, discreteGpu: true },
      },
    );

    expect(
      seenUrls.some(
        (u) => u.includes('api.digikala.com') && !u.includes('sort=20'),
      ),
    ).toBe(true);
    expect(seenUrls.some((u) => u.includes('price%5Bmin%5D=1500000000'))).toBe(
      true,
    );
    expect(seenUrls.some((u) => u.includes('price%5Bmax%5D=2500000000'))).toBe(
      true,
    );
    expect(result.items).toHaveLength(2);
    expect(result.items.map((i) => i.title)).toEqual([
      expect.stringContaining('Victus 15'),
      expect.stringContaining('Aspire 7'),
    ]);
  });

  it('applies Divar ram_memory filter form and strips MacBook Neo on gaming searches', async () => {
    let sentSearchBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/places/cities')) {
          return jsonResponse({
            cities: [{ id: 1, name: 'تهران', slug: 'tehran' }],
          });
        }
        if (url.includes('/postlist/w/filters')) {
          return jsonResponse({
            data: [
              {
                field: { key: 'ram_memory', type: 'repeated_string' },
                options: [
                  { key: '۸ گیگابایت', title: '۸ گیگابایت' },
                  { key: '۱۶ گیگابایت', title: '۱۶ گیگابایت' },
                  { key: '۳۲ گیگابایت', title: '۳۲ گیگابایت' },
                ],
              },
            ],
          });
        }
        sentSearchBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          list_widgets: [
            {
              widget_type: 'POST_ROW',
              data: {
                token: 'mac-1',
                title: 'مک‌بوک نئو Apple A18 Pro',
                middle_description_text: '۲۲۰,۰۰۰,۰۰۰ تومان',
              },
            },
            {
              widget_type: 'POST_ROW',
              data: {
                token: 'legion-1',
                title: 'لپ‌تاپ لنوو Legion 5 RTX 4060 رم ۱۶',
                middle_description_text: '۲۳۵,۰۰۰,۰۰۰ تومان',
              },
            },
            {
              widget_type: 'POST_ROW',
              data: {
                token: 'cheap-1',
                title: 'لپ‌تاپ گیمینگ RTX 2050',
                middle_description_text: '۱۱۵,۰۰۰,۰۰۰ تومان',
              },
            },
          ],
        });
      },
    );

    const client = new NocheDivarClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const result = await client.search(
      {
        query: 'لپ تاپ گیمینگ',
        city: 'تهران',
        category: 'laptops',
        minPriceToman: 150_000_000,
        maxPriceToman: 250_000_000,
      },
      {
        attributes: {
          category: 'laptop',
          gaming: true,
          discreteGpu: true,
          minRamGb: 16,
        },
      },
    );

    expect(sentSearchBody).toMatchObject({
      search_data: {
        form_data: {
          data: {
            category: { str: { value: 'laptops' } },
            ram_memory: {
              repeated_string: { value: ['۱۶ گیگابایت', '۳۲ گیگابایت'] },
            },
            price: {
              number_range: {
                minimum: '150000000',
                maximum: '250000000',
              },
            },
          },
        },
      },
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe('legion-1');
  });

  it('backfills missing minPriceToman/maxPriceToman from user text in interpretUnderstanding', () => {
    const res = interpretUnderstanding(
      {
        kind: 'shopping',
        summary: 'لپ تاپ گیمینگ',
        query: 'لپ تاپ گیمینگ',
        maxPriceToman: 250_000_000,
        minPriceToman: null,
        sort: 'cheapest',
      },
      '2026-12-24',
      'shopping',
      'ی لپتاپ میخوام تا سقف ۲۵۰ میلیون ک بتونم باهاش بازی هم انجام بدم و کف قیمت ۱۵۰ میلیون',
    );
    expect(res.kind).toBe('shopping');
    if (res.kind !== 'shopping') return;
    expect(res.shopping.minPriceToman).toBe(150_000_000);
    expect(res.shopping.maxPriceToman).toBe(250_000_000);
  });
});
