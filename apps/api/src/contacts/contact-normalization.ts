import { BadRequestException } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { CreateContactDto, UpdateContactDto } from './contact.dto';

export function normalizePhone(value: string | null | undefined) {
  if (value == null || value.trim() === '') return { phone: null, normalizedPhone: null };
  const phone = value.trim();
  const parsed = parsePhoneNumberFromString(phone, 'UG');
  if (!parsed?.isValid()) throw new BadRequestException('Enter a valid phone number. Include a country code when the number is outside Uganda.');
  return { phone, normalizedPhone: parsed.number };
}

export function normalizeEmail(value: string | null | undefined) {
  const email = value?.trim().toLowerCase() || null;
  return { email, normalizedEmail: email };
}

export function normalizeContactInput(input: CreateContactDto | UpdateContactDto) {
  const phone = normalizePhone(input.phone);
  const email = normalizeEmail(input.email);
  const firstName = input.firstName?.trim() || null;
  const lastName = input.lastName?.trim() || null;
  const customFields = input.customFields ?? undefined;
  if (customFields && Buffer.byteLength(JSON.stringify(customFields), 'utf8') > 32_000) {
    throw new BadRequestException('Custom fields must be 32 KB or smaller.');
  }
  return { firstName, lastName, ...phone, ...email, customFields };
}

export function assertHasContactMethod(phone: string | null, email: string | null) {
  if (!phone && !email) throw new BadRequestException('A contact must have a phone number or email address.');
}
