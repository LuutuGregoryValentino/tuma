import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { ReportsRangeDto } from './reports.dto';
import { ReportsService } from './reports.service';

type CsvResponse = { setHeader(name: string, value: string): void; send(body: string): void };

@Controller('reports')
@UseGuards(AuthenticationGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedRequest['user'], @Query() range: ReportsRangeDto) {
    return this.reports.overview(user.id, range.from, range.to);
  }

  @Get('export')
  async exportCsv(@CurrentUser() user: AuthenticatedRequest['user'], @Query() range: ReportsRangeDto, @Res() response: CsvResponse) {
    const result = await this.reports.exportCsv(user.id, range.from, range.to);
    response.setHeader('content-type', 'text/csv; charset=utf-8');
    response.setHeader('content-disposition', `attachment; filename="${result.fileName}"`);
    response.setHeader('cache-control', 'no-store');
    response.send(result.content);
  }
}
