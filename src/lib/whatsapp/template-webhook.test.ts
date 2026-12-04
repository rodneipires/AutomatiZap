import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from './template-webhook';

// Tiny mock that records the .update payload and the .eq filter for
// inspection. Mirrors the surface this module actually uses on the
// Supabase client (.from().update().eq().select()) — anything beyond
// throws, so unintended calls fail loudly.
function makeSupabaseStub(
  selectResult: {
    data: { id: string }[] | null;
    error: { message: string } | null;
  } = {
    data: [{ id: 'row-1' }],
    error: null,
  }
) {
  const calls: {
    table: string;
    update?: Record<string, unknown>;
    filter?: { column: string; value: unknown };
  }[] = [];

  const stub = {
    from(table: string) {
      const entry: (typeof calls)[number] = { table };
      calls.push(entry);
      return {
        update(payload: Record<string, unknown>) {
          entry.update = payload;
          return {
            eq(column: string, value: unknown) {
              entry.filter = { column, value };
              return {
                select() {
                  return Promise.resolve(selectResult);
                },
                then(
                  onFulfilled: (v: {
                    error: { message: string } | null;
                  }) => unknown
                ) {
                  // Allow `await supabase.update().eq()` (no .select()).
                  return Promise.resolve({ error: selectResult.error }).then(
                    onFulfilled
                  );
                },
              };
            },
          };
        },
      };
    },
  };

  return { stub: stub as unknown as SupabaseClient, calls };
}

describe('isTemplateWebhookField', () => {
  it('recognises the three template fields', () => {
    expect(isTemplateWebhookField('message_template_status_update')).toBe(true);
    expect(isTemplateWebhookField('message_template_quality_update')).toBe(
      true
    );
    expect(isTemplateWebhookField('message_template_components_update')).toBe(
      true
    );
  });
  it('rejects messaging fields', () => {
    expect(isTemplateWebhookField('messages')).toBe(false);
    expect(isTemplateWebhookField('message_status')).toBe(false);
  });
});

describe('handleTemplateWebhookChange — status update', () => {
  let supabaseCalls: ReturnType<typeof makeSupabaseStub>['calls'];

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('flips status to APPROVED and clears any rejection_reason', async () => {
    const { stub, calls } = makeSupabaseStub();
    supabaseCalls = calls;
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: {
          event: 'APPROVED',
          message_template_id: 12345,
          message_template_name: 'order_confirmation',
          message_template_language: 'en_US',
        },
      },
      stub
    );
    expect(supabaseCalls).toHaveLength(1);
    expect(supabaseCalls[0].table).toBe('message_templates');
    expect(supabaseCalls[0].filter).toEqual({
      column: 'meta_template_id',
      value: '12345', // coerced to string so the .eq matches the TEXT column
    });
    expect(supabaseCalls[0].update).toEqual({
      status: 'APPROVED',
      rejection_reason: null,
      submission_error: null,
    });
  });

  it('persists the reason field on REJECTED', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: {
          event: 'REJECTED',
          message_template_id: 'TMPL_99',
          reason: 'Template uses non-compliant language.',
        },
      },
      stub
    );
    expect(calls[0].update?.status).toBe('REJECTED');
    expect(calls[0].update?.rejection_reason).toBe(
      'Template uses non-compliant language.'
    );
  });

  it('falls back to a generic reason when REJECTED has no `reason`', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: { event: 'REJECTED', message_template_id: '7' },
      },
      stub
    );
    expect(calls[0].update?.rejection_reason).toBe('Rejected by Meta');
  });

  it('normalises PENDING_REVIEW → PENDING (via shared normalizeStatus)', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: { event: 'PENDING_REVIEW', message_template_id: '1' },
      },
      stub
    );
    expect(calls[0].update?.status).toBe('PENDING');
  });

  it('logs and exits when meta_template_id is missing (no UPDATE issued)', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: { event: 'APPROVED' },
      },
      stub
    );
    expect(calls).toHaveLength(0);
  });

  it('logs a warning when the row is unknown locally (zero matches)', async () => {
    const warn = vi.spyOn(console, 'warn');
    const { stub } = makeSupabaseStub({ data: [], error: null });
    await handleTemplateWebhookChange(
      {
        field: 'message_template_status_update',
        value: {
          event: 'APPROVED',
          message_template_id: 'NEVER_SEEN',
          message_template_name: 'mystery',
        },
      },
      stub
    );
    expect(warn).toHaveBeenCalled();
  });
});

