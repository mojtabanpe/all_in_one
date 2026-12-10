import { OnboardingService } from '../app/onboarding.service';
import { NocheModule } from '../noche/noche.module';
import { PushModule } from '../push/push.module';
import { Module } from '@nestjs/common';
import { EnglishApiModule } from '@all-in-one/applets/english-learning/api';
import { ExpensesApiModule } from '@all-in-one/applets/expenses/api';
import { HealthApiModule } from '@all-in-one/applets/health/api';
import { PlannerApiModule } from '@all-in-one/applets/planner/api';
import { ToolsService } from './tools.service';
import { ExerciseVideoUploadService } from './exercise-video-upload.service';

@Module({
  imports: [
    EnglishApiModule,
    PlannerApiModule,
    HealthApiModule,
    ExpensesApiModule,
    PushModule,
    NocheModule,
  ],
  providers: [ToolsService, ExerciseVideoUploadService, OnboardingService],
  exports: [ToolsService],
})
export class ToolsModule {}
