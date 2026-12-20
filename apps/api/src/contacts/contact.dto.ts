import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested, ValidateIf } from 'class-validator';

export class CreateContactDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) firstName?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) lastName?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(64) phone?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() || null : value) @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
  @IsOptional() @IsUUID() listId?: string;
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
  @IsOptional() @IsIn(['active', 'archived', 'all']) status?: 'active' | 'archived' | 'all';
  @IsOptional() @IsUUID() listId?: string;
  @IsOptional() @IsUUID() excludeListId?: string;
  @IsOptional() @IsIn(['phone', 'email', 'both', 'either', 'none']) method?: 'phone' | 'email' | 'both' | 'either' | 'none';
}

export class BulkContactsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('4', { each: true }) ids!: string[];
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

export class ListContactMembersQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
}

export class RecordConsentEventDto {
  @IsIn(['sms', 'whatsapp', 'email']) channel!: 'sms' | 'whatsapp' | 'email';
  @IsIn(['granted', 'withdrawn']) eventType!: 'granted' | 'withdrawn';
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) source!: string;
  @IsOptional() @IsObject() evidence?: Record<string, unknown>;
  @IsOptional() @IsDateString() dateObtained?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(500) purpose?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(500) evidenceReference?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(2000) evidenceDescription?: string;
}

export class ContactImportMappingDto {
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsInt() @Min(0) firstName?: number | null;
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsInt() @Min(0) lastName?: number | null;
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsInt() @Min(0) phone?: number | null;
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsInt() @Min(0) email?: number | null;
}

export class ContactImportRowChangeDto {
  @IsInt() @Min(1) rowNumber!: number;
  @IsOptional() @IsBoolean() excluded?: boolean;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) firstName?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(100) lastName?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value) @IsString() @MaxLength(64) phone?: string | null;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() || null : value) @IsString() @MaxLength(254) email?: string | null;
}

export class ReviewContactImportDto {
  @IsOptional() @ValidateNested() @Type(() => ContactImportMappingDto) mappings?: ContactImportMappingDto;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ContactImportRowChangeDto) changes?: ContactImportRowChangeDto[];
}

export class ContactImportRowsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
  @IsOptional() @IsIn(['all', 'valid', 'duplicate', 'invalid']) status: 'all' | 'valid' | 'duplicate' | 'invalid' = 'all';
}

export class ConfirmContactImportDto {
  @IsOptional() @IsUUID() listId?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(1) @MaxLength(100) createListName?: string;
}
