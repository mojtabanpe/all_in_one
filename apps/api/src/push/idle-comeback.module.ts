import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AuthModule,
  CurrentUser,
  Public,
  type AuthUser,
} from '@all-in-one/api/auth';
import { PrismaModule } from '@all-in-one/api/db';
import {
  comebackActivitySchema,
  comebackSettingsSchema,
  localComebackClaimSchema,
  localScheduleQuerySchema,
  type ComebackSettings,
  type LocalScheduleQuery,
} from '@all-in-one/shared/schemas';
import { TelegramModule } from '../telegram/telegram.module';
import { IdleComeback } from './idle-comeback';
import { PushModule } from './push.module';

@Controller('push')
class IdleComebackController {
  constructor(private readonly comeback: IdleComeback) {}

  @Get('comeback-settings')
  settings(@CurrentUser() user: AuthUser) {
    return this.comeback.settings(user.id);
  }

  @Put('comeback-settings')
  updateSettings(
    @CurrentUser() user: AuthUser,
    @Body({ schema: comebackSettingsSchema }) input: ComebackSettings,
  ) {
    return this.comeback.updateSettings(user.id, input.enabled);
  }

  @Post('comeback-activity')
  @HttpCode(204)
  recordActivity(
    @CurrentUser() user: AuthUser,
    @Body({ schema: comebackActivitySchema }) input: { language: 'fa' | 'en' },
  ) {
    return this.comeback.recordActivity(user.id, input.language);
  }

  @Get('comeback-local')
  async localReminder(
    @CurrentUser() user: AuthUser,
    @Query({ schema: localScheduleQuerySchema }) query: LocalScheduleQuery,
  ) {
    const language = query.language ?? 'fa';
    const now = new Date();
    await this.comeback.recordActivity(user.id, language, now);
    return this.comeback.localReminder(user.id, language, now);
  }

  /** A closed Android app has no session. The opaque one-use ticket authorizes only this delivery. */
  @Public()
  @Post('comeback-local/claim')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async claimLocal(
    @Body({ schema: localComebackClaimSchema }) input: { ticket: string },
  ) {
    return { allowed: await this.comeback.claimLocal(input.ticket) };
  }
}

@Module({
  imports: [AuthModule, PrismaModule, PushModule, TelegramModule],
  controllers: [IdleComebackController],
  providers: [IdleComeback],
})
export class IdleComebackModule {}
