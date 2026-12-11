import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { isPrivateAddress } from '@all-in-one/api/ai';
import { PrismaService } from '@all-in-one/api/db';
import {
  defaultNochePricePrefs,
  MAX_NOCHE_CUSTOM_PRICE_SOURCES,
  NOCHE_BUILTIN_PRICE_SOURCES,
  NOCHE_PRICE_IDS,
  NOCHE_PRICE_SOURCE_CATALOG,
  type NocheBuiltinPriceSourceId,
  type NocheCustomPriceSource,
  type NochePriceAdapterId,
  type NochePriceCardPref,
  type NochePricePrefsDto,
  type NochePriceSourceInfo,
  type UpdateNochePricePrefsInput,
  updateNochePricePrefsSchema,
} from '@all-in-one/shared/schemas';

export const NOCHE_DNS_LOOKUP = Symbol('NOCHE_DNS_LOOKUP');
export type NocheDnsLookupFn = (
  hostname: string,
) => Promise<ReadonlyArray<{ address: string }>>;

const BUILTIN_MAP = new Map(
  NOCHE_PRICE_SOURCE_CATALOG.map((meta) => [meta.id, meta]),
);

const LEGACY_CHAND_SOURCE_ID = 'chand';
const ALANCHAND_SUPPORTED_IDS = new Set<string>(
  BUILTIN_MAP.get('alanchand')?.supportedIds ?? [],
);

/**
 * Migrates stored prefs that referenced the removed `chand` source (PG-061):
 * maps `chand` to `alanchand` (or default `tgju` for assets AlanChand does not quote)
 * without discarding other saved cards, sources or custom websites.
 */
export function migrateLegacyPricePrefs(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if (
    !Array.isArray(record['enabledSources']) ||
    !Array.isArray(record['cards'])
  ) {
    return raw;
  }

  let changed = false;
  const enabledSources: unknown[] = [];
  const seenEnabled = new Set<unknown>();
  const addEnabled = (id: unknown) => {
    if (seenEnabled.has(id)) return;
    seenEnabled.add(id);
    enabledSources.push(id);
  };

  for (const src of record['enabledSources']) {
    if (src === LEGACY_CHAND_SOURCE_ID) {
      changed = true;
      addEnabled('alanchand');
    } else {
      addEnabled(src);
    }
  }

  const cards = record['cards'].map((card) => {
    if (!card || typeof card !== 'object' || Array.isArray(card)) return card;
    const item = card as Record<string, unknown>;
    if (item['sourceId'] !== LEGACY_CHAND_SOURCE_ID) return card;
    changed = true;
    const target =
      typeof item['id'] === 'string' && ALANCHAND_SUPPORTED_IDS.has(item['id'])
        ? 'alanchand'
        : 'tgju';
    addEnabled(target);
    return { ...item, sourceId: target };
  });

  return changed ? { ...record, enabledSources, cards } : raw;
}

const RESERVED_LOCAL_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
]);

/** Matches a safe public HTTPS host to a built-in live rate adapter, or 'link'. */
export function resolvePriceAdapter(
  host: string,
): NochePriceAdapterId | 'link' {
  const lower = host.toLowerCase();
  for (const meta of NOCHE_PRICE_SOURCE_CATALOG) {
    if (lower === meta.host || lower.endsWith(`.${meta.host}`)) {
      return meta.adapter;
    }
  }
  return 'link';
}

function defaultDnsLookup(
  hostname: string,
): Promise<ReadonlyArray<{ address: string }>> {
  return dnsLookup(hostname, { all: true });
}

/**
 * Validates a user-supplied custom price source URL against SSRF (PG-057):
 * HTTPS only, no credentials/ports, no private/loopback IP or local TLD, and
 * every resolved DNS address must be public.
 */
