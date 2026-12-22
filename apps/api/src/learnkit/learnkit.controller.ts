import { Controller, Header, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '@all-in-one/api/auth';
import type { LearnkitSessionResponse } from '@all-in-one/shared/schemas';
import { LearnkitService } from './learnkit.service';

@Controller('learnkit')
export class LearnkitController {
  constructor(private readonly learnkit: LearnkitService) {}

  @Post('session')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  issueSession(
    @CurrentUser() user: AuthUser,
  ): Promise<LearnkitSessionResponse> {
    return this.learnkit.issueSession(user);
  }
}
