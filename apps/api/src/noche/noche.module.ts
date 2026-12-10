import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheCache } from './noche-cache';
import { NocheController } from './noche.controller';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheTravelClient } from './noche-travel.client';
import { NocheWatchService } from './noche-watch.service';

@Module({
  imports: [PushModule],
  controllers: [NocheController],
  providers: [
    NocheAccessService,
    NocheAccessGuard,
    NocheCache,
    NocheShoppingClient,
    NocheTravelClient,
    NocheWatchService,
  ],
  exports: [
    NocheAccessService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheWatchService,
  ],
})
export class NocheModule {}
