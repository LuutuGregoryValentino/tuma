import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { TrustSafetyService } from './trust-safety.service';

@Controller('campaigns/:id/risk-assessments')
@UseGuards(AuthenticationGuard)
export class TrustSafetyController {
  constructor(private readonly trustSafety: TrustSafetyService) {}

  @Post()
  assess(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string) {
    return this.trustSafety.assessCampaign(user.id, campaignId);
  }

  @Get('latest')
  latest(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string) {
    return this.trustSafety.latest(user.id, campaignId);
  }

  @Get()
  history(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string) {
    return this.trustSafety.history(user.id, campaignId);
  }
}
