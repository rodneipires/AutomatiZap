import { describe, expect, it } from 'vitest';
import { resolveRegistrationPin } from './onboarding';

describe('resolveRegistrationPin', () => {
  it('returns an explicitly supplied PIN unchanged, regardless of onboarding method', () => {
    expect(resolveRegistrationPin('123456', 'manual')).toBe('123456');
    expect(resolveRegistrationPin('654321', 'embedded_signup')).toBe('654321');
  });

  it('generates a random 6-digit PIN for Embedded Signup when none is supplied', () => {
    const pin = resolveRegistrationPin(null, 'embedded_signup');
    expect(pin).not.toBeNull();
    expect(pin).toMatch(/^\d{6}$/);
  });

  it('generates a different PIN on each call (not a hardcoded constant)', () => {
    const pins = new Set(
      Array.from({ length: 20 }, () => resolveRegistrationPin(null, 'embedded_signup')),
    );
    expect(pins.size).toBeGreaterThan(1);
  });

  it('returns null for the manual path with no PIN (TEST-number carve-out, issue #242)', () => {
    expect(resolveRegistrationPin(null, 'manual')).toBeNull();
  });

  it('returns null for the manual path with an empty-string PIN', () => {
    expect(resolveRegistrationPin('', 'manual')).toBeNull();
  });
});
