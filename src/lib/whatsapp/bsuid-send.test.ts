import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addressee,
  sendInteractiveButtons,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
} from "./meta-api";
import { resolveSendTarget } from "./phone-utils";

// Sending to customers who hide their number behind a WhatsApp username:
// Meta takes their Business-Scoped User ID (BSUID) in `recipient`, with
// `to` omitted. The phone number stays the default whenever we have one.

const BSUID = "US.13491208655302741918";

describe("addressee", () => {
  it("uses the phone number when there is one, even if a BSUID is known", () => {
    expect(addressee("5511999990000", BSUID)).toEqual({ to: "5511999990000" });
  });

  it("falls back to the BSUID in `recipient` when there is no phone", () => {
    expect(addressee("", BSUID)).toEqual({ recipient: BSUID });
    expect(addressee(null, BSUID)).toEqual({ recipient: BSUID });
  });

  it("throws when there is neither", () => {
    expect(() => addressee("", null)).toThrow(/BSUID/);
  });
});

describe("resolveSendTarget", () => {
  it("returns phone variants for a valid phone", () => {
    const t = resolveSendTarget({ phone: "+55 11 99999-0000", wa_user_id: BSUID });
    expect(t?.hasValidPhone).toBe(true);
    expect(t?.phone).toBe("5511999990000");
    expect(t?.variants[0]).toBe("5511999990000");
    expect(t?.recipientUserId).toBe(BSUID);
  });

  it("returns a single BSUID attempt when the contact has no phone", () => {
    expect(resolveSendTarget({ phone: "", wa_user_id: BSUID })).toEqual({
      phone: "",
      hasValidPhone: false,
      recipientUserId: BSUID,
      variants: [""],
    });
  });

  it("uses the BSUID when the stored phone is invalid", () => {
    const t = resolveSendTarget({ phone: "123", wa_user_id: BSUID });
    expect(t?.hasValidPhone).toBe(false);
    expect(t?.variants).toEqual([""]);
  });

  it("returns null with neither a valid phone nor a BSUID", () => {
    expect(resolveSendTarget({ phone: "", wa_user_id: null })).toBeNull();
    expect(resolveSendTarget({ phone: "123" })).toBeNull();
  });
});

describe("send helpers — BSUID payload", () => {
  let captured: Record<string, unknown> | null = null;
  beforeEach(() => {
    captured = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = init?.body ? JSON.parse(init.body as string) : null;
        return {
          ok: true,
          json: async () => ({
            contacts: [{ input: BSUID, user_id: BSUID }],
            messages: [{ id: "wamid.TEST" }],
          }),
        } as Response;
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const BASE = { phoneNumberId: "pn", accessToken: "tok" } as const;

  it("text: sends `recipient` and omits `to` when there is no phone", async () => {
    const r = await sendTextMessage({ ...BASE, to: "", recipientUserId: BSUID, text: "oi" });
    expect(captured?.recipient).toBe(BSUID);
    expect(captured).not.toHaveProperty("to");
    expect(r.messageId).toBe("wamid.TEST");
  });

  it("text: keeps sending by phone (no `recipient`) when a phone exists", async () => {
    await sendTextMessage({ ...BASE, to: "5511999990000", recipientUserId: BSUID, text: "oi" });
    expect(captured?.to).toBe("5511999990000");
    expect(captured).not.toHaveProperty("recipient");
  });

  it("template, interactive and reaction also address by BSUID", async () => {
    await sendTemplateMessage({ ...BASE, to: "", recipientUserId: BSUID, templateName: "hello" });
    expect(captured?.recipient).toBe(BSUID);

    await sendInteractiveButtons({
      ...BASE,
      to: "",
      recipientUserId: BSUID,
      bodyText: "Escolha",
      buttons: [{ id: "a", title: "A" }],
    });
    expect(captured?.recipient).toBe(BSUID);

    await sendReactionMessage({ ...BASE, to: "", recipientUserId: BSUID, targetMessageId: "wamid.X", emoji: "👍" });
    expect(captured?.recipient).toBe(BSUID);
    expect(captured).not.toHaveProperty("to");
  });
});
