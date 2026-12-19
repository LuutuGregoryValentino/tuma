import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { CampaignsService } from './campaigns.service';
import { CampaignsListQueryDto, PreviewCampaignAudienceDto, SaveCampaignDto } from './campaign.dto';

@Controller('campaigns')
@UseGuards(AuthenticationGuard)
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedRequest['user'], @Query() query: CampaignsListQueryDto) {
    return this.campaigns.list(user.id, query.page, query.limit);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: SaveCampaignDto) {
    return this.campaigns.create(user.id, body);
  }

  @Post('audience-preview')
  previewAudience(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: PreviewCampaignAudienceDto) {
    return this.campaigns.previewAudience(user.id, body.channels, body.audience);
  }

  @Get('audience-fields')
  audienceFields(@CurrentUser() user: AuthenticatedRequest['user']) {
    return this.campaigns.audienceFields(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.get(user.id, id);
  }

  @Put(':id')
  update(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: SaveCampaignDto) {
    return this.campaigns.update(user.id, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.remove(user.id, id);
  }
}
