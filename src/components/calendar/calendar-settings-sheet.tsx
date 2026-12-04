'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  normalizeWeeklyHours,
  type WeeklyHours,
} from '@/lib/calendar/availability';
import { isValidTimeZone, toMinutes } from '@/lib/calendar/time';
import type { CalendarConfig } from '@/lib/calendar/service';

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';
/** Monday first, the way the week view shows it. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

interface TemplateOption {
  name: string;
  language: string | null;
}

function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['America/Sao_Paulo', 'America/Manaus', 'America/Fortaleza', 'UTC'];
  }
}

export function CalendarSettingsSheet({
  open,
  onOpenChange,
  config,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: CalendarConfig;
  onSaved: () => void;
}) {
  const t = useTranslations('Calendar.settings');
  const tDays = useTranslations('Calendar.days');
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();
  const zones = useMemo(() => timeZones(), []);

  const [timezone, setTimezone] = useState(config.timezone);
  const [slotMinutes, setSlotMinutes] = useState(config.slotMinutes);
  const [noticeHours, setNoticeHours] = useState(config.minNoticeMinutes / 60);
  const [maxDays, setMaxDays] = useState(config.maxDaysAhead);
  const [hours, setHours] = useState<WeeklyHours>(config.weeklyHours);
  const [aiBooking, setAiBooking] = useState(config.aiBookingEnabled);
  const [reminder, setReminder] = useState(config.reminderEnabled);
  const [reminderHours, setReminderHours] = useState(
    config.reminderHoursBefore
  );
  const [template, setTemplate] = useState(config.reminderTemplateName ?? '');
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [saving, setSaving] = useState(false);

  // Reset from the saved config every time the sheet opens.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setTimezone(config.timezone);
    setSlotMinutes(config.slotMinutes);
    setNoticeHours(config.minNoticeMinutes / 60);
    setMaxDays(config.maxDaysAhead);
    setHours(config.weeklyHours);
    setAiBooking(config.aiBookingEnabled);
    setReminder(config.reminderEnabled);
    setReminderHours(config.reminderHoursBefore);
    setTemplate(config.reminderTemplateName ?? '');
  }, [open, config]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    supabase
      .from('message_templates')
      .select('name, language')
      .eq('status', 'APPROVED')
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setTemplates((data ?? []) as TemplateOption[]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  function updateRange(
    day: number,
    i: number,
    key: 'start' | 'end',
    value: string
  ) {
    setHours((prev) => ({
      ...prev,
      [day]: prev[String(day)].map((r, j) =>
        j === i ? { ...r, [key]: value } : r
      ),
    }));
  }
  function addRange(day: number) {
    setHours((prev) => {
      const ranges = prev[String(day)] ?? [];
      const last = ranges[ranges.length - 1];
      const next = last
        ? { start: last.end, end: '18:00' }
        : { start: '09:00', end: '18:00' };
      return { ...prev, [day]: [...ranges, next] };
    });
  }
  function removeRange(day: number, i: number) {
    setHours((prev) => ({
      ...prev,
      [day]: prev[String(day)].filter((_, j) => j !== i),
    }));
  }

  const badRange = Object.values(hours).some((ranges) =>
    ranges.some(
      (r) => !r.start || !r.end || toMinutes(r.start) >= toMinutes(r.end)
    )
  );
  const reminderIncomplete = reminder && !template;
  const valid =
    isValidTimeZone(timezone) &&
    slotMinutes >= 5 &&
    slotMinutes <= 480 &&
    noticeHours >= 0 &&
    noticeHours <= 168 &&
    maxDays >= 1 &&
    maxDays <= 365 &&
    reminderHours >= 1 &&
    reminderHours <= 168 &&
    !badRange &&
    !reminderIncomplete;

  async function handleSave() {
    if (!valid || saving || !accountId) return;
    setSaving(true);
    const chosen = templates.find((x) => x.name === template);
    const { error } = await supabase.from('calendar_settings').upsert({
      account_id: accountId,
      timezone,
      slot_minutes: Math.round(slotMinutes),
      min_notice_minutes: Math.round(noticeHours * 60),
      max_days_ahead: Math.round(maxDays),
      weekly_hours: normalizeWeeklyHours(hours),
      ai_booking_enabled: aiBooking,
      reminder_enabled: reminder,
      reminder_hours_before: Math.round(reminderHours),
      reminder_template_name: template || null,
      reminder_template_language: chosen?.language ?? null,
    });
    setSaving(false);
    if (error) {
      toast.error(t('saveError'));
      return;
    }
    toast.success(t('saved'));
    onSaved();
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="border-border bg-popover text-popover-foreground w-full p-0 data-[side=right]:sm:max-w-xl"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-border/50 border-b p-4">
            <SheetTitle className="text-popover-foreground">
              {t('title')}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 space-y-6 overflow-y-auto p-4">
            {/* General */}
            <section className="space-y-3">
              <div className="grid gap-2">
                <Label htmlFor="cal-tz" className="text-muted-foreground">
                  {t('timezone')}
                </Label>
                <select
                  id="cal-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {!zones.includes(timezone) && (
                    <option value={timezone}>{timezone}</option>
                  )}
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="cal-slot" className="text-muted-foreground">
                    {t('slotMinutes')}
                  </Label>
                  <Input
                    id="cal-slot"
                    type="number"
                    min={5}
                    max={480}
                    step={5}
                    value={slotMinutes}
                    onChange={(e) => setSlotMinutes(Number(e.target.value))}
                    className="border-border bg-muted"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="cal-notice" className="text-muted-foreground">
                    {t('noticeHours')}
                  </Label>
                  <Input
                    id="cal-notice"
                    type="number"
                    min={0}
                    max={168}
                    step={0.5}
                    value={noticeHours}
                    onChange={(e) => setNoticeHours(Number(e.target.value))}
                    className="border-border bg-muted"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="cal-days" className="text-muted-foreground">
                    {t('maxDays')}
                  </Label>
                  <Input
                    id="cal-days"
                    type="number"
                    min={1}
                    max={365}
                    value={maxDays}
                    onChange={(e) => setMaxDays(Number(e.target.value))}
                    className="border-border bg-muted"
                  />
                </div>
              </div>
            </section>

            {/* Opening hours */}
            <section className="space-y-2">
              <h3 className="text-foreground text-sm font-semibold">
                {t('openingHours')}
              </h3>
              <p className="text-muted-foreground text-xs">
                {t('openingHoursHint')}
              </p>
              <div className="divide-border border-border divide-y rounded-lg border">
                {DAY_ORDER.map((day) => {
                  const ranges = hours[String(day)] ?? [];
                  return (
                    <div key={day} className="flex items-start gap-3 p-2.5">
                      <div className="flex w-28 shrink-0 items-center gap-2 pt-1.5">
                        <Switch
                          checked={ranges.length > 0}
                          onCheckedChange={(on) =>
                            on
                              ? addRange(day)
                              : setHours((prev) => ({ ...prev, [day]: [] }))
                          }
                          aria-label={tDays(String(day))}
                        />
                        <span className="text-sm">{tDays(String(day))}</span>
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5">
                        {ranges.length === 0 && (
                          <span className="text-muted-foreground pt-1.5 text-sm">
                            {t('closed')}
                          </span>
                        )}
                        {ranges.map((r, i) => (
                          <div key={i} className="flex items-center gap-1.5">
                            <Input
                              type="time"
                              value={r.start}
                              onChange={(e) =>
                                updateRange(day, i, 'start', e.target.value)
                              }
                              className="border-border bg-muted h-8 w-28"
                              aria-label={t('from')}
                            />
                            <span className="text-muted-foreground text-xs">
                              {t('to')}
                            </span>
                            <Input
                              type="time"
                              value={r.end}
                              onChange={(e) =>
                                updateRange(day, i, 'end', e.target.value)
                              }
                              className="border-border bg-muted h-8 w-28"
                              aria-label={t('until')}
                            />
                            <button
                              type="button"
                              onClick={() => removeRange(day, i)}
                              className="text-muted-foreground hover:text-foreground p-1"
                              aria-label={t('removeRange')}
                            >
                              <X className="size-3.5" />
                            </button>
                            {i === ranges.length - 1 && (
                              <button
                                type="button"
                                onClick={() => addRange(day)}
                                className="text-muted-foreground hover:text-foreground p-1"
                                aria-label={t('addRange')}
                              >
                                <Plus className="size-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {badRange && (
                <p className="text-xs text-red-400">{t('badRange')}</p>
              )}
            </section>

            {/* AI */}
            <section className="border-border flex items-start justify-between gap-4 rounded-lg border p-3">
              <div>
                <h3 className="text-foreground text-sm font-semibold">
                  {t('aiTitle')}
                </h3>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t('aiHint')}
                </p>
              </div>
              <Switch
                checked={aiBooking}
                onCheckedChange={setAiBooking}
                aria-label={t('aiTitle')}
              />
            </section>

            {/* Reminder */}
            <section className="border-border space-y-3 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-foreground text-sm font-semibold">
                    {t('reminderTitle')}
                  </h3>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {t('reminderHint')}
                  </p>
                </div>
                <Switch
                  checked={reminder}
                  onCheckedChange={setReminder}
                  aria-label={t('reminderTitle')}
                />
              </div>
              {reminder && (
                <div className="grid grid-cols-[1fr_120px] gap-3">
                  <div className="grid gap-2">
                    <Label
                      htmlFor="cal-template"
                      className="text-muted-foreground"
                    >
                      {t('reminderTemplate')}
                    </Label>
                    <select
                      id="cal-template"
                      value={template}
                      onChange={(e) => setTemplate(e.target.value)}
                      className={SELECT_CLASS}
                    >
                      <option value="">{t('pickTemplate')}</option>
                      {templates.map((x) => (
                        <option key={`${x.name}:${x.language}`} value={x.name}>
                          {x.name} {x.language ? `(${x.language})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-2">
                    <Label
                      htmlFor="cal-rem-hours"
                      className="text-muted-foreground"
                    >
                      {t('reminderHours')}
                    </Label>
                    <Input
                      id="cal-rem-hours"
                      type="number"
                      min={1}
                      max={168}
                      value={reminderHours}
                      onChange={(e) => setReminderHours(Number(e.target.value))}
                      className="border-border bg-muted"
                    />
                  </div>
                  <p className="text-muted-foreground col-span-2 text-xs">
                    {t('reminderVars')}
                  </p>
                  {templates.length === 0 && (
                    <p className="col-span-2 text-xs text-amber-300">
                      {t('noTemplates')}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          <div className="border-border/50 bg-popover/80 flex gap-2 border-t p-4">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="border-border text-muted-foreground hover:bg-muted flex-1 bg-transparent"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={handleSave}
              disabled={!valid || saving}
              className="flex-1"
            >
              {saving ? t('saving') : t('save')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
