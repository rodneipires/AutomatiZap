/**
 * Tools ("function calling") the model may call during a reply. The
 * provider adapter runs the loop: the model asks for a tool, we execute
 * it, send the result back, and the model writes its final answer.
 *
 * Tools must never throw for business outcomes ("slot busy"): they
 * return a JSON result the model can read and explain. Unexpected
 * failures are caught by the adapter and reported back as an error.
 */

/** JSON-schema subset Gemini accepts for function parameters. */
export interface ToolParameterSchema {
  type: 'object';
  properties: Record<
    string,
    { type: 'string' | 'number' | 'integer' | 'boolean'; description: string }
  >;
  required?: string[];
}

export interface AiTool {
  name: string;
  description: string;
  parameters: ToolParameterSchema;
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** Most model <-> tool round trips in one reply (guards against loops). */
export const MAX_TOOL_ROUNDS = 5;

/** Read a string argument, trimmed ('' when missing or not a string). */
export function stringArg(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : '';
}
