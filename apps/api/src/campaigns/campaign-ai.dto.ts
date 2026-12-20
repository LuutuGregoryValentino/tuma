import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { CAMPAIGN_CHANNELS, type CampaignChannel } from './campaign.dto';

export class CampaignAiMessageDto {
  @IsOptional() @IsString() @MaxLength(200) subject?: string;
  @IsString() @MaxLength(20000) content = '';
}

export class CampaignAiChannelInstructionsDto {
  @IsOptional() @IsString() @MaxLength(500) sms?: string;
  @IsOptional() @IsString() @MaxLength(500) whatsapp?: string;
  @IsOptional() @IsString() @MaxLength(500) email?: string;
}

export class CampaignAiComposeDto {
  @IsIn(['generate', 'enhance', 'regenerate']) action!: 'generate' | 'enhance' | 'regenerate';
  @IsOptional() @IsUUID('4') campaignId?: string;
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(3000) brief!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @IsIn(CAMPAIGN_CHANNELS, { each: true }) channels!: CampaignChannel[];
  @IsOptional() @IsIn(CAMPAIGN_CHANNELS) channel?: CampaignChannel;
  @IsOptional() @IsString() @MaxLength(500) instruction?: string;
  @IsOptional() @ValidateNested() @Type(() => CampaignAiChannelInstructionsDto) channelInstructions?: CampaignAiChannelInstructionsDto;
  @IsOptional() @ValidateNested() @Type(() => CampaignAiMessageDto) currentMessage?: CampaignAiMessageDto;
}
