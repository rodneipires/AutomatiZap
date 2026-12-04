import { describe, expect, it } from "vitest";
import { buildTemplateDisplaySnapshot, renderTemplateVariable } from "./template-display-snapshot";
import type { MessageTemplate } from "@/types";

function baseTemplate(overrides: Partial<MessageTemplate> = {}): MessageTemplate {
  return {
    id: "tpl_1",
    user_id: "user_1",
    name: "welcome",
    category: "Marketing",
    body_text: "Hello {{1}}!",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("renderTemplateVariable", () => {
  it("replaces {{n}} placeholders with the matching param", () => {
    expect(renderTemplateVariable("Hi {{1}}, code {{2}}", ["Ana", "42"])).toBe(
      "Hi Ana, code 42",
    );
  });

  it("leaves unmatched placeholders as-is", () => {
    expect(renderTemplateVariable("Hi {{1}}", [])).toBe("Hi {{1}}");
  });
});

describe("buildTemplateDisplaySnapshot", () => {
  it("returns an empty snapshot for a plain body-only template", () => {
    const snapshot = buildTemplateDisplaySnapshot(baseTemplate(), { body: ["Ana"] });
    expect(snapshot).toEqual({});
  });

  it("resolves a TEXT header variable from headerText", () => {
    const template = baseTemplate({ header_type: "text", header_content: "Hi {{1}}" });
    const snapshot = buildTemplateDisplaySnapshot(template, { headerText: "Ana" });
    expect(snapshot.header).toEqual({ type: "text", text: "Hi Ana" });
  });

  it("keeps a static TEXT header as-is when there is no variable", () => {
    const template = baseTemplate({ header_type: "text", header_content: "Welcome" });
    const snapshot = buildTemplateDisplaySnapshot(template, {});
    expect(snapshot.header).toEqual({ type: "text", text: "Welcome" });
  });

  it("carries a static media header through", () => {
    const template = baseTemplate({
      header_type: "image",
      header_media_url: "https://example.com/banner.jpg",
    });
    const snapshot = buildTemplateDisplaySnapshot(template, {});
    expect(snapshot.header).toEqual({
      type: "image",
      mediaUrl: "https://example.com/banner.jpg",
      filename: undefined,
    });
  });

  it("carries the footer through untouched", () => {
    const template = baseTemplate({ footer_text: "Sent by AutomatiZap" });
    const snapshot = buildTemplateDisplaySnapshot(template, {});
    expect(snapshot.footer).toBe("Sent by AutomatiZap");
  });

  it("includes every button type, static ones included", () => {
    const template = baseTemplate({
      buttons: [
        { type: "QUICK_REPLY", text: "Chat Ao Vivo" },
        { type: "URL", text: "Acessar o Labs", url: "https://example.com/labs" },
        { type: "PHONE_NUMBER", text: "Ligar", phone_number: "+5511999999999" },
        { type: "COPY_CODE", text: "Copiar código", example: "PROMO10" },
      ],
    });
    const snapshot = buildTemplateDisplaySnapshot(template, {});
    expect(snapshot.buttons).toEqual([
      { type: "QUICK_REPLY", text: "Chat Ao Vivo" },
      { type: "URL", text: "Acessar o Labs", url: "https://example.com/labs" },
      { type: "PHONE_NUMBER", text: "Ligar", phoneNumber: "+5511999999999" },
      { type: "COPY_CODE", text: "PROMO10" },
    ]);
  });

  it("substitutes a URL button's {{1}} suffix from buttonParams", () => {
    const template = baseTemplate({
      buttons: [{ type: "URL", text: "Ver pedido", url: "https://example.com/orders/{{1}}" }],
    });
    const snapshot = buildTemplateDisplaySnapshot(template, { buttonParams: { 0: "42" } });
    expect(snapshot.buttons).toEqual([
      { type: "URL", text: "Ver pedido", url: "https://example.com/orders/42" },
    ]);
  });

  it("prefers a COPY_CODE override over the template's example", () => {
    const template = baseTemplate({
      buttons: [{ type: "COPY_CODE", text: "Copiar código", example: "DEFAULT10" }],
    });
    const snapshot = buildTemplateDisplaySnapshot(template, { buttonParams: { 0: "OVERRIDE20" } });
    expect(snapshot.buttons).toEqual([{ type: "COPY_CODE", text: "OVERRIDE20" }]);
  });
});
