import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { CampaignAiController } from './campaign-ai.controller';
import { CampaignAiService, CAMPAIGN_MESSAGE_PROVIDER } from './campaign-ai.service';
import { GeminiCampaignMessageProvider } from './campaign-ai.provider';
import { getApiEnv } from '../common/env';

@Module({
  imports: [DatabaseModule],
  controllers: [CampaignsController, CampaignAiController],
  providers: [
    CampaignsService,
    CampaignAiService,
    {
      provide: CAMPAIGN_MESSAGE_PROVIDER,
      useFactory: () => new GeminiCampaignMessageProvider(() => getApiEnv()),
    },
  ],
})
export class CampaignsModule {}
