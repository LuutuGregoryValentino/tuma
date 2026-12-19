import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateContactDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) firstName?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) lastName?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(64) phone?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() || null : value) @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

export class UpdateContactDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) firstName?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) lastName?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(64) phone?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() || null : value) @IsEmail() @MaxLength(254) email?: string | null;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

export class ListContactsQueryDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() includeArchived = false;
}

export class CreateContactListDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) name!: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(500) description?: string;
}

export class UpdateContactListDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(500) description?: string | null;
}

export class ListContactListsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}

export class RecordConsentEventDto {
  @IsIn(['sms', 'whatsapp', 'email']) channel!: 'sms' | 'whatsapp' | 'email';
  @IsIn(['granted', 'withdrawn']) eventType!: 'granted' | 'withdrawn';
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) source!: string;
  @IsOptional() @IsObject() evidence?: Record<string, unknown>;
}
