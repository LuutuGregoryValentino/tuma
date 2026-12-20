import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, ForbiddenException } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { CampaignDeclarationConfirmationDto } from '../campaigns/campaign.dto';
import { TrustSafetyService } from './trust-safety.service';

@Controller('campaigns/:id/risk-assessments')
@UseGuards(AuthenticationGuard)
export class TrustSafetyController {
  constructor(private readonly trustSafety: TrustSafetyService) {}

  @Post()
  assess(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string) {
    return this.trustSafety.assessCampaign(user.id, campaignId);
  }

  @Post('declarations')
  declare(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string,
    @Body() body: CampaignDeclarationConfirmationDto, @Req() request: IncomingMessage) {
    return this.trustSafety.recordSenderDeclaration(user.id, campaignId, body, request.socket.remoteAddress ?? null);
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

@Controller('admin/trust-safety')
@UseGuards(AuthenticationGuard)
export class TrustSafetyAdminController {
  constructor(private readonly trustSafety: TrustSafetyService) {}

  @Get('campaigns')
  async list(@CurrentUser() user: AuthenticatedRequest['user'], @Query('limit') limit?: string) {
    if (user.role !== 'admin') throw new ForbiddenException();
    return this.trustSafety.adminList(Math.min(Math.max(Number(limit) || 50, 1), 100));
  }

  @Get('campaigns/:id')
  async details(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) campaignId: string) {
    if (user.role !== 'admin') throw new ForbiddenException();
    return this.trustSafety.adminDetails(campaignId);
  }
}
