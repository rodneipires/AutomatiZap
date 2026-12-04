'use client';

import { AlignLeft, CalendarDays, GitBranch, User } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { dueState, parseLocalDate } from '@/lib/tasks/due';
import type { Task } from '@/types';

const DUE_STYLE = {
  overdue: 'border-red-500/40 bg-red-500/10 text-red-400',
  today: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
  upcoming: 'border-border bg-muted text-muted-foreground',
} as const;

export function TaskCard({
  task,
  onOpen,
  isOverlay = false,
}: {
  task: Task;
  onOpen?: (task: Task) => void;
  isOverlay?: boolean;
}) {
  const t = useTranslations('Tasks.card');
  const locale = useLocale();
  const state = task.due_date ? dueState(task.due_date) : null;
  const dueLabel = task.due_date
    ? parseLocalDate(task.due_date).toLocaleDateString(locale, {
        day: '2-digit',
        month: 'short',
      })
    : null;

  return (
    <button
      type="button"
      onClick={() => onOpen?.(task)}
      className={cn(
        'group border-border bg-card w-full rounded-lg border p-3 text-left shadow-sm transition-colors',
        'hover:border-primary/40 focus-visible:ring-primary focus-visible:ring-2 focus-visible:outline-none',
        isOverlay && 'border-primary/50 cursor-grabbing shadow-lg'
      )}
    >
      <p className="text-foreground text-sm font-medium break-words">
        {task.title}
      </p>

      {(dueLabel || task.description || task.contact || task.deal) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {dueLabel && state && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
                DUE_STYLE[state]
              )}
              title={t(`due.${state}`)}
            >
              <CalendarDays className="size-3" />
              {state === 'today' ? t('due.today') : dueLabel}
            </span>
          )}
          {task.contact && (
            <span className="bg-muted text-muted-foreground inline-flex max-w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[11px]">
              <User className="size-3 shrink-0" />
              <span className="truncate">
                {task.contact.name || task.contact.phone}
              </span>
            </span>
          )}
          {task.deal && (
            <span className="bg-muted text-muted-foreground inline-flex max-w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[11px]">
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate">{task.deal.title}</span>
            </span>
          )}
          {task.description && (
            <AlignLeft
              className="text-muted-foreground size-3.5"
              aria-label={t('hasDescription')}
            />
          )}
        </div>
      )}
    </button>
  );
}
