import {
  AiError,
  type AiUsage,
  type ChatMessage,
  type ProviderResult,
} from '../types';
import { MAX_OUTPUT_TOKENS } from '../defaults';
import { MAX_TOOL_ROUNDS, type AiTool } from '../tools';
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared';

const GEMINI_URL = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

/** A content part as Gemini sends or accepts it (text, media, tool call/result, thoughts). */
type GeminiPart = Record<string, unknown>;
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] } }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

/**
 * Gemini's `contents` use `user`/`model` roles (not `assistant`) and,
 * like Anthropic, expect the transcript to start on a user turn. Merge
 * consecutive same-role turns, remap the role, then drop any leading
 * model turn (an agent greeting before the customer said anything).
 */
function normalizeForGemini(messages: ChatMessage[]): GeminiContent[] {
  const merged = mergeConsecutive(messages);
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift();
  }
  const turns =
    merged.length > 0
      ? merged
      : [
          {
            role: 'user' as const,
            content: '(The customer has not sent a message yet.)',
          },
        ];
  return turns.map((m) => {
    const parts: GeminiPart[] = [];
    if (m.content) parts.push({ text: m.content });
    if (m.attachment) {
      parts.push({
        inlineData: {
          mimeType: m.attachment.mimeType,
          data: m.attachment.base64,
        },
      });
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}

function addUsage(a: AiUsage | null, b: AiUsage | null): AiUsage | null {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

async function callGemini(
  args: ProviderArgs,
  contents: GeminiContent[]
): Promise<GeminiResponse | null> {
  const { apiKey, model, systemPrompt, timeoutMs, tools } = args;
  const body: Record<string, unknown> = {
    contents,
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
  };
  if (tools && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  let res: Response;
  try {
    res = await fetch(GEMINI_URL(model), {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw toNetworkError(err);
  }
  if (!res.ok) {
    throw await providerHttpError('Gemini', res);
  }
  return (await res.json().catch(() => null)) as GeminiResponse | null;
}

async function runTool(
  tools: AiTool[],
  name: string,
  args: unknown
): Promise<Record<string, unknown>> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { error: `Unknown tool: ${name}` };
  try {
    return await tool.execute(
      (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    );
  } catch (err) {
    console.error(
      `[ai tools] ${name} failed:`,
      err instanceof Error ? err.message : err
    );
    return {
      error:
        'The tool failed. Do not retry; tell the customer you will check and get back, or hand off.',
    };
  }
}

/**
 * Call Gemini's generateContent endpoint with the server's own key.
 * Returns the final assistant text + token usage (handoff parsing
 * happens in `generateReply`). With `tools`, runs the function-calling
 * loop: execute each requested tool and send the results back until the
 * model answers in text (at most MAX_TOOL_ROUNDS round trips).
 */
export async function generateGemini(
  args: ProviderArgs
): Promise<ProviderResult> {
  const tools = args.tools ?? [];
  const contents = normalizeForGemini(args.messages);
  let usage: AiUsage | null = null;

  for (let round = 0; ; round++) {
    const data = await callGemini(args, contents);
    usage = addUsage(
      usage,
      normalizeUsage({
        prompt: data?.usageMetadata?.promptTokenCount,
        completion: data?.usageMetadata?.candidatesTokenCount,
        total: data?.usageMetadata?.totalTokenCount,
      })
    );
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const calls = parts
      .map(
        (p) => p.functionCall as { name?: string; args?: unknown } | undefined
      )
      .filter((c): c is { name: string; args?: unknown } => !!c?.name);

    if (calls.length === 0 || tools.length === 0) {
      const text = parts
        .map((p) => (typeof p.text === 'string' && !p.thought ? p.text : ''))
        .join('')
        .trim();
      if (!text) {
        throw new AiError('Gemini returned an empty response.', {
          code: 'empty_response',
        });
      }
      return { text, usage };
    }

    if (round >= MAX_TOOL_ROUNDS) {
      throw new AiError('Gemini kept calling tools without answering.', {
        code: 'tool_loop',
      });
    }

    // Echo the model turn back as-is (it may carry thought signatures),
    // then answer every call in one user turn.
    contents.push({ role: 'model', parts });
    const results = await Promise.all(
      calls.map((c) => runTool(tools, c.name, c.args))
    );
    contents.push({
      role: 'user',
      parts: calls.map((c, i) => ({
        functionResponse: { name: c.name, response: results[i] },
      })),
    });
  }
}
