import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ContactListsController } from './contact-lists.controller';
import { ContactListsService } from './contact-lists.service';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';
import { ContactImportsController } from './contact-imports.controller';
import { ContactImportsService } from './contact-imports.service';

@Module({
  imports: [DatabaseModule],
  controllers: [ContactsController, ContactListsController, ContactImportsController],
  providers: [ContactsService, ContactListsService, ContactImportsService],
})
export class ContactsModule {}
