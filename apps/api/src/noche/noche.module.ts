import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheCache } from './noche-cache';
import { NocheLocationsService } from './noche-locations';
import { NocheController } from './noche.controller';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheTravelClient } from './noche-travel.client';
import { NocheUnderstandService } from './noche-understand.service';
import { NocheWatchService } from './noche-watch.service';

@Module({
  imports: [PushModule],
  controllers: [NocheController],
  providers: [
    NocheAccessService,
    NocheAccessGuard,
    NocheCache,
    NocheLocationsService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheWatchService,
    NocheUnderstandService,
  ],
  exports: [
    NocheAccessService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheWatchService,
  ],
})
export class NocheModule {}
