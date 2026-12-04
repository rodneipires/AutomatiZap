import type { PaymentProvider } from './provider';
import { AsaasProvider } from './providers/asaas';

// The ONLY place in the app that decides which gateway is active.
// No API route or UI component should import a concrete provider
// from `./providers/*` directly — always go through this factory.
// Switching gateways later means adding a new adapter file + a new
// `case` here + flipping the env var, nothing else.

let _provider: PaymentProvider | null = null;

export function getProvider(): PaymentProvider {
  if (_provider) return _provider;

  const name = process.env.BILLING_PROVIDER;
  switch (name) {
    case 'asaas':
      _provider = new AsaasProvider();
      return _provider;
    default:
      // Fail closed — same philosophy as the Meta webhook signature
      // check: an unset/unrecognized provider must never silently
      // fall back to something, it must break loudly.
      throw new Error(
        `[billing] BILLING_PROVIDER is "${name ?? '(unset)'}" — expected "asaas". ` +
          'Set the env var to enable billing.',
      );
  }
}

export type { PaymentProvider } from './provider';
export * from './provider';
