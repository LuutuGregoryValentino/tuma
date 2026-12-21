import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import {
  CreateAbuseReportDto,
  FlagSenderForReviewDto,
  UpdateAbuseReportDto,
  UpdateSenderReviewFlagDto,
} from './abuse-reports.dto';
import { AbuseReportsService } from './abuse-reports.service';

@Controller('abuse-reports')
export class RecipientAbuseReportsController {
  constructor(private readonly reports: AbuseReportsService) {}

  @Post()
  create(@Body() body: CreateAbuseReportDto) {
    return this.reports.create(body);
  }
}

@Controller('admin/trust-safety')
@UseGuards(AuthenticationGuard)
export class AbuseReportsAdminController {
  constructor(private readonly reports: AbuseReportsService) {}

  @Get('abuse-reports')
  list(@CurrentUser() user: AuthenticatedRequest['user'], @Query('limit') limit?: string) {
    this.assertAdmin(user);
    return this.reports.adminList(Math.min(Math.max(Number(limit) || 50, 1), 100));
  }

  @Patch('abuse-reports/:id')
  update(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Param('id', ParseUUIDPipe) reportId: string,
    @Body() body: UpdateAbuseReportDto,
  ) {
    this.assertAdmin(user);
    return this.reports.adminUpdate(reportId, user.id, body);
  }

  @Post('senders/:senderId/review-flags')
  flagSender(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Param('senderId', ParseUUIDPipe) senderUserId: string,
    @Body() body: FlagSenderForReviewDto,
  ) {
    this.assertAdmin(user);
    return this.reports.flagSenderForReview(senderUserId, user.id, body);
  }

  @Patch('sender-review-flags/:id')
  updateReviewFlag(
    @CurrentUser() user: AuthenticatedRequest['user'],
    @Param('id', ParseUUIDPipe) flagId: string,
    @Body() body: UpdateSenderReviewFlagDto,
  ) {
    this.assertAdmin(user);
    return this.reports.updateReviewFlag(flagId, user.id, body);
  }

  private assertAdmin(user: AuthenticatedRequest['user']) {
    if (user.role !== 'admin') throw new ForbiddenException();
  }
}
