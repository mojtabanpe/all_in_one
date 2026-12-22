import { Module } from '@nestjs/common';
import { LearnkitController } from './learnkit.controller';
import { LearnkitService } from './learnkit.service';

@Module({
  controllers: [LearnkitController],
  providers: [LearnkitService],
})
export class LearnkitModule {}
