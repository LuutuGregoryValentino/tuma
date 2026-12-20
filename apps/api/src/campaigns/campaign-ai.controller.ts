import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { CampaignAiComposeDto } from './campaign-ai.dto';
import { CampaignAiService } from './campaign-ai.service';

@Controller('campaigns')
@UseGuards(AuthenticationGuard)
export class CampaignAiController {
  constructor(private readonly campaignAi: CampaignAiService) {}

  @Post('compose')
  compose(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: CampaignAiComposeDto) {
    return this.campaignAi.compose(user.id, body);
  }
}
