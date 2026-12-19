import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { ConfirmContactImportDto, ContactImportRowsQueryDto, ReviewContactImportDto } from './contact.dto';
import { ContactImportsService } from './contact-imports.service';
import { MAX_CSV_BYTES } from './csv-parser';

type UploadedCsv = { originalname: string; buffer: Buffer; size: number };
type ReportResponse = { status(code: number): ReportResponse; set(headers: Record<string, string>): ReportResponse; send(body: string): unknown };

@Controller('contacts/imports')
@UseGuards(AuthenticationGuard)
export class ContactImportsController {
  constructor(private readonly imports: ContactImportsService) {}

  @Post('preview')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: MAX_CSV_BYTES, files: 1, fields: 0 },
    fileFilter: (_request, file, callback) => {
      if (!file.originalname.toLowerCase().endsWith('.csv')) {
        callback(new BadRequestException('Upload a file with a .csv extension.'), false);
        return;
      }
      callback(null, true);
    },
  }))
  preview(@CurrentUser() user: AuthenticatedRequest['user'], @UploadedFile() file?: UploadedCsv) {
    if (!file) throw new BadRequestException('Choose a CSV file to upload.');
    return this.imports.preview(user.id, file.originalname, file.buffer);
  }

  @Get(':id/rows')
  rows(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Query() query: ContactImportRowsQueryDto) {
    return this.imports.rows(user.id, id, query);
  }

  @Patch(':id/review')
  review(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: ReviewContactImportDto) {
    return this.imports.review(user.id, id, body);
  }

  @Post(':id/confirm')
  confirm(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: ConfirmContactImportDto) {
    return this.imports.confirm(user.id, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.cancel(user.id, id);
  }

  @Get(':id/report')
  async report(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Res() response: ReportResponse) {
    const report = await this.imports.report(user.id, id);
    return response.status(200).set({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="tuma-contact-import-report.csv"',
      'cache-control': 'no-store',
    }).send(report);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(user.id, id);
  }
}
