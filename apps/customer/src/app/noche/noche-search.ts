import type {
  NocheDivarCategory,
  NocheDivarResult,
  NocheShoppingItem,
  NocheShoppingResult,
  NocheTravelRangeResult,
  NocheTravelResult,
} from '@all-in-one/shared/schemas';

export const NOCHE_SOURCE_LABELS = {
  digikala: 'دیجی‌کالا',
  torob: 'ترب',
  divar: 'دیوار',
  alibaba: 'علی‌بابا',
  prices: 'طلا و ارز',
} as const;

export type NocheSearchSource = keyof typeof NOCHE_SOURCE_LABELS;
export const NOCHE_SEARCH_SOURCES = Object.keys(
  NOCHE_SOURCE_LABELS,
) as NocheSearchSource[];

export const DIVAR_CATEGORY_LABELS: Record<NocheDivarCategory, string> = {
  'real-estate': 'همهٔ املاک',
  'apartment-sell': 'خرید آپارتمان',
  'apartment-rent': 'اجارهٔ آپارتمان',
  vehicles: 'همهٔ وسایل نقلیه',
  cars: 'خودرو',
  motorcycles: 'موتورسیکلت',
  'electronic-devices': 'همهٔ کالای دیجیتال',
  'mobile-phones': 'موبایل',
  laptops: 'لپ‌تاپ',
  'home-kitchen': 'خانه و آشپزخانه',
  services: 'خدمات',
  'tools-materials-equipment': 'ابزار و تجهیزات',
  jobs: 'استخدام',
};

export type NocheTripResult = NocheTravelResult | NocheTravelRangeResult;

export interface NocheCatalogResult {
  query: string;
  sort: 'relevance' | 'cheapest';
  searchedCatalog: boolean;
  showPrices: boolean;
  shopping?: NocheShoppingResult;
  divar?: NocheDivarResult;
  travel?: NocheTripResult;
  warnings: string[];
}

interface CatalogItem extends Pick<
  NocheShoppingItem,
  'title' | 'url' | 'imageUrl' | 'rating'
> {
  id: string;
  source: NocheShoppingItem['source'] | 'divar';
  priceToman?: number;
  priceText?: string;
  detail?: string;
  placeText?: string;
}

export function catalogItems(result: NocheCatalogResult | null): CatalogItem[] {
  const shopping = (result?.shopping?.items ?? []).map((item) => ({
    ...item,
    id: `${item.source}:${item.id}`,
    detail: item.shopText,
  }));
  const ads: CatalogItem[] = (result?.divar?.items ?? []).map((item) => ({
    ...item,
    id: `divar:${item.id}`,
    source: 'divar',
  }));

  if (result?.sort === 'cheapest') {
    return [...shopping, ...ads].sort(
      (a, b) => (a.priceToman ?? Infinity) - (b.priceToman ?? Infinity),
    );
  }

  // Keep the search engine's order within each source and give each source a turn.
  const groups = [
    shopping.filter((item) => item.source === 'digikala'),
    shopping.filter((item) => item.source === 'torob'),
    ads,
  ];
  return Array.from(
    { length: Math.max(...groups.map((group) => group.length)) },
    (_, index) =>
      groups.flatMap((group) => (group[index] ? [group[index]] : [])),
  ).flat();
}
