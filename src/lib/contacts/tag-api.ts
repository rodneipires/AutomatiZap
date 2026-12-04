interface ContactTagMutationResult {
  added?: boolean;
  dispatched?: boolean;
  reason?: 'duplicate' | 'max_depth';
}

/** Mirrors `ContactTagWriteErrorCode` from `tag-write.ts` (server-only,
 *  not importable here) — `undefined` covers the defensive/unexpected
 *  cases (e.g. a malformed request) that fall back to a generic
 *  translated message client-side. */
export class ContactTagApiError extends Error {
  readonly code?:
    | 'ownership_check_failed'
    | 'contact_not_found'
    | 'tag_not_found'
    | 'add_failed'
    | 'remove_failed';
  readonly detail?: string;

  constructor(message: string, code?: ContactTagApiError['code'], detail?: string) {
    super(message);
    this.name = 'ContactTagApiError';
    this.code = code;
    this.detail = detail;
  }
}

async function mutateContactTag(
  contactId: string,
  tagId: string,
  method: 'POST' | 'DELETE'
): Promise<ContactTagMutationResult> {
  const response = await fetch(`/api/contacts/${contactId}/tags`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_id: tagId }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: ContactTagApiError['code'];
    detail?: string;
  } & ContactTagMutationResult;
  if (!response.ok) {
    throw new ContactTagApiError(
      body.error ?? 'Failed to update contact tag',
      body.code,
      body.detail,
    );
  }
  return body;
}

export function addContactTag(contactId: string, tagId: string) {
  return mutateContactTag(contactId, tagId, 'POST');
}

export function deleteContactTag(contactId: string, tagId: string) {
  return mutateContactTag(contactId, tagId, 'DELETE');
}
