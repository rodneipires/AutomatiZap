'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CheckCircle, KeyRound, LinkIcon } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { authErrorKey } from '@/lib/auth/error-messages';
import {
  MIN_PASSWORD_LENGTH,
  isPasswordStrongEnough,
} from '@/lib/auth/constants';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { AuthBackground } from '@/components/auth-background';

type Stage = 'checking' | 'no_session' | 'form' | 'done';

const INPUT_CLASS =
  'border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20';

/**
 * Second half of "forgot password": the email link goes through
 * /auth/callback, which opens a recovery session, then lands here to
 * pick the new password.
 */
export default function ResetPasswordPage() {
  const t = useTranslations('ResetPasswordPage');
  const supabase = useMemo(() => createClient(), []);
  const [stage, setStage] = useState<Stage>('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Only someone who came through the email link has a session here.
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (!cancelled) setStage(data.user ? 'form' : 'no_session');
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError(t('errorPasswordMismatch'));
      return;
    }
    if (!isPasswordStrongEnough(password)) {
      setError(t('errorPasswordTooShort', { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    setLoading(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError(t(authErrorKey(updateError)));
      return;
    }
    setStage('done');
  }

  if (stage === 'checking') {
    return (
      <AuthBackground>
        <Card className="border-border bg-card">
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            {t('checking')}
          </CardContent>
        </Card>
      </AuthBackground>
    );
  }

  if (stage === 'no_session') {
    return (
      <AuthBackground>
        <Card className="border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/10">
              <LinkIcon className="h-6 w-6 text-amber-400" />
            </div>
            <CardTitle className="text-foreground text-xl">
              {t('expiredTitle')}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t('expiredDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Link href="/forgot-password">
              <Button className="w-full">{t('requestNewLink')}</Button>
            </Link>
            <Link href="/login">
              <Button
                variant="outline"
                className="border-border text-muted-foreground hover:bg-muted hover:text-foreground w-full"
              >
                {t('backToSignIn')}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </AuthBackground>
    );
  }

  if (stage === 'done') {
    return (
      <AuthBackground>
        <Card className="border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
              <CheckCircle className="text-primary h-6 w-6" />
            </div>
            <CardTitle className="text-foreground text-xl">
              {t('doneTitle')}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t('doneDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/dashboard">
              <Button className="w-full">{t('goToApp')}</Button>
            </Link>
          </CardContent>
        </Card>
      </AuthBackground>
    );
  }

  return (
    <AuthBackground>
      <Card className="border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
            <KeyRound className="text-primary h-6 w-6" />
          </div>
          <CardTitle className="text-foreground text-xl">
            {t('title')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                {t('passwordLabel')}
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder={t('passwordPlaceholder', {
                  min: MIN_PASSWORD_LENGTH,
                })}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={MIN_PASSWORD_LENGTH}
                className={INPUT_CLASS}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label
                htmlFor="confirm-password"
                className="text-muted-foreground"
              >
                {t('confirmPasswordLabel')}
              </Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                placeholder={t('confirmPasswordPlaceholder')}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={MIN_PASSWORD_LENGTH}
                className={INPUT_CLASS}
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="bg-primary text-primary-foreground hover:bg-primary/90 mt-2 h-10 w-full disabled:opacity-50"
            >
              {loading ? t('saving') : t('savePassword')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthBackground>
  );
}