describe('handleTemplateWebhookChange — quality update', () => {
  it('sets quality_score from new_quality_score', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_quality_update',
        value: {
          message_template_id: '99',
          previous_quality_score: 'GREEN',
          new_quality_score: 'YELLOW',
        },
      },
      stub
    );
    expect(calls[0].update).toEqual({ quality_score: 'YELLOW' });
    expect(calls[0].filter).toEqual({
      column: 'meta_template_id',
      value: '99',
    });
  });

  it('stores null for unrecognised quality scores', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_quality_update',
        value: {
          message_template_id: '99',
          new_quality_score: 'PURPLE', // not a real Meta value
        },
      },
      stub
    );
    expect(calls[0].update).toEqual({ quality_score: null });
  });
});

describe('handleTemplateWebhookChange — components update', () => {
  // Stub for the components flow: select rows by meta_template_id, read
  // the account's whatsapp_config, then update the template row.
  function componentsStub(rows: { id: string; account_id: string }[]) {
    const updates: { id: unknown; payload: Record<string, unknown> }[] = [];
    const stub = {
      from(table: string) {
        if (table === 'whatsapp_config') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { access_token: 'cipher' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: async () => ({ data: rows, error: null }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: async (_col: string, id: unknown) => {
              updates.push({ id, payload });
              return { error: null };
            },
          }),
        };
      },
    } as unknown as SupabaseClient;
    return { stub, updates };
  }

  const metaTemplate = {
    id: '5',
    name: 'lembrete',
    language: 'pt_BR',
    status: 'APPROVED',
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: 'Olá {{1}}, sua consulta é {{2}} às {{3}}.' },
      { type: 'FOOTER', text: 'Clínica Exemplo' },
    ],
  };

  it("pulls the template's new version from Meta and saves it", async () => {
    const { stub, updates } = componentsStub([
      { id: 'row-1', account_id: 'acc-1' },
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => metaTemplate,
    });
    await handleTemplateWebhookChange(
      {
        field: 'message_template_components_update',
        value: { message_template_id: 5, message_template_name: 'lembrete' },
      },
      stub,
      { fetch: fetchMock as unknown as typeof fetch, decrypt: () => 'token' }
    );

    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/5?fields=');
    expect(opts.headers.Authorization).toBe('Bearer token');
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('row-1');
    expect(updates[0].payload).toMatchObject({
      body_text: 'Olá {{1}}, sua consulta é {{2}} às {{3}}.',
      footer_text: 'Clínica Exemplo',
      category: 'Utility',
      status: 'APPROVED',
      meta_template_id: '5',
    });
  });

  it('does nothing for a template that is not in the catalog', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { stub, updates } = componentsStub([]);
    const fetchMock = vi.fn();
    await handleTemplateWebhookChange(
      {
        field: 'message_template_components_update',
        value: { message_template_id: '9' },
      },
      stub,
      { fetch: fetchMock as unknown as typeof fetch, decrypt: () => 'token' }
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('keeps the local copy when Meta refuses the request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { stub, updates } = componentsStub([
      { id: 'row-1', account_id: 'acc-1' },
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'Invalid OAuth access token' } }),
    });
    await handleTemplateWebhookChange(
      {
        field: 'message_template_components_update',
        value: { message_template_id: '5' },
      },
      stub,
      { fetch: fetchMock as unknown as typeof fetch, decrypt: () => 'token' }
    );
    expect(updates).toHaveLength(0);
  });
});

describe('handleTemplateWebhookChange — unknown field', () => {
  it('is a defensive no-op', async () => {
    const { stub, calls } = makeSupabaseStub();
    await handleTemplateWebhookChange(
      // Pretend Meta added a new template_* field we don't know about.
      // The route handler pre-filters via isTemplateWebhookField, but
      // the dispatch should still be safe if the filter is bypassed.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { field: 'message_template_future_field' as any, value: {} },
      stub
    );
    expect(calls).toHaveLength(0);
  });
});
