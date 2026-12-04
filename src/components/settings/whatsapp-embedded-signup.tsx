'use client';

import { useEffect, useRef, useState } from 'react';
import Script from 'next/script';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { META_API_VERSION } from '@/lib/whatsapp/meta-api-version';

declare global {
  interface Window {
    FB?: {
      init: (params: Record<string, unknown>) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        params: Record<string, unknown>,
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

interface EmbeddedSignupSessionInfo {
  waba_id?: string;
  phone_number_id?: string;
  business_id?: string;
  current_step?: string;
}

interface WhatsAppEmbeddedSignupProps {
  /** Called after the backend confirms the connection was saved. */
  onConnected: () => void;
}

/**
 * "Connect with Meta" button driving Embedded Signup end to end:
 * loads Meta's JS SDK lazily, opens FB.login, captures the
 * waba_id/phone_number_id Meta posts via `message`, and hands the
 * resulting `code` to the backend to finish onboarding.
 */
export function WhatsAppEmbeddedSignup({ onConnected }: WhatsAppEmbeddedSignupProps) {
  const t = useTranslations('Settings.whatsapp.embeddedSignup');
  const [connecting, setConnecting] = useState(false);
  const [coexistence, setCoexistence] = useState(false);
  const sessionInfoRef = useRef<EmbeddedSignupSessionInfo | null>(null);

  useEffect(() => {
    window.fbAsyncInit = function fbAsyncInit() {
      window.FB?.init({
        appId: process.env.NEXT_PUBLIC_META_APP_ID,
        autoLogAppEvents: true,
        xfbml: false,
        version: META_API_VERSION,
      });
    };
  }, []);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (
        event.origin !== 'https://www.facebook.com' &&
        event.origin !== 'https://web.facebook.com'
      ) {
        return;
      }

      let data: { type?: string; event?: string; data?: EmbeddedSignupSessionInfo };
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;

      switch (data.event) {
        case 'FINISH':
        case 'FINISH_ONLY_WABA':
        case 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING':
          sessionInfoRef.current = data.data ?? null;
          break;
        case 'CANCEL':
          console.warn('[embedded-signup] cancelled at step', data.data?.current_step);
          break;
        case 'ERROR':
          console.error('[embedded-signup] error event', data.data);
          break;
        default:
          // Defensive: coexistence's message shape has been evolving on
          // Meta's side, log unknown events instead of assuming a shape.
          console.warn('[embedded-signup] unrecognised message event', data);
      }
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  async function finishSignup(
    response: { authResponse?: { code?: string } },
    isCoexistence: boolean,
  ) {
    const code = response?.authResponse?.code;
    if (!code) {
      setConnecting(false);
      toast.error(t('toastCancelled'));
      return;
    }

    const session = sessionInfoRef.current;
    if (!session?.waba_id || !session?.phone_number_id) {
      setConnecting(false);
      toast.error(t('toastMissingIds'));
      return;
    }

    try {
      const res = await fetch('/api/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          waba_id: session.waba_id,
          phone_number_id: session.phone_number_id,
          business_id: session.business_id ?? null,
          is_coexistence: isCoexistence,
        }),
      });
      const data = await res.json();

      if (!res.ok || data.success === false) {
        toast.error(
          data.error || data.registration_error || t('toastFinishFailed'),
          { duration: 10000 },
        );
        return;
      }

      toast.success(
        data.phone_info?.verified_name
          ? t('toastConnectedNamed', { name: data.phone_info.verified_name })
          : t('toastConnected'),
      );
      onConnected();
    } catch (err) {
      console.error('Embedded signup finish failed:', err);
      toast.error(t('toastFinishFailed'));
    } finally {
      setConnecting(false);
    }
  }

  function handleConnect() {
    if (!window.FB) {
      toast.error(t('toastSdkLoading'));
      return;
    }

    const configId = coexistence
      ? process.env.NEXT_PUBLIC_META_COEXISTENCE_CONFIG_ID
      : process.env.NEXT_PUBLIC_META_CONFIG_ID;
    if (!configId) {
      toast.error(
        coexistence
          ? t('toastMissingCoexistenceConfig')
          : t('toastMissingConfig'),
      );
      return;
    }

    setConnecting(true);
    sessionInfoRef.current = null;

    window.FB.login(
      (response) => {
        void finishSignup(response, coexistence);
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        // Confirmed via a real connection: this correctly drives Meta's
        // popup through the coexistence flow and fires
        // `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` with
        // phone_number_id/waba_id/business_id populated (see the
        // `case` list in the message-event handler above).
        extras: coexistence ? { featureType: 'whatsapp_business_app_onboarding' } : {},
      },
    );
  }

  return (
    <div className="space-y-3">
      <Script
        id="facebook-jssdk"
        src="https://connect.facebook.net/en_US/sdk.js"
        strategy="lazyOnload"
      />

      <p className="text-sm text-muted-foreground">{t('coexistenceHint')}</p>

      <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
        <Checkbox
          checked={coexistence}
          onCheckedChange={(checked) => setCoexistence(checked === true)}
          aria-label={t('coexistenceAriaLabel')}
        />
        {t('coexistenceLabel')}
      </label>

      <Button
        type="button"
        size="lg"
        onClick={handleConnect}
        disabled={connecting}
        className="bg-primary hover:bg-primary/90 text-primary-foreground"
      >
        {connecting ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            {t('connecting')}
          </>
        ) : (
          t('connectButton')
        )}
      </Button>
    </div>
  );
}
