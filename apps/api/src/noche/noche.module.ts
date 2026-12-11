import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheCache } from './noche-cache';
import { NocheDivarClient } from './noche-divar.client';
import { NocheHistoryService } from './noche-history.service';
import { NochePricePrefsService } from './noche-price-prefs.service';
import { NochePricesClient } from './noche-prices.client';
import { NocheLocationsService } from './noche-locations';
import { NochePreviewService } from './noche-preview.service';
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
    NocheDivarClient,
    NochePricesClient,
    NochePricePrefsService,
    NocheWatchService,
    NocheUnderstandService,
    NocheHistoryService,
    NochePreviewService,
  ],
  exports: [
    NocheAccessService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheWatchService,
    NocheDivarClient,
    NochePricesClient,
  ],
})
export class NocheModule {}
