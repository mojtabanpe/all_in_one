import { Module } from '@nestjs/common';
import { NocheModule } from '../noche/noche.module';
import { ToolsModule } from '../tools/tools.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { EnglishApiModule } from '@all-in-one/applets/english-learning/api';

/** In-app AI assistant (user's own model + the shared tools). */
@Module({
  imports: [ToolsModule, EnglishApiModule, NocheModule],
  providers: [AssistantService],
  controllers: [AssistantController],
  exports: [AssistantService],
})
export class AssistantModule {}
