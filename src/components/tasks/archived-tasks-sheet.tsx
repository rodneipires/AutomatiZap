'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArchiveRestore, Loader2, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Task, TaskStage } from '@/types';

export const ARCHIVE_PAGE_SIZE = 50;
const SELECT = '*, contact:contacts(id, name, phone), deal:deals(id, title)';

/**
 * Archived tasks, newest first, 50 at a time (keyset on archived_at, id so
 * pages stay stable while the user restores or deletes items).
 */
export function ArchivedTasksSheet({
  open,
  onOpenChange,
  userId,
  stages,
  onRestore,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string | null;
  stages: TaskStage[];
  onRestore: (task: Task) => Promise<boolean>;
  onDelete: (task: Task) => Promise<boolean>;
}) {
  const t = useTranslations('Tasks.archive');
  const locale = useLocale();
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<Task[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const stageName = useMemo(
    () => new Map(stages.map((s) => [s.id, s.name])),
    [stages]
  );

  const fetchPage = useCallback(
    async (after: Task | null) => {
      if (!userId) return;
      setLoading(true);
      let q = supabase
        .from('tasks')
        .select(SELECT)
        .eq('user_id', userId)
        .not('archived_at', 'is', null)
        .order('archived_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(ARCHIVE_PAGE_SIZE + 1);
      if (after?.archived_at) {
        // Rows strictly after the last one in (archived_at desc, id desc).
        // Quoted: the timestamp carries ':' and '+' (timezone).
        const ts = `"${after.archived_at}"`;
        q = q.or(
          `archived_at.lt.${ts},and(archived_at.eq.${ts},id.lt.${after.id})`
        );
      }
      const { data } = await q;
      const rows = (data ?? []) as Task[];
      setHasMore(rows.length > ARCHIVE_PAGE_SIZE);
      const page = rows.slice(0, ARCHIVE_PAGE_SIZE);
      setItems((prev) => (after ? [...prev, ...page] : page));
      setLoading(false);
    },
    [supabase, userId]
  );

  // Fresh first page (and no pending delete prompt) every time the sheet
  // opens: a prop-driven reset, same pattern as the task form.
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConfirmId(null);
    fetchPage(null);
  }, [open, fetchPage]);

  async function restore(task: Task) {
    setBusyId(task.id);
    const ok = await onRestore(task);
    setBusyId(null);
    if (ok) setItems((prev) => prev.filter((x) => x.id !== task.id));
  }

  async function remove(task: Task) {
    setBusyId(task.id);
    const ok = await onDelete(task);
    setBusyId(null);
    setConfirmId(null);
    if (ok) setItems((prev) => prev.filter((x) => x.id !== task.id));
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
              {t('title')}
            </SheetTitle>
            <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
          </SheetHeader>

          <div className="flex-1 space-y-2 overflow-y-auto p-4">
            {!loading && items.length === 0 && (
              <p className="text-muted-foreground py-10 text-center text-sm">
                {t('empty')}
              </p>
            )}

            {items.map((task) => (
              <div
                key={task.id}
                className="border-border bg-card rounded-lg border p-3"
              >
                <p className="text-foreground text-sm font-medium break-words">
                  {task.title}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t('meta', {
                    stage: stageName.get(task.stage_id) ?? '',
                    date: task.archived_at
                      ? new Date(task.archived_at).toLocaleDateString(locale, {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })
                      : '',
                  })}
                </p>

                {confirmId === task.id ? (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                    <span className="text-red-300">{t('deletePrompt')}</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        disabled={busyId === task.id}
                        className="text-muted-foreground hover:bg-muted rounded px-2 py-1"
                      >
                        {t('cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(task)}
                        disabled={busyId === task.id}
                        className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {t('confirmDelete')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => restore(task)}
                      disabled={busyId === task.id}
                    >
                      <ArchiveRestore className="size-3.5" />
                      {t('restore')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmId(task.id)}
                      disabled={busyId === task.id}
                      className="text-red-400 hover:text-red-300"
                    >
                      <Trash2 className="size-3.5" />
                      {t('delete')}
                    </Button>
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex justify-center py-4">
                <Loader2 className="text-muted-foreground size-5 animate-spin" />
              </div>
            )}

            {hasMore && !loading && (
              <Button
                variant="ghost"
                className="text-muted-foreground w-full"
                onClick={() => fetchPage(items[items.length - 1] ?? null)}
              >
                {t('loadMore')}
              </Button>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