export async function validateSafeCustomSourceUrl(
  rawUrl: string,
  lookupFn: NocheDnsLookupFn = defaultDnsLookup,
): Promise<{ url: string; host: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestException(
      'نشانی منبع معتبر نیست؛ باید با https:// شروع شود.',
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException('نشانی منبع فقط می‌تواند با https:// باشد.');
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException(
      'نشانی منبع نباید شامل نام کاربری یا رمز باشد.',
    );
  }
  if (parsed.port) {
    throw new BadRequestException('نشانی منبع نباید پورت سفارشی داشته باشد.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    RESERVED_LOCAL_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    (!isIP(host) && !host.includes('.'))
  ) {
    throw new BadRequestException(
      'نشانی منبع باید یک دامنهٔ عمومی معتبر باشد.',
    );
  }

  if (isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new BadRequestException(
        'این نشانی به شبکهٔ داخلی دسترسی دارد و مجاز نیست.',
      );
    }
    return { url: parsed.toString(), host };
  }

  let resolved: ReadonlyArray<{ address: string }>;
  try {
    resolved = await lookupFn(host);
  } catch {
    throw new BadRequestException(
      `دامنهٔ «${host}» در دسترس نیست یا پیدا نشد.`,
    );
  }

  if (
    !resolved.length ||
    resolved.some((entry) => isPrivateAddress(entry.address))
  ) {
    throw new BadRequestException(
      'این نشانی به شبکهٔ داخلی دسترسی دارد و مجاز نیست.',
    );
  }

  parsed.hash = '';
  return { url: parsed.toString(), host };
}

