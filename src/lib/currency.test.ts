import { describe, expect, it } from "vitest";
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  formatCurrency,
  formatCurrencyShort,
} from "./currency";

// The runtime's default ICU locale (`Intl.NumberFormat(undefined, ...)`)
// varies by machine — e.g. pt-BR renders "1.234", en-US renders "1,234".
// formatCurrency deliberately follows that locale (see its docstring), so
// assertions here check the digits, not a specific separator style.
function digitsOf(formatted: string): string {
  return formatted.replace(/\D/g, "");
}

describe("formatCurrency", () => {
  it("formats whole amounts with no minor units", () => {
    const out = formatCurrency(1234, "USD");
    expect(digitsOf(out)).toBe("1234");
    expect(out).not.toContain(".00");
    expect(out).not.toContain(",00");
  });

  it("defaults to USD when no currency is given", () => {
    expect(formatCurrency(10)).toBe(formatCurrency(10, DEFAULT_CURRENCY));
  });

  it("treats an empty-string currency as the default", () => {
    expect(formatCurrency(10, "")).toBe(formatCurrency(10, DEFAULT_CURRENCY));
  });

  it("coerces non-finite values to 0", () => {
    expect(formatCurrency(Number.NaN, "USD")).toContain("0");
  });

  it("renders a well-formed but unknown ISO code without throwing", () => {
    // Intl is lenient here — it uses the code as the symbol.
    const out = formatCurrency(1234, "ZZZ");
    expect(out).toContain("ZZZ");
    expect(digitsOf(out)).toBe("1234");
  });

  it("never throws on a structurally invalid code (no DB CHECK on deals.currency)", () => {
    for (const bad of ["United States", "US", "USDD", "12", "u$d"]) {
      expect(() => formatCurrency(1234, bad)).not.toThrow();
      // Fallback format is "CODE amount" — a numeric-looking code (e.g.
      // "12") would prepend its own digits, so check the amount lands
      // at the end rather than that the whole string is just "1234".
      expect(digitsOf(formatCurrency(1234, bad))).toMatch(/1234$/);
    }
  });

  it("formats every offered currency without throwing", () => {
    for (const c of CURRENCIES) {
      expect(() => formatCurrency(1000, c.code)).not.toThrow();
    }
  });
});

describe("formatCurrencyShort", () => {
  it("abbreviates millions and thousands with the currency symbol", () => {
    expect(formatCurrencyShort(2_500_000, "USD")).toBe("$2.5M");
    expect(formatCurrencyShort(3_400, "USD")).toBe("$3.4k");
    expect(formatCurrencyShort(900, "USD")).toBe("$900");
  });

  it("uses the matching symbol for non-USD currencies", () => {
    expect(formatCurrencyShort(1_000, "EUR")).toBe("€1.0k");
    expect(formatCurrencyShort(1_000, "BRL")).toBe("R$1.0k");
  });

  it("falls back to the code prefix for unknown currencies (no throw)", () => {
    expect(formatCurrencyShort(1_000, "ZZZ")).toBe("ZZZ 1.0k");
  });
});
