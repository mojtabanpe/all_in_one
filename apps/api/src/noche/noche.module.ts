import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheThrottleGuard } from './noche-throttle.guard';
import { NocheBorderlessService } from './noche-borderless.service';
import { NocheCache } from './noche-cache';
import { NocheDivarClient } from './noche-divar.client';
import { NocheHistoryService } from './noche-history.service';
import { NochePricePrefsService } from './noche-price-prefs.service';
import { NochePricesClient } from './noche-prices.client';
import { NocheLocationsService } from './noche-locations';
import { NochePreviewService } from './noche-preview.service';
import { NocheController } from './noche.controller';
import { NocheShoppingClient } from './noche-shopping.client';
import { NocheStaysClient } from './noche-stays.client';
import { NocheTravelClient } from './noche-travel.client';
import { NocheUnderstandService } from './noche-understand.service';
import { NocheWatchService } from './noche-watch.service';
import { NocheWeatherClient } from './noche-weather.client';

@Module({
  imports: [PushModule],
  controllers: [NocheController],
  providers: [
    NocheAccessService,
    NocheAccessGuard,
    NocheThrottleGuard,
    NocheCache,
    NocheLocationsService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheStaysClient,
    NocheWeatherClient,
    NocheDivarClient,
    NochePricesClient,
    NochePricePrefsService,
    NocheWatchService,
    NocheUnderstandService,
    NocheBorderlessService,
    NocheHistoryService,
    NochePreviewService,
  ],
  exports: [
    NocheAccessService,
    NocheShoppingClient,
    NocheTravelClient,
    NocheStaysClient,
    NocheWeatherClient,
    NocheWatchService,
    NocheDivarClient,
    NochePricesClient,
  ],
})
export class NocheModule {}
