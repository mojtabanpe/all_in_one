import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { type AuthUser, CurrentUser } from '@all-in-one/api/auth';
import {
  type CreateNocheWatchInput,
  createNocheWatchSchema,
  type NocheBorderlessRequest,
  nocheBorderlessRequestSchema,
  type NocheBorderlessResponse,
  type NocheDivarQuery,
  nocheDivarQuerySchema,
  type NocheDivarResult,
  type NochePreviewCheckInput,
  nochePreviewCheckSchema,
  type NochePreviewCheckResult,
  type NochePricesResult,
  type NocheShoppingQuery,
  nocheShoppingQuerySchema,
  type NocheShoppingResult,
  type NocheStaysQuery,
  nocheStaysQuerySchema,
  type NocheStaysResult,
  type NocheSuggestionsResult,
  type NocheTravelQuery,
  nocheTravelQuerySchema,
  type NocheTravelRangeQuery,
  nocheTravelRangeQuerySchema,
  type NocheTravelRangeResult,
  type NocheTravelResult,
  type NocheUnderstandInput,
  nocheUnderstandSchema,
  type NocheUnderstanding,
  type NocheWatchDto,
  type NocheWeatherQuery,
  nocheWeatherQuerySchema,
  type NocheWeatherResult,
  type UpdateNochePricePrefsInput,
  updateNochePricePrefsSchema,
  type UpdateNocheWatchInput,
  updateNocheWatchSchema,
} from '@all-in-one/shared/schemas';
import { NocheAccessGuard } from './noche-access';
import { NocheBorderlessService } from './noche-borderless.service';
import { NocheDivarClient } from './noche-divar.client';
import { NocheHistoryService } from './noche-history.service';
import { NochePreviewService } from './noche-preview.service';
import {
  buildPriceSourceCatalog,
  NochePricePrefsService,
} from './noche-price-prefs.service';
import { NochePricesClient } from './noche-prices.client';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheStaysClient } from './noche-stays.client';
import { NocheTravelClient } from './noche-travel.client';
import { NocheUnderstandService } from './noche-understand.service';
import { NocheWatchService } from './noche-watch.service';
import { NocheWeatherClient } from './noche-weather.client';
import { NocheThrottleGuard } from './noche-throttle.guard';

