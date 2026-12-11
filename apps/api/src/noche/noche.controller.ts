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
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { type AuthUser, CurrentUser } from '@all-in-one/api/auth';
import {
  type CreateNocheWatchInput,
  createNocheWatchSchema,
  type NocheDivarQuery,
  nocheDivarQuerySchema,
  type NocheDivarResult,
  type NochePricesResult,
  type NocheShoppingQuery,
  nocheShoppingQuerySchema,
  type NocheShoppingResult,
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
  type UpdateNocheWatchInput,
  updateNocheWatchSchema,
} from '@all-in-one/shared/schemas';
import { NocheAccessGuard } from './noche-access';
import { NocheDivarClient } from './noche-divar.client';
import { NochePricesClient } from './noche-prices.client';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheTravelClient } from './noche-travel.client';
import { NocheUnderstandService } from './noche-understand.service';
import { NocheWatchService } from './noche-watch.service';

@Controller('noche')
@UseGuards(NocheAccessGuard)
export class NocheController {
  constructor(
    private readonly shopping: NocheShoppingClient,
    private readonly travel: NocheTravelClient,
    private readonly watches: NocheWatchService,
    private readonly understanding: NocheUnderstandService,
    private readonly divar: NocheDivarClient,
    private readonly prices: NochePricesClient,
  ) {}

  /** Our own AI step: plain text in, a clean store query or one short question out (PG-044). */
  @Post('understand')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  understand(
    @CurrentUser() user: AuthUser,
    @Body({ schema: nocheUnderstandSchema }) input: NocheUnderstandInput,
  ): Promise<NocheUnderstanding> {
    return this.understanding.understand(user.id, input);
  }

  @Post('search/shopping')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  searchShopping(
    @Body({ schema: nocheShoppingQuerySchema }) input: NocheShoppingQuery,
  ): Promise<NocheShoppingResult> {
    return this.shopping.search(input);
  }

  @Post('search/travel')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  searchTravel(
    @Body({ schema: nocheTravelQuerySchema }) input: NocheTravelQuery,
  ): Promise<NocheTravelResult> {
    return this.travel.search(input);
  }

  /** Several departure days, one search per day (PG-049). */
  @Post('search/travel/range')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  searchTravelRange(
    @Body({ schema: nocheTravelRangeQuerySchema }) input: NocheTravelRangeQuery,
  ): Promise<NocheTravelRangeResult> {
    return this.travel.searchRange(input);
  }

  /** Divar classifieds, read-only (PG-047). */
  @Post('search/divar')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  searchDivar(
    @Body({ schema: nocheDivarQuerySchema }) input: NocheDivarQuery,
  ): Promise<NocheDivarResult> {
    return this.divar.search(input);
  }

  /** Gold, coin and currency rates with source and time (PG-047). */
  @Get('prices')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  latestPrices(): Promise<NochePricesResult> {
    return this.prices.latest();
  }

  @Get('watches')
  listWatches(@CurrentUser() user: AuthUser): Promise<NocheWatchDto[]> {
    return this.watches.list(user.id);
  }

  @Post('watches')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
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
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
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
