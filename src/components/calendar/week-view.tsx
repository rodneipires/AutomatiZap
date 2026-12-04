'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bot } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { WeeklyHours } from '@/lib/calendar/availability';
import {
  fromMinutes,
  toMinutes,
  utcToZoned,
  weekdayOf,
} from '@/lib/calendar/time';
import {
  minutesOfDay,
  todayIn,
  visibleHours,
  weekDays,
} from '@/lib/calendar/week';
import type { Appointment } from '@/types';

/** Height of one hour in the grid, in px. */
const HOUR_PX = 56;

const STATUS_STYLE: Record<Appointment['status'], string> = {
  scheduled: 'border-primary/50 bg-primary/15 text-foreground',
  completed: 'border-emerald-500/40 bg-emerald-500/10 text-foreground',
  no_show: 'border-amber-500/40 bg-amber-500/10 text-foreground',
  cancelled: 'border-border bg-muted/60 text-muted-foreground line-through',
};

export function WeekView({
  weekStart,
  timezone,
  weeklyHours,
  slotMinutes,
  appointments,
  canCreate,
  onSelectSlot,
  onOpenAppointment,
}: {
  /** Monday, YYYY-MM-DD in the account time zone. */
  weekStart: string;
  timezone: string;
  weeklyHours: WeeklyHours;
  slotMinutes: number;
  appointments: Appointment[];
  canCreate: boolean;
  onSelectSlot: (date: string, time: string) => void;
  onOpenAppointment: (a: Appointment) => void;
}) {
  const t = useTranslations('Calendar.week');
  const locale = useLocale();
  const days = useMemo(() => weekDays(weekStart), [weekStart]);

  // Re-render every minute so the "now" line moves.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  const today = todayIn(timezone, now);

  // Each appointment placed on its local day, in local minutes.
  const placed = useMemo(
    () =>
      appointments.map((a) => {
        const start = new Date(a.starts_at);
        const end = new Date(a.ends_at);
        const startLocal = utcToZoned(start, timezone);
        const startMin = toMinutes(startLocal.time);
        const durationMin = Math.max(
          5,
          Math.round((end.getTime() - start.getTime()) / 60000)
        );
        return {
          a,
          date: startLocal.date,
          startMin,
          endMin: startMin + durationMin,
        };
      }),
    [appointments, timezone]
  );

  const { startHour, endHour } = useMemo(
    () =>
      visibleHours(
        weeklyHours,
        placed.map((p) => ({
          start: p.startMin,
          end: Math.min(p.endMin, 24 * 60),
        }))
      ),
    [weeklyHours, placed]
  );
  const gridMinutes = (endHour - startHour) * 60;
  const pxPerMin = HOUR_PX / 60;
  const hours = Array.from(
    { length: endHour - startHour },
    (_, i) => startHour + i
  );

  function handleColumnClick(
    e: React.MouseEvent<HTMLDivElement>,
    date: string
  ) {
    if (!canCreate) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const minute = startHour * 60 + (e.clientY - rect.top) / pxPerMin;
    const snapped = Math.floor(minute / slotMinutes) * slotMinutes;
    const clamped = Math.max(
      startHour * 60,
      Math.min(snapped, endHour * 60 - slotMinutes)
    );
    onSelectSlot(date, fromMinutes(clamped));
  }

  return (
    <div className="border-border bg-card overflow-x-auto rounded-xl border">
      <div className="min-w-[760px]">
        {/* Day headers */}
        <div className="border-border grid grid-cols-[56px_repeat(7,1fr)] border-b">
          <div />
          {days.map((d) => {
            const isToday = d === today;
            const label = new Date(`${d}T12:00:00Z`);
            return (
              <div
                key={d}
                className="border-border border-l px-2 py-2 text-center"
              >
                <div className="text-muted-foreground text-[11px] font-medium uppercase">
                  {label.toLocaleDateString(locale, {
                    weekday: 'short',
                    timeZone: 'UTC',
                  })}
                </div>
                <div
                  className={cn(
                    'mx-auto mt-0.5 flex size-7 items-center justify-center rounded-full text-sm font-semibold',
                    isToday
                      ? 'bg-primary text-primary-foreground'
                      : 'text-foreground'
                  )}
                >
                  {label.toLocaleDateString(locale, {
                    day: 'numeric',
                    timeZone: 'UTC',
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Grid */}
        <div className="grid grid-cols-[56px_repeat(7,1fr)]">
          {/* Hour gutter */}
          <div className="relative" style={{ height: gridMinutes * pxPerMin }}>
            {hours.map((h) => (
              <div
                key={h}
                className="text-muted-foreground absolute right-2 -translate-y-1/2 text-[11px]"
                style={{ top: (h - startHour) * HOUR_PX }}
              >
                {h > startHour ? `${String(h).padStart(2, '0')}:00` : ''}
              </div>
            ))}
          </div>

          {days.map((d) => {
            const open = weeklyHours[String(weekdayOf(d))] ?? [];
            const dayItems = placed.filter((p) => p.date === d);
            const nowMin = d === today ? minutesOfDay(now, timezone) : null;
            return (
              <div
                key={d}
                role={canCreate ? 'button' : undefined}
                aria-label={canCreate ? t('newOnDay', { date: d }) : undefined}
                onClick={(e) => handleColumnClick(e, d)}
                className={cn(
                  'border-border bg-muted/40 relative border-l',
                  canCreate && 'cursor-pointer'
                )}
                style={{ height: gridMinutes * pxPerMin }}
              >
                {/* Opening hours (white) over a muted "closed" background */}
                {open.map((r) => (
                  <div
                    key={r.start}
                    className="bg-card absolute inset-x-0"
                    style={{
                      top: (toMinutes(r.start) - startHour * 60) * pxPerMin,
                      height:
                        (toMinutes(r.end) - toMinutes(r.start)) * pxPerMin,
                    }}
                  />
                ))}
                {/* Hour lines */}
                {hours.map((h) => (
                  <div
                    key={h}
                    className="border-border/60 pointer-events-none absolute inset-x-0 border-t"
                    style={{ top: (h - startHour) * HOUR_PX }}
                  />
                ))}
                {/* Now line */}
                {nowMin !== null &&
                  nowMin >= startHour * 60 &&
                  nowMin <= endHour * 60 && (
                    <div
                      className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500"
                      style={{ top: (nowMin - startHour * 60) * pxPerMin }}
                    />
                  )}
                {/* Appointments */}
                {dayItems.map(({ a, startMin, endMin }) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAppointment(a);
                    }}
                    className={cn(
                      'absolute inset-x-1 z-10 overflow-hidden rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition-colors hover:brightness-110',
                      STATUS_STYLE[a.status]
                    )}
                    style={{
                      top: (startMin - startHour * 60) * pxPerMin + 1,
                      height: Math.max(18, (endMin - startMin) * pxPerMin - 2),
                    }}
                    title={`${fromMinutes(startMin)} ${a.title}`}
                  >
                    <div className="flex items-center gap-1 font-semibold">
                      <span>{fromMinutes(startMin)}</span>
                      {a.source === 'ai' && (
                        <Bot
                          className="size-3 shrink-0"
                          aria-label={t('bookedByAi')}
                        />
                      )}
                    </div>
                    <div className="truncate">{a.title}</div>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
