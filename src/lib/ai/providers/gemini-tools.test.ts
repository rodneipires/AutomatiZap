import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateGemini } from './gemini';
import type { AiTool } from '../tools';

const ok = (body: unknown) =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const usage = {
  promptTokenCount: 10,
  candidatesTokenCount: 5,
  totalTokenCount: 15,
};

const baseArgs = {
  apiKey: 'k',
  model: 'gemini-test',
  systemPrompt: 'sys',
  messages: [{ role: 'user' as const, content: 'Tem horário amanhã às 10h?' }],
  timeoutMs: 1000,
};

function tool(execute: AiTool['execute']): AiTool {
  return {
    name: 'check_availability',
    description: 'check',
    parameters: {
      type: 'object',
      properties: { date: { type: 'string', description: 'd' } },
    },
    execute,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('generateGemini — function calling', () => {
  it('runs the requested tool, sends the result back, and returns the final text', async () => {
    const execute = vi.fn().mockResolvedValue({ available: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: {
                      name: 'check_availability',
                      args: { date: '2027-01-05' },
                    },
                    thoughtSignature: 'sig',
                  },
                ],
              },
            },
          ],
          usageMetadata: usage,
        })
      )
      .mockResolvedValueOnce(
        ok({
          candidates: [
            { content: { parts: [{ text: 'Tenho sim, às 10h!' }] } },
          ],
          usageMetadata: usage,
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const r = await generateGemini({ ...baseArgs, tools: [tool(execute)] });

    expect(execute).toHaveBeenCalledWith({ date: '2027-01-05' });
    expect(r.text).toBe('Tenho sim, às 10h!');
    expect(r.usage).toEqual({
      promptTokens: 20,
      completionTokens: 10,
      totalTokens: 30,
    });

    const first = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(first.tools[0].functionDeclarations[0].name).toBe(
      'check_availability'
    );

    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    // Model turn echoed back untouched (thought signature kept) + the tool result.
    expect(second.contents[1]).toEqual({
      role: 'model',
      parts: [
        {
          functionCall: {
            name: 'check_availability',
            args: { date: '2027-01-05' },
          },
          thoughtSignature: 'sig',
        },
      ],
    });
    expect(second.contents[2]).toEqual({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'check_availability',
            response: { available: true },
          },
        },
      ],
    });
  });

  it('reports a failing tool back to the model instead of crashing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          candidates: [
            {
              content: {
                parts: [
                  { functionCall: { name: 'check_availability', args: {} } },
                ],
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        ok({
          candidates: [
            { content: { parts: [{ text: 'Vou verificar e te retorno.' }] } },
          ],
        })
      );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const r = await generateGemini({
      ...baseArgs,
      tools: [
        tool(async () => {
          throw new Error('db down');
        }),
      ],
    });
    expect(r.text).toBe('Vou verificar e te retorno.');
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(
      second.contents[2].parts[0].functionResponse.response.error
    ).toBeTruthy();
  });

  it('stops a model that never stops calling tools', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async () =>
          ok({
            candidates: [
              {
                content: {
                  parts: [
                    { functionCall: { name: 'check_availability', args: {} } },
                  ],
                },
              },
            ],
          })
        )
    );
    await expect(
      generateGemini({ ...baseArgs, tools: [tool(async () => ({}))] })
    ).rejects.toMatchObject({ code: 'tool_loop' });
  });

  it('sends no tools field when there are no tools (unchanged request)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        ok({ candidates: [{ content: { parts: [{ text: 'oi' }] } }] })
      );
    vi.stubGlobal('fetch', fetchMock);
    await generateGemini(baseArgs);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).tools).toBeUndefined();
  });
});
