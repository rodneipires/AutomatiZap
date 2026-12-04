'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bot, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { WeeklyHours } from '@/lib/calendar/availability';
import {
  isValidDate,
  isValidTime,
  toMinutes,
  utcToZoned,
  weekdayOf,
  zonedToUtc,
} from '@/lib/calendar/time';
import type { Appointment, AppointmentStatus } from '@/types';

interface ContactOption {
  id: string;
  name: string | null;
  phone: string;
}

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';
const STATUSES: AppointmentStatus[] = [
  'scheduled',
  'completed',
  'no_show',
  'cancelled',
];
const OVERLAP = '23P01';

export function AppointmentForm({
  open,
  onOpenChange,
  appointment,
  defaultDate,
  defaultTime,
  timezone,
  slotMinutes,
  weeklyHours,
  canEdit,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = new appointment. */
  appointment: Appointment | null;
  defaultDate?: string;
  defaultTime?: string;
  timezone: string;
  slotMinutes: number;
  weeklyHours: WeeklyHours;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations('Calendar.form');
  const supabase = useMemo(() => createClient(), []);
  const { user, accountId } = useAuth();

  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [contactId, setContactId] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<AppointmentStatus>('scheduled');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the fields every time the sheet opens (prop-driven sync).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    if (appointment) {
      const local = utcToZoned(new Date(appointment.starts_at), timezone);
      setContactId(appointment.contact_id ?? '');
      setTitle(appointment.title);
      setDate(local.date);
      setTime(local.time);
      setNotes(appointment.notes ?? '');
      setStatus(appointment.status);
    } else {
      setContactId('');
      setTitle('');
      setDate(defaultDate ?? '');
      setTime(defaultTime ?? '');
      setNotes('');
      setStatus('scheduled');
    }
    setConfirmDelete(false);
  }, [open, appointment, defaultDate, defaultTime, timezone]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    supabase
      .from('contacts')
      .select('id, name, phone')
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setContacts((data ?? []) as ContactOption[]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  function contactLabel(id: string): string {
    const c = contacts.find((x) => x.id === id);
    return c ? c.name || c.phone : '';
  }

  function handleContactChange(id: string) {
    // Title follows the contact until the user types their own.
    if (!title.trim() || title === contactLabel(contactId))
      setTitle(contactLabel(id));
    setContactId(id);
  }

  const outsideHours = useMemo(() => {
    if (!isValidDate(date) || !isValidTime(time)) return false;
    const from = toMinutes(time);
    return !(weeklyHours[String(weekdayOf(date))] ?? []).some(
      (r) =>
        from >= toMinutes(r.start) && from + slotMinutes <= toMinutes(r.end)
    );
  }, [date, time, weeklyHours, slotMinutes]);

  const valid = !!title.trim() && isValidDate(date) && isValidTime(time);

  async function handleSave() {
    if (!valid || saving || !accountId) return;
    setSaving(true);
    const start = zonedToUtc(date, time, timezone);
    const end = new Date(start.getTime() + slotMinutes * 60000);
    const moved = appointment && appointment.starts_at !== start.toISOString();
    const fields = {
      contact_id: contactId || null,
      title: title.trim(),
      notes: notes.trim() || null,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status,
      cancelled_at:
        status === 'cancelled'
          ? (appointment?.cancelled_at ?? new Date().toISOString())
          : null,
      // A new time deserves a new reminder.
      ...(moved ? { reminder_sent_at: null, reminder_error: null } : {}),
    };
    const { error } = appointment
      ? await supabase
          .from('appointments')
          .update(fields)
          .eq('id', appointment.id)
      : await supabase
          .from('appointments')
          .insert({
            ...fields,
            account_id: accountId,
            created_by: user?.id ?? null,
            source: 'agent',
          });
    setSaving(false);
    if (error) {
      toast.error(error.code === OVERLAP ? t('overlap') : t('saveError'));
      return;
    }
    toast.success(appointment ? t('saved') : t('created'));
    onSaved();
    onOpenChange(false);
  }

  async function handleDelete() {
    if (!appointment) return;
    setSaving(true);
    const { error } = await supabase
      .from('appointments')
      .delete()
      .eq('id', appointment.id);
    setSaving(false);
    if (error) {
      toast.error(t('deleteError'));
      return;
    }
    toast.success(t('deleted'));
    onSaved();
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="border-border bg-popover text-popover-foreground w-full p-0 data-[side=right]:sm:max-w-lg"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-border/50 border-b p-4">
            <SheetTitle className="text-popover-foreground">
              {appointment ? t('editTitle') : t('newTitle')}
            </SheetTitle>
            {appointment?.source === 'ai' && (
              <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Bot className="size-3.5" />
                {t('bookedByAi')}
              </p>
            )}
          </SheetHeader>

          <fieldset
            disabled={!canEdit}
            className="flex-1 space-y-4 overflow-y-auto p-4"
          >
            <div className="grid gap-2">
              <Label htmlFor="appt-contact" className="text-muted-foreground">
                {t('contact')}
              </Label>
              <select
                id="appt-contact"
                value={contactId}
                onChange={(e) => handleContactChange(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">{t('noContact')}</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.phone}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="appt-title" className="text-muted-foreground">
                {t('title')}
              </Label>
              <Input
                id="appt-title"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('titlePlaceholder')}
                className="border-border bg-muted"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="appt-date" className="text-muted-foreground">
                  {t('date')}
                </Label>
                <Input
                  id="appt-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="border-border bg-muted"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="appt-time" className="text-muted-foreground">
                  {t('time')}
                </Label>
                <Input
                  id="appt-time"
                  type="time"
                  step={slotMinutes * 60}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="border-border bg-muted"
                />
              </div>
            </div>
            <p className="text-muted-foreground -mt-2 text-xs">
              {t('durationHint', { minutes: slotMinutes, timezone })}
            </p>
            {outsideHours && (
              <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-300">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {t('outsideHours')}
              </p>
            )}

            {appointment && (
              <div className="grid gap-2">
                <Label htmlFor="appt-status" className="text-muted-foreground">
                  {t('status')}
                </Label>
                <select
                  id="appt-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as AppointmentStatus)
                  }
                  className={SELECT_CLASS}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`statuses.${s}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="appt-notes" className="text-muted-foreground">
                {t('notes')}
              </Label>
              <Textarea
                id="appt-notes"
                value={notes}
                rows={4}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('notesPlaceholder')}
                className="border-border bg-muted"
              />
            </div>

            {appointment?.reminder_sent_at && (
              <p className="text-muted-foreground text-xs">
                {appointment.reminder_error
                  ? t('reminderFailed', { error: appointment.reminder_error })
                  : t('reminderSent')}
              </p>
            )}
          </fieldset>

          {canEdit && (
            <div className="border-border/50 bg-popover/80 border-t p-4">
              <div className="flex gap-2">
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
                  {saving ? t('saving') : appointment ? t('save') : t('create')}
                </Button>
              </div>
              {appointment &&
                (confirmDelete ? (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                    <span className="text-red-300">{t('deletePrompt')}</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="text-muted-foreground hover:bg-muted rounded px-2 py-1"
                      >
                        {t('cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={handleDelete}
                        disabled={saving}
                        className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {t('confirmDelete')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="mt-3 flex w-full items-center justify-center gap-1 text-xs text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="size-3" />
                    {t('delete')}
                  </button>
                ))}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
