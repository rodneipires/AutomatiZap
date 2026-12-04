import type { SupabaseClient } from '@supabase/supabase-js';

/** Stable identifier the client maps to translated text — `message`
 *  stays English as the API/log-facing default (see route.ts, which
 *  echoes both in its JSON error response). */
export type ContactTagWriteErrorCode =
  | 'ownership_check_failed'
  | 'contact_not_found'
  | 'tag_not_found'
  | 'add_failed'
  | 'remove_failed';

export class ContactTagWriteError extends Error {
  readonly status: number;
  readonly code: ContactTagWriteErrorCode;
  /** Present for add_failed/remove_failed — the underlying Supabase
   *  error message, which is third-party text and not ours to
   *  translate; the client interpolates it into a translated wrapper. */
  readonly detail?: string;

  constructor(
    code: ContactTagWriteErrorCode,
    message: string,
    status = 500,
    detail?: string,
  ) {
    super(message);
    this.name = 'ContactTagWriteError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

interface ContactTagWriteInput {
  accountId: string;
  contactId: string;
  tagId: string;
}

async function assertContactAndTagOwnership(
  db: SupabaseClient,
  input: ContactTagWriteInput
): Promise<void> {
  const [contactResult, tagResult] = await Promise.all([
    db
      .from('contacts')
      .select('id')
      .eq('id', input.contactId)
      .eq('account_id', input.accountId)
      .maybeSingle(),
    db
      .from('tags')
      .select('id')
      .eq('id', input.tagId)
      .eq('account_id', input.accountId)
      .maybeSingle(),
  ]);

  if (contactResult.error || tagResult.error) {
    throw new ContactTagWriteError(
      'ownership_check_failed',
      'Could not verify contact tag ownership',
    );
  }
  if (!contactResult.data) {
    throw new ContactTagWriteError('contact_not_found', 'Contact not found', 404);
  }
  if (!tagResult.data) {
    throw new ContactTagWriteError('tag_not_found', 'Tag not found', 404);
  }
}

/**
 * Add a tag exactly once. The unique constraint on
 * (contact_id, tag_id) is the concurrency-safe source of truth: a
 * duplicate insert is a no-op and must not emit a tag_added event.
 */
export async function addContactTagIfAbsent(
  db: SupabaseClient,
  input: ContactTagWriteInput
): Promise<boolean> {
  await assertContactAndTagOwnership(db, input);

  const { error } = await db
    .from('contact_tags')
    .insert({ contact_id: input.contactId, tag_id: input.tagId })
    .select('id')
    .maybeSingle();

  if (error?.code === '23505') return false;
  if (error) {
    throw new ContactTagWriteError(
      'add_failed',
      `Failed to add contact tag: ${error.message}`,
      500,
      error.message,
    );
  }
  return true;
}

export async function removeContactTag(
  db: SupabaseClient,
  input: ContactTagWriteInput
): Promise<void> {
  await assertContactAndTagOwnership(db, input);

  const { error } = await db
    .from('contact_tags')
    .delete()
    .eq('contact_id', input.contactId)
    .eq('tag_id', input.tagId);

  if (error) {
    throw new ContactTagWriteError(
      'remove_failed',
      `Failed to remove contact tag: ${error.message}`,
      500,
      error.message,
    );
  }
}
