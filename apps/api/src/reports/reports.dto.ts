import { IsDateString, IsOptional } from 'class-validator';

export class ReportsRangeDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
