import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const auth = {
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn(),
};
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth }),
}));

const { GET } = await import('./route');

const call = (query: string) =>
  GET(
    new Request(
      `https://app.example.com/auth/callback${query}`
    ) as unknown as NextRequest
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('GET /auth/callback', () => {
  it('exchanges the code and goes to the reset page', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call('?code=abc&next=/reset-password');
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('abc');
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/reset-password'
    );
  });

  it('accepts token_hash links too', async () => {
    auth.verifyOtp.mockResolvedValue({ error: null });
    const res = await call('?token_hash=h1&type=recovery&next=/reset-password');
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      type: 'recovery',
      token_hash: 'h1',
    });
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/reset-password'
    );
  });

  it('sends an expired reset link back to "forgot password" with an explanation', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      error: { message: 'expired' },
    });
    const res = await call('?code=old&next=/reset-password');
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/forgot-password?error=link_expired'
    );
  });

  it('sends other failed links to login', async () => {
    const res = await call('?next=/dashboard');
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/login?error=link_expired'
    );
  });

  it('never redirects to another site', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const res = await call('?code=abc&next=//evil.example/phish');
    expect(res.headers.get('location')).toBe(
      'https://app.example.com/dashboard'
    );
  });

  it('ignores unknown token types', async () => {
    const res = await call('?token_hash=h1&type=weird');
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(res.headers.get('location')).toContain('/login?error=link_expired');
  });
});
