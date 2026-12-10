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
  type NocheShoppingQuery,
  nocheShoppingQuerySchema,
  type NocheShoppingResult,
  type NocheTravelQuery,
  nocheTravelQuerySchema,
  type NocheTravelResult,
  type NocheUnderstandInput,
  nocheUnderstandSchema,
  type NocheUnderstanding,
  type NocheWatchDto,
  type UpdateNocheWatchInput,
  updateNocheWatchSchema,
} from '@all-in-one/shared/schemas';
import { NocheAccessGuard } from './noche-access';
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
