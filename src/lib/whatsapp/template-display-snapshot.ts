/**
 * Builds the fully-resolved DISPLAY shape of a sent WhatsApp template
 * (header/footer/buttons after send-time substitution) so the inbox
 * bubble can render what the customer actually received on their
 * phone — not just the body, which is all `messages.content_text`
 * ever captured before migration 047 added `template_components`.
 *
 * Deliberately separate from `template-send-builder.ts`: that module
 * builds only the DELTA Meta needs on the wire (it omits static
 * QUICK_REPLY/PHONE_NUMBER buttons, since Meta already knows them
 * from the approved template) — this module builds what the bubble
 * should SHOW, so it always includes every button, static or not.
 */

import type { MessageTemplate, TemplateButton } from '@/types';
import { extractVariableIndices } from './template-validators';
import type { SendTimeParams } from './template-send-builder';

export type TemplateDisplayHeader =
  | { type: 'text'; text: string }
  | { type: 'image' | 'video' | 'document'; mediaUrl?: string; filename?: string };

export type TemplateDisplayButton =
  | { type: 'QUICK_REPLY'; text: string }
  | { type: 'URL'; text: string; url: string }
  | { type: 'PHONE_NUMBER'; text: string; phoneNumber: string }
  | { type: 'COPY_CODE'; text: string };

export interface TemplateDisplaySnapshot {
  header?: TemplateDisplayHeader;
  footer?: string;
  buttons?: TemplateDisplayButton[];
}

/** Replaces every `{{n}}` in `text` with `params[n-1]`, leaving unmatched placeholders as-is. */
export function renderTemplateVariable(text: string, params: string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_, raw) => {
    const idx = Number(raw) - 1;
    return params[idx] ?? `{{${raw}}}`;
  });
}

function buildDisplayHeader(
  template: MessageTemplate,
  params: SendTimeParams,
): TemplateDisplayHeader | undefined {
  const headerType = template.header_type;
  if (!headerType) return undefined;

  if (headerType === 'text') {
    const content = template.header_content ?? '';
    if (!content) return undefined;
    const hasVariable = extractVariableIndices(content).length > 0;
    const text =
      hasVariable && params.headerText
        ? renderTemplateVariable(content, [params.headerText])
        : content;
    return { type: 'text', text };
  }

  return {
    type: headerType,
    mediaUrl: params.headerMediaUrl ?? template.header_media_url,
    filename: template.header_filename,
  };
}

function buildDisplayButton(button: TemplateButton, override: string | undefined): TemplateDisplayButton {
  switch (button.type) {
    case 'QUICK_REPLY':
      return { type: 'QUICK_REPLY', text: button.text };
    case 'URL': {
      const url =
        extractVariableIndices(button.url).length > 0 && override
          ? renderTemplateVariable(button.url, [override])
          : button.url;
      return { type: 'URL', text: button.text, url };
    }
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: button.text, phoneNumber: button.phone_number };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', text: override?.trim() || button.example };
  }
}

export function buildTemplateDisplaySnapshot(
  template: MessageTemplate,
  params: SendTimeParams,
): TemplateDisplaySnapshot {
  const snapshot: TemplateDisplaySnapshot = {};

  const header = buildDisplayHeader(template, params);
  if (header) snapshot.header = header;

  if (template.footer_text) snapshot.footer = template.footer_text;

  if (template.buttons?.length) {
    snapshot.buttons = template.buttons.map((btn, i) => buildDisplayButton(btn, params.buttonParams?.[i]));
  }

  return snapshot;
}
