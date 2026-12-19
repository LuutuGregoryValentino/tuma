import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { CreateContactDto, ListContactsQueryDto, RecordConsentEventDto, UpdateContactDto } from './contact.dto';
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

  @Get(':id/consent')
  consent(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.consent(user.id, id);
  }

  @Post(':id/consent-events')
  recordConsent(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: RecordConsentEventDto) {
    return this.contacts.recordConsent(user.id, id, body);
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
