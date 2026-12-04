import { describe, expect, it, afterEach, vi } from "vitest";

describe("getProvider", () => {
  const originalValue = process.env.BILLING_PROVIDER;

  afterEach(() => {
    if (originalValue === undefined) delete process.env.BILLING_PROVIDER;
    else process.env.BILLING_PROVIDER = originalValue;
  });

  it("throws when BILLING_PROVIDER is unset", async () => {
    delete process.env.BILLING_PROVIDER;
    vi.resetModules();
    const { getProvider } = await import("./index");
    expect(() => getProvider()).toThrow();
  });

  it("throws when BILLING_PROVIDER is unrecognized", async () => {
    process.env.BILLING_PROVIDER = "stripe";
    vi.resetModules();
    const { getProvider } = await import("./index");
    expect(() => getProvider()).toThrow();
  });

  it("returns the Asaas adapter when BILLING_PROVIDER=asaas", async () => {
    process.env.BILLING_PROVIDER = "asaas";
    vi.resetModules();
    const { getProvider } = await import("./index");
    expect(getProvider().name).toBe("asaas");
  });
});