@Controller('noche')
@UseGuards(NocheAccessGuard, NocheThrottleGuard)
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class NocheController {
  constructor(
    private readonly shopping: NocheShoppingClient,
    private readonly travel: NocheTravelClient,
    private readonly watches: NocheWatchService,
    private readonly understanding: NocheUnderstandService,
    private readonly divar: NocheDivarClient,
    private readonly prices: NochePricesClient,
    private readonly history: NocheHistoryService,
    private readonly preview: NochePreviewService,
    private readonly pricePrefs: NochePricePrefsService,
    private readonly stays: NocheStaysClient,
    private readonly weather: NocheWeatherClient,
    private readonly borderless: NocheBorderlessService,
  ) {}

  /** Our own AI step: plain text in, a clean store query or one short question out (PG-044). */
  @Post('understand')
  @HttpCode(200)
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async understand(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheUnderstandSchema }) input: NocheUnderstandInput,
  ): Promise<NocheUnderstanding> {
    const understood = await this.understanding.understand(user.id, input);
    // Price checks never hit a search route of their own, so the request is saved here (PG-050).
    if (understood.kind === 'prices')
      await this.history.record(user.id, {
        domain: 'prices',
        query: understood.ids?.length ? { ids: understood.ids } : {},
      });
    return understood;
  }

  /** Personal suggestions from this user's own saved searches; none without history (PG-050). */
  @Get('suggestions')
  @Throttle({ noche: { limit: 20, ttl: 60_000 } })
  suggestions(@CurrentUser() user: AuthUser): Promise<NocheSuggestionsResult> {
    return this.history.suggestions(user.id);
  }

  /** Deletes every saved search of this user. */
  @Delete('history')
  clearHistory(
    @CurrentUser() user: AuthUser,
  ): Promise<{ ok: true; deleted: number }> {
    return this.history.clear(user.id);
  }

  @Post('search/shopping')
  @HttpCode(200)
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async searchShopping(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheShoppingQuerySchema }) input: NocheShoppingQuery,
  ): Promise<NocheShoppingResult> {
    const result = await this.shopping.search(input);
    await this.history.record(
      user.id,
      { domain: 'shopping', query: input },
      result.items.length,
    );
    return result;
  }

  @Post('search/travel')
  @HttpCode(200)
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async searchTravel(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheTravelQuerySchema }) input: NocheTravelQuery,
  ): Promise<NocheTravelResult> {
    const result = await this.travel.search(input);
    await this.history.record(
      user.id,
      { domain: 'travel', query: input },
      result.items.length,
    );
    return result;
  }

  /** Several departure days, one search per day (PG-049). */
  @Post('search/travel/range')
  @HttpCode(200)
  @Throttle({ noche: { limit: 6, ttl: 60_000 } })
  async searchTravelRange(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheTravelRangeQuerySchema }) input: NocheTravelRangeQuery,
  ): Promise<NocheTravelRangeResult> {
    const result = await this.travel.searchRange(input);
    await this.history.record(
      user.id,
      { domain: 'travel', query: input },
      result.days.reduce((sum, day) => sum + day.items.length, 0),
    );
    return result;
  }

  /** Divar classifieds, read-only (PG-047). */
  @Post('search/divar')
  @HttpCode(200)
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async searchDivar(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheDivarQuerySchema }) input: NocheDivarQuery,
  ): Promise<NocheDivarResult> {
    const result = await this.divar.search(input);
    await this.history.record(
      user.id,
      { domain: 'divar', query: input },
      result.items.length,
    );
    return result;
  }

  /** Iranian tourism stays & villas on Jabama and Jajiga, read-only (PG-063). */
  @Post('search/stays')
  @HttpCode(200)
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async searchStays(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheStaysQuerySchema }) input: NocheStaysQuery,
  ): Promise<NocheStaysResult> {
    const result = await this.stays.search(input);
    await this.history.record(
      user.id,
      { domain: 'stays', query: input },
      result.items.length,
    );
    return result;
  }

  /** Weather forecast for an Iranian city over a date window (PG-063). */
  @Post('search/weather')
  @HttpCode(200)
  @Throttle({ noche: { limit: 20, ttl: 60_000 } })
  searchWeather(
    @Body({ schema: nocheWeatherQuerySchema }) input: NocheWeatherQuery,
  ): Promise<NocheWeatherResult> {
    return this.weather.forecast(input);
  }

  /** «بدون مرز» autonomous AI orchestrator: decides which Iranian services to call (PG-063). */
  @Post('borderless')
  @HttpCode(200)
  @Throttle({ noche: { limit: 8, ttl: 60_000 } })
  runBorderless(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheBorderlessRequestSchema })
    input: NocheBorderlessRequest,
  ): Promise<NocheBorderlessResponse> {
    return this.borderless.run(user.id, input);
  }

  /** Gold, coin and currency rates with per-account cards & sources (PG-047 & PG-057). */
  @Get('prices')
  @Throttle({ noche: { limit: 20, ttl: 60_000 } })
  async latestPrices(
    @CurrentUser() user: AuthUser,
    @Query('force') force?: string,
  ): Promise<NochePricesResult> {
    const prefs = await this.pricePrefs.get(user.id);
    const sources = buildPriceSourceCatalog(prefs);
    return this.prices.latestForPrefs(prefs, sources, {
      force: force === '1' || force === 'true',
    });
  }

  /** Saves per-account price cards, per-card sources and custom sources (PG-057). */
  @Put('prices/prefs')
  @Throttle({ noche: { limit: 20, ttl: 60_000 } })
  async savePricePrefs(
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateNochePricePrefsSchema })
    input: UpdateNochePricePrefsInput,
  ): Promise<NochePricesResult> {
    const prefs = await this.pricePrefs.save(user.id, input);
    const sources = buildPriceSourceCatalog(prefs);
    return this.prices.latestForPrefs(prefs, sources);
  }

  /** Resets per-account price cards and sources back to defaults (PG-057). */
  @Delete('prices/prefs')
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  async resetPricePrefs(
    @CurrentUser() user: AuthUser,
  ): Promise<NochePricesResult> {
    const prefs = await this.pricePrefs.reset(user.id);
    const sources = buildPriceSourceCatalog(prefs);
    return this.prices.latestForPrefs(prefs, sources);
  }

  /** Checks whether an allowlisted Noocheh store URL blocks iframe embedding (PG-053). */
  @Post('preview-check')
  @HttpCode(200)
  @Throttle({ noche: { limit: 30, ttl: 60_000 } })
  checkPreview(
    @Body({ schema: nochePreviewCheckSchema }) input: NochePreviewCheckInput,
  ): Promise<NochePreviewCheckResult> {
    return this.preview.check(input.url);
  }

  @Get('watches')
  listWatches(@CurrentUser() user: AuthUser): Promise<NocheWatchDto[]> {
    return this.watches.list(user.id);
  }

  @Post('watches')
  @Throttle({ noche: { limit: 15, ttl: 60_000 } })
  createWatch(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createNocheWatchSchema }) input: CreateNocheWatchInput,
  ): Promise<NocheWatchDto> {
    return this.watches.create(user.id, input);
  }

  @Patch('watches/:id')
  updateWatch(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateNocheWatchSchema }) input: UpdateNocheWatchInput,
  ): Promise<NocheWatchDto> {
    return this.watches.update(user.id, id, input);
  }

  @Delete('watches/:id')
  deleteWatch(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ ok: true }> {
    return this.watches.remove(user.id, id);
  }

  @Post('watches/:id/refresh')
  @HttpCode(200)
  @Throttle({ noche: { limit: 10, ttl: 60_000 } })
  refreshWatch(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NocheWatchDto> {
    return this.watches.refreshOne(user.id, id, {
      force: true,
      triggerAlert: true,
    });
  }
}
