import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const CAMPAIGN_CHANNELS = ['sms', 'whatsapp', 'email'] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];

export class CampaignAccountabilityDto {
  @IsOptional() @IsString() @MaxLength(1000) purpose?: string;
  @IsOptional() @IsIn(['customers', 'subscribers', 'event_attendees', 'leads', 'members', 'other']) recipientRelationship?: string;
  @IsOptional() @IsIn(['website_registration', 'online_signup_form', 'paper_registration', 'in_person_registration', 'existing_customer_records', 'imported_consent_records', 'other']) contactSource?: string;
  @IsOptional() @IsIn(['consent', 'contract', 'legal_obligation', 'legitimate_interests', 'other']) lawfulBasisType?: string;
  @IsOptional() @IsString() @MaxLength(2000) lawfulBasisExplanation?: string;
  @IsOptional() @IsBoolean() unusualBasis?: boolean;
  @IsOptional() @IsBoolean() evidenceRetained?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) evidenceReference?: string;
  @IsOptional() @IsString() @MaxLength(2000) unusualSourceExplanation?: string;
}

export class CampaignDeclarationConfirmationDto {
  @IsBoolean() lawfulBasisConfirmed!: boolean;
  @IsBoolean() supportingRecordsConfirmed!: boolean;
  @IsBoolean() withdrawalsRespectedConfirmed!: boolean;
  @IsBoolean() informationAccurateConfirmed!: boolean;
}

export class CampaignMessageDto {
  @IsIn(CAMPAIGN_CHANNELS) channel!: CampaignChannel;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(200) subject?: string;
  @IsString() @MaxLength(20000) content = '';
  @IsOptional() @IsString() @MaxLength(500) aiInstructions?: string;
}

export class CampaignAudienceRuleDto {
  @IsString() @MinLength(1) @MaxLength(120) field!: string;
  @IsIn(['equals', 'contains', 'exists', 'missing']) operator!: 'equals' | 'contains' | 'exists' | 'missing';
  @IsOptional() @IsString() @MaxLength(500) value?: string;
}

export class CampaignAudienceDto {
  @IsIn(['manual', 'lists', 'rules']) mode: 'manual' | 'lists' | 'rules' = 'manual';
  @IsIn(['even', 'all_channels', 'manual']) distribution: 'even' | 'all_channels' | 'manual' = 'even';
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('4', { each: true }) contactIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('4', { each: true }) listIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CampaignAudienceRuleDto) rules?: CampaignAudienceRuleDto[];
  @IsOptional() @IsObject() assignments?: Record<string, CampaignChannel | null>;
}

export class SaveCampaignDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) name!: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(3000) compositionBrief = '';
  @IsOptional() @ValidateNested() @Type(() => CampaignAccountabilityDto) accountability?: CampaignAccountabilityDto;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(CAMPAIGN_CHANNELS, { each: true }) channels: CampaignChannel[] = [];
  @IsOptional() @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => CampaignMessageDto) messages: CampaignMessageDto[] = [];
  @IsOptional() @ValidateNested() @Type(() => CampaignAudienceDto) audience: CampaignAudienceDto = new CampaignAudienceDto();
}

export class PreviewCampaignAudienceDto {
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(CAMPAIGN_CHANNELS, { each: true }) channels: CampaignChannel[] = [];
  @IsOptional() @ValidateNested() @Type(() => CampaignAudienceDto) audience: CampaignAudienceDto = new CampaignAudienceDto();
}

export class CampaignAudienceContactsQueryDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}

export class CampaignsListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