export function buildPriceSourceCatalog(
  prefs: NochePricePrefsDto,
): NochePriceSourceInfo[] {
  const enabledSet = new Set(prefs.enabledSources);
  const builtins: NochePriceSourceInfo[] = NOCHE_PRICE_SOURCE_CATALOG.map(
    (meta) => ({
      id: meta.id,
      label: meta.label,
      shortLabel: meta.shortLabel,
      host: meta.host,
      url: meta.url,
      builtin: true,
      adapter: meta.adapter,
      supportedIds: meta.supportedIds,
      enabled: enabledSet.has(meta.id),
    }),
  );

  const customs: NochePriceSourceInfo[] = prefs.customSources.map((src) => {
    const host = safeHost(src.url);
    const adapter = resolvePriceAdapter(host);
    const supportedIds =
      adapter === 'link'
        ? NOCHE_PRICE_IDS
        : (BUILTIN_MAP.get(adapter)?.supportedIds ?? NOCHE_PRICE_IDS);
    return {
      id: src.id,
      label: src.label,
      shortLabel: src.label,
      host,
      url: src.url,
      builtin: false,
      adapter,
      supportedIds,
      enabled: true,
    };
  });

  return [...builtins, ...customs];
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isPricePrefsCustomized(prefs: NochePricePrefsDto): boolean {
  const def = defaultNochePricePrefs();
  if (prefs.customSources.length > 0) return true;
  if (
    prefs.enabledSources.length !== def.enabledSources.length ||
    prefs.enabledSources.some((s, i) => s !== def.enabledSources[i])
  ) {
    return true;
  }
  if (prefs.cards.length !== def.cards.length) return true;
  return prefs.cards.some(
    (card, i) =>
      card.id !== def.cards[i].id || card.sourceId !== def.cards[i].sourceId,
  );
}

/**
 * Persists per-account Noocheh gold, coin & currency card selections and sources (PG-057).
 */
@Injectable()
export class NochePricePrefsService {
  private readonly lookupFn: NocheDnsLookupFn;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(NOCHE_DNS_LOOKUP) lookupFn?: NocheDnsLookupFn,
  ) {
    this.lookupFn = lookupFn ?? defaultDnsLookup;
  }

  async get(userId: string): Promise<NochePricePrefsDto> {
    const row = await this.prisma.nochePricePrefs.findUnique({
      where: { userId },
      select: { configJson: true },
    });
    if (!row) return defaultNochePricePrefs();
    const parsed = updateNochePricePrefsSchema.safeParse(
      migrateLegacyPricePrefs(row.configJson),
    );
    if (!parsed.success) return defaultNochePricePrefs();
    return this.normalizeSync(parsed.data);
  }

  async save(
    userId: string,
    input: UpdateNochePricePrefsInput,
  ): Promise<NochePricePrefsDto> {
    const normalized = await this.normalizeAndValidate(input);
    await this.prisma.nochePricePrefs.upsert({
      where: { userId },
      create: { userId, configJson: normalized as unknown as object },
      update: { configJson: normalized as unknown as object },
    });
    return normalized;
  }

  async reset(userId: string): Promise<NochePricePrefsDto> {
    await this.prisma.nochePricePrefs.deleteMany({ where: { userId } });
    return defaultNochePricePrefs();
  }

  private async normalizeAndValidate(
    input: UpdateNochePricePrefsInput,
  ): Promise<NochePricePrefsDto> {
    const enabledBuiltins = NOCHE_BUILTIN_PRICE_SOURCES.filter((id) =>
      input.enabledSources.includes(id),
    );

    const seenCustomIds = new Set<string>();
    const customSources: NocheCustomPriceSource[] = [];
    for (const src of input.customSources.slice(
      0,
      MAX_NOCHE_CUSTOM_PRICE_SOURCES,
    )) {
      const id = src.id.trim();
      if (
        !id ||
        BUILTIN_MAP.has(id as NocheBuiltinPriceSourceId) ||
        seenCustomIds.has(id)
      ) {
        continue;
      }
      const checked = await validateSafeCustomSourceUrl(src.url, this.lookupFn);
      seenCustomIds.add(id);
      customSources.push({
        id,
        label: src.label.trim(),
        url: checked.url,
      });
    }

    if (enabledBuiltins.length === 0 && customSources.length === 0) {
      enabledBuiltins.push('tgju');
    }

    const activeSourceIds = new Set<string>([
      ...enabledBuiltins,
      ...customSources.map((s) => s.id),
    ]);
    const fallbackSource = enabledBuiltins[0] ?? customSources[0]?.id ?? 'tgju';

    const seenCards = new Set<string>();
    const cards: NochePriceCardPref[] = [];
    for (const card of input.cards) {
      if (seenCards.has(card.id)) continue;
      seenCards.add(card.id);
      cards.push({
        id: card.id,
        sourceId: activeSourceIds.has(card.sourceId)
          ? card.sourceId
          : fallbackSource,
      });
    }

    return {
      enabledSources: enabledBuiltins,
      customSources,
      cards,
    };
  }

  private normalizeSync(input: UpdateNochePricePrefsInput): NochePricePrefsDto {
    const enabledBuiltins = NOCHE_BUILTIN_PRICE_SOURCES.filter((id) =>
      input.enabledSources.includes(id),
    );
    const seenCustom = new Set<string>();
    const customSources = input.customSources
      .filter((src) => {
        if (
          !src.id ||
          BUILTIN_MAP.has(src.id as NocheBuiltinPriceSourceId) ||
          seenCustom.has(src.id)
        ) {
          return false;
        }
        seenCustom.add(src.id);
        return true;
      })
      .slice(0, MAX_NOCHE_CUSTOM_PRICE_SOURCES);

    if (enabledBuiltins.length === 0 && customSources.length === 0) {
      enabledBuiltins.push('tgju');
    }
    const activeIds = new Set<string>([
      ...enabledBuiltins,
      ...customSources.map((s) => s.id),
    ]);
    const fallback = enabledBuiltins[0] ?? customSources[0]?.id ?? 'tgju';

    const seenCards = new Set<string>();
    const cards: NochePriceCardPref[] = [];
    for (const card of input.cards) {
      if (seenCards.has(card.id)) continue;
      seenCards.add(card.id);
      cards.push({
        id: card.id,
        sourceId: activeIds.has(card.sourceId) ? card.sourceId : fallback,
      });
    }
    return { enabledSources: enabledBuiltins, customSources, cards };
  }
}
