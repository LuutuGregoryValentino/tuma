import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { ContactListsService } from './contact-lists.service';
import { CreateContactListDto, ListContactListsQueryDto, ListContactMembersQueryDto, UpdateContactListDto } from './contact.dto';

@Controller('contact-lists')
@UseGuards(AuthenticationGuard)
export class ContactListsController {
  constructor(private readonly lists: ContactListsService) {}

  @Post()
  create(@CurrentUser() user: AuthenticatedRequest['user'], @Body() body: CreateContactListDto) {
    return this.lists.create(user.id, body);
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedRequest['user'], @Query() query: ListContactListsQueryDto) {
    return this.lists.list(user.id, query);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Query() query: ListContactMembersQueryDto) {
    return this.lists.get(user.id, id, query);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateContactListDto) {
    return this.lists.update(user.id, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) {
    return this.lists.remove(user.id, id);
  }

  @Post(':id/contacts/:contactId')
  addContact(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.lists.addContact(user.id, id, contactId);
  }

  @Delete(':id/contacts/:contactId')
  removeContact(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.lists.removeContact(user.id, id, contactId);
  }
}
