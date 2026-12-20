import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { BulkContactsDto, CreateContactDto, ListContactsQueryDto, RecordConsentEventDto, UpdateContactDto } from './contact.dto';
import { ContactsService } from './contacts.service';

@Controller('contacts')
@UseGuards(AuthenticationGuard)
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Post()
  create(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: CreateContactDto) {
    return this.contacts.create(user.id, body);
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedRequest['user'], @Query() query: ListContactsQueryDto) {
    return this.contacts.list(user.id, query);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthenticatedRequest['user']) {
    return this.contacts.stats(user.id);
  }

  @Post('bulk/archive')
  archiveMany(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: BulkContactsDto) {
    return this.contacts.archiveMany(user.id, body.ids);
  }

  @Post('bulk/restore')
  restoreMany(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: BulkContactsDto) {
    return this.contacts.restoreMany(user.id, body.ids);
  }

  @Get(':id/details')
  details(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.details(user.id, id);
  }

  @Get(':id/consent-history')
  consentHistory(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.consentHistory(user.id, id);
  }

  @Get(':id/consent')
  consent(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.consent(user.id, id);
  }

  @Post(':id/consent-events')
  recordConsent(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: RecordConsentEventDto, @Req() request: IncomingMessage) {
    return this.contacts.recordConsent(user.id, id, body, request.socket.remoteAddress ?? null);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.restore(user.id, id);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.get(user.id, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateContactDto) {
    return this.contacts.update(user.id, id, body);
  }

  @Delete(':id')
  archive(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.archive(user.id, id);
  }
}
