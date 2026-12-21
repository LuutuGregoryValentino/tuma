import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export const ABUSE_REPORT_CATEGORIES = [
  'unsolicited_messaging',
  'misleading_content',
  'harassment',
  'impersonation',
  'other',
] as const;
export const ABUSE_REPORT_STATUSES = ['pending', 'investigating', 'resolved', 'dismissed'] as const;
export const ABUSE_REPORT_DECISIONS = ['confirmed', 'not_substantiated', 'inconclusive'] as const;

export class CreateAbuseReportDto {
  @IsUUID() campaignId!: string;
  @IsIn(['sms', 'whatsapp', 'email']) channel!: 'sms' | 'whatsapp' | 'email';
  @IsIn(ABUSE_REPORT_CATEGORIES) category!: (typeof ABUSE_REPORT_CATEGORIES)[number];
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || undefined : value)
  @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(1) @MaxLength(254) reportingIdentity?: string;
  @IsOptional() @IsBoolean() requestSuppression = false;
}

export class UpdateAbuseReportDto {
  @IsIn(ABUSE_REPORT_STATUSES) status!: (typeof ABUSE_REPORT_STATUSES)[number];
  @IsOptional() @IsIn(ABUSE_REPORT_DECISIONS) decision?: (typeof ABUSE_REPORT_DECISIONS)[number];
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MaxLength(4000) investigationNotes?: string;
}

export class FlagSenderForReviewDto {
  @IsOptional() @IsUUID() reportId?: string;
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(1) @MaxLength(1000) reason!: string;
}

export class UpdateSenderReviewFlagDto {
  @IsIn(['pending', 'cleared']) status!: 'pending' | 'cleared';
}
