import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/whatsapp/encryption";

const h = vi.hoisted(() => ({
  configs: [] as { id: string; verify_token: string | null }[],
  configError: null as { message: string } | null,
  selectSpy: vi.fn(),
}));

// route.ts's supabaseAdmin() lazily creates ONE client and caches it in a
// module-scoped variable for the lifetime of the module — so createClient()
// itself only ever runs once across this whole test file. The `.from`/
// `.select` closures below read h.configs/h.configError live, at call
// time, rather than snapshotting them, so they still respect each test's
// beforeEach reset despite that caching.
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: (table: string) => {
      if (table !== "whatsapp_config") {
        throw new Error(`unexpected table: ${table}`);
      }
      return {
        select: () => {
          h.selectSpy();
          return Promise.resolve({ data: h.configs, error: h.configError });
        },
      };
    },
  })),
}));

import { GET } from "./route";

const ENV_TOKEN = process.env.META_WEBHOOK_VERIFY_TOKEN!;

function verifyUrl(params: Record<string, string>): string {
  const search = new URLSearchParams(params).toString();
  return `https://example.com/api/whatsapp/webhook?${search}`;
}

beforeEach(() => {
  h.configs = [];
  h.configError = null;
  h.selectSpy.mockClear();
});

describe("GET /api/whatsapp/webhook (verification)", () => {
  it("rejects a request with a missing or wrong hub.mode", async () => {
    const req = new Request(
      verifyUrl({
        "hub.mode": "unsubscribe",
        "hub.verify_token": ENV_TOKEN,
        "hub.challenge": "chal",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(400);
  });

  it("verifies against the bootstrap env var without ever touching the DB", async () => {
    const req = new Request(
      verifyUrl({
        "hub.mode": "subscribe",
        "hub.verify_token": ENV_TOKEN,
        "hub.challenge": "chal-123",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("chal-123");
    expect(h.selectSpy).not.toHaveBeenCalled();
  });

  it("falls back to a matching per-account DB token when the env var doesn't match", async () => {
    h.configs = [{ id: "cfg-1", verify_token: encrypt("account-own-token") }];

    const req = new Request(
      verifyUrl({
        "hub.mode": "subscribe",
        "hub.verify_token": "account-own-token",
        "hub.challenge": "chal-456",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("chal-456");
  });

  it("rejects when the token matches neither the env var nor any DB row", async () => {
    h.configs = [{ id: "cfg-1", verify_token: encrypt("account-own-token") }];

    const req = new Request(
      verifyUrl({
        "hub.mode": "subscribe",
        "hub.verify_token": "totally-wrong",
        "hub.challenge": "chal",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(403);
  });

  it("verifies against the env var even when the DB read fails", async () => {
    h.configError = { message: "connection refused" };

    const req = new Request(
      verifyUrl({
        "hub.mode": "subscribe",
        "hub.verify_token": ENV_TOKEN,
        "hub.challenge": "chal-789",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("chal-789");
  });

  it("still rejects when the DB read fails and the env var doesn't match", async () => {
    h.configError = { message: "connection refused" };

    const req = new Request(
      verifyUrl({
        "hub.mode": "subscribe",
        "hub.verify_token": "not-the-bootstrap-token",
        "hub.challenge": "chal",
      }),
    );
    const res = await GET(req);
    expect(res.status).toBe(403);
  });

  describe("when META_WEBHOOK_VERIFY_TOKEN is unset", () => {
    const original = process.env.META_WEBHOOK_VERIFY_TOKEN;
    beforeEach(() => {
      delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    });
    afterEach(() => {
      process.env.META_WEBHOOK_VERIFY_TOKEN = original;
    });

    it("falls through cleanly to the DB check instead of throwing", async () => {
      h.configs = [{ id: "cfg-1", verify_token: encrypt("account-own-token") }];

      const req = new Request(
        verifyUrl({
          "hub.mode": "subscribe",
          "hub.verify_token": "account-own-token",
          "hub.challenge": "chal",
        }),
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("chal");
    });
  });
});
