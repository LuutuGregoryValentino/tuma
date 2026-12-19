import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ContactListsController } from './contact-lists.controller';
import { ContactListsService } from './contact-lists.service';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';

@Module({
  imports: [DatabaseModule],
  controllers: [ContactsController, ContactListsController],
  providers: [ContactsService, ContactListsService],
})
export class ContactsModule {}
