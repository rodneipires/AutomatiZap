'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { WeekView } from '@/components/calendar/week-view';
import { AppointmentForm } from '@/components/calendar/appointment-form';
import { CalendarSettingsSheet } from '@/components/calendar/calendar-settings-sheet';
import {
  configFromRow,
  DEFAULT_CALENDAR_CONFIG,
  type CalendarConfig,
} from '@/lib/calendar/service';
import { addDays, zonedToUtc } from '@/lib/calendar/time';
import { todayIn, weekStart as mondayOf } from '@/lib/calendar/week';
import type { Appointment } from '@/types';

const SELECT = '*, contact:contacts(id, name, phone)';

export default function CalendarPage() {
  const t = useTranslations('Calendar.page');
  const locale = useLocale();
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();
  const canBook = useCan('send-messages');
  const canConfigure = useCan('edit-settings');

  const [config, setConfig] = useState<CalendarConfig>(DEFAULT_CALENDAR_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [week, setWeek] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [showCancelled, setShowCancelled] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [slot, setSlot] = useState<{ date: string; time: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadConfig = useCallback(async () => {
    if (!accountId) return;
    const { data } = await supabase
      .from('calendar_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle();
    const next = configFromRow(data ?? null);
    setConfig(next);
    setWeek((w) => w ?? mondayOf(todayIn(next.timezone)));
    setConfigLoaded(true);
  }, [supabase, accountId]);

  const loadWeek = useCallback(async () => {
    if (!accountId || !week) return;
    const from = zonedToUtc(week, '00:00', config.timezone).toISOString();
    const to = zonedToUtc(
      addDays(week, 7),
      '00:00',
      config.timezone
    ).toISOString();
    const { data, error } = await supabase
      .from('appointments')
      .select(SELECT)
      .eq('account_id', accountId)
      .gte('starts_at', from)
      .lt('starts_at', to)
      .order('starts_at');
    if (error) {
      toast.error(t('loadError'));
      return;
    }
    setAppointments((data ?? []) as Appointment[]);
  }, [supabase, accountId, week, config.timezone, t]);

  // Both loaders only set state after awaiting Supabase.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadConfig();
  }, [loadConfig]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadWeek();
  }, [loadWeek]);

  // Live: bookings made by the AI (or a teammate) show up without a refresh.
  useEffect(() => {
    if (!accountId) return;
    const channel = supabase
      .channel(`calendar-${accountId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          loadWeek();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, accountId, loadWeek]);

  const visible = useMemo(
    () =>
      showCancelled
        ? appointments
        : appointments.filter((a) => a.status !== 'cancelled'),
    [appointments, showCancelled]
  );

  function openNew(date?: string, time?: string) {
    setEditing(null);
    setSlot(date && time ? { date, time } : null);
    setFormOpen(true);
  }

  if (!configLoaded || !week) {
    return (
      <div className="space-y-6">
        <div className="bg-muted h-8 w-48 animate-pulse rounded" />
        <div className="bg-muted/50 h-[480px] animate-pulse rounded-xl" />
      </div>
    );
  }

  const rangeLabel = (() => {
    const first = new Date(`${week}T12:00:00Z`);
    const last = new Date(`${addDays(week, 6)}T12:00:00Z`);
    const fmt = (d: Date, withYear: boolean) =>
      d.toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        ...(withYear ? { year: 'numeric' } : {}),
        timeZone: 'UTC',
      });
    return `${fmt(first, false)} - ${fmt(last, true)}`;
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="bg-primary/10 flex size-9 items-center justify-center rounded-lg">
            <CalendarDays className="text-primary size-5" />
          </div>
          <div>
            <h1 className="text-foreground text-lg font-semibold">
              {t('title')}
            </h1>
            <p className="text-muted-foreground text-sm">
              {config.aiBookingEnabled ? t('subtitleAiOn') : t('subtitleAiOff')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canConfigure && (
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              <Settings className="size-4" />
              {t('settings')}
            </Button>
          )}
          {canBook && (
            <Button onClick={() => openNew()}>
              <Plus className="size-4" />
              {t('newAppointment')}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWeek(mondayOf(todayIn(config.timezone)))}
          >
            {t('today')}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setWeek(addDays(week, -7))}
            aria-label={t('previousWeek')}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setWeek(addDays(week, 7))}
            aria-label={t('nextWeek')}
          >
            <ChevronRight className="size-4" />
          </Button>
          <span className="text-foreground text-sm font-medium">
            {rangeLabel}
          </span>
        </div>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <Switch checked={showCancelled} onCheckedChange={setShowCancelled} />
          {t('showCancelled')}
        </label>
      </div>

      <WeekView
        weekStart={week}
        timezone={config.timezone}
        weeklyHours={config.weeklyHours}
        slotMinutes={config.slotMinutes}
        appointments={visible}
        canCreate={canBook}
        onSelectSlot={(date, time) => openNew(date, time)}
        onOpenAppointment={(a) => {
          setEditing(a);
          setSlot(null);
          setFormOpen(true);
        }}
      />
      <p className="text-muted-foreground text-xs">
        {t('timezoneNote', { timezone: config.timezone })}
      </p>

      <AppointmentForm
        open={formOpen}
        onOpenChange={setFormOpen}
        appointment={editing}
        defaultDate={slot?.date}
        defaultTime={slot?.time}
        timezone={config.timezone}
        slotMinutes={config.slotMinutes}
        weeklyHours={config.weeklyHours}
        canEdit={canBook}
        onSaved={loadWeek}
      />

      {canConfigure && (
        <CalendarSettingsSheet
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          config={config}
          onSaved={() => {
            loadConfig();
            loadWeek();
          }}
        />
      )}
    </div>
  );
}
