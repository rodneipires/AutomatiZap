'use client';

import { useEffect, useMemo, useState } from 'react';
import { Archive, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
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
import type { Task, TaskStage } from '@/types';

export interface TaskFormValues {
  title: string;
  description: string | null;
  stage_id: string;
  due_date: string | null;
  contact_id: string | null;
  deal_id: string | null;
}

interface ContactOption {
  id: string;
  name: string | null;
  phone: string;
}

interface DealOption {
  id: string;
  title: string;
  contact_id: string | null;
}

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';

export function TaskForm({
  open,
  onOpenChange,
  task,
  stages,
  defaultStageId,
  onSave,
  onDelete,
  onArchive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = creating a new task. */
  task: Task | null;
  stages: TaskStage[];
  defaultStageId?: string;
  onSave: (values: TaskFormValues) => Promise<boolean>;
  onDelete: (task: Task) => Promise<boolean>;
  onArchive: (task: Task) => Promise<boolean>;
}) {
  const t = useTranslations('Tasks.form');
  const supabase = useMemo(() => createClient(), []);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stageId, setStageId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [contactId, setContactId] = useState('');
  const [dealId, setDealId] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [deals, setDeals] = useState<DealOption[]>([]);

  // Reset the fields every time the sheet opens. A prop-driven sync (same
  // pattern as deal-form); the rule is over-cautious here.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? '');
    setDescription(task?.description ?? '');
    setStageId(task?.stage_id ?? defaultStageId ?? stages[0]?.id ?? '');
    setDueDate(task?.due_date ?? '');
    setContactId(task?.contact_id ?? '');
    setDealId(task?.deal_id ?? '');
    setConfirmDelete(false);
  }, [open, task, defaultStageId, stages]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Contacts and deals of the account (RLS scopes them), for linking.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [c, d] = await Promise.all([
        supabase.from('contacts').select('id, name, phone').order('name'),
        supabase
          .from('deals')
          .select('id, title, contact_id')
          .order('created_at', { ascending: false }),
      ]);
      if (cancelled) return;
      setContacts((c.data ?? []) as ContactOption[]);
      setDeals((d.data ?? []) as DealOption[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  // With a contact chosen, only that contact's deals are offered.
  const dealOptions = useMemo(
    () =>
      contactId
        ? deals.filter((d) => d.contact_id === contactId || d.id === dealId)
        : deals,
    [deals, contactId, dealId]
  );

  function handleDealChange(id: string) {
    setDealId(id);
    // Picking a deal fills in its contact when none is chosen yet.
    const deal = deals.find((d) => d.id === id);
    if (deal?.contact_id && !contactId) setContactId(deal.contact_id);
  }

  function handleContactChange(id: string) {
    setContactId(id);
    // A deal of another contact no longer fits.
    const deal = deals.find((d) => d.id === dealId);
    if (id && deal && deal.contact_id && deal.contact_id !== id) setDealId('');
  }

  async function handleSave() {
    if (!title.trim() || !stageId || saving) return;
    setSaving(true);
    const ok = await onSave({
      title: title.trim(),
      description: description.trim() || null,
      stage_id: stageId,
      due_date: dueDate || null,
      contact_id: contactId || null,
      deal_id: dealId || null,
    });
    setSaving(false);
    if (ok) onOpenChange(false);
  }

  async function handleDelete() {
    if (!task) return;
    setDeleting(true);
    const ok = await onDelete(task);
    setDeleting(false);
    if (ok) onOpenChange(false);
  }

  async function handleArchive() {
    if (!task) return;
    setArchiving(true);
    const ok = await onArchive(task);
    setArchiving(false);
    if (ok) onOpenChange(false);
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
              {task ? t('editTask') : t('newTask')}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="grid gap-2">
              <Label htmlFor="task-title" className="text-muted-foreground">
                {t('title')}
              </Label>
              <Input
                id="task-title"
                value={title}
                maxLength={300}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('titlePlaceholder')}
                className="border-border bg-muted text-foreground"
              />
            </div>

            <div className="grid gap-2">
              <Label
                htmlFor="task-description"
                className="text-muted-foreground"
              >
                {t('description')}
              </Label>
              <Textarea
                id="task-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('descriptionPlaceholder')}
                rows={5}
                className="border-border bg-muted text-foreground"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="task-stage" className="text-muted-foreground">
                  {t('stage')}
                </Label>
                <select
                  id="task-stage"
                  value={stageId}
                  onChange={(e) => setStageId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="task-due" className="text-muted-foreground">
                  {t('dueDate')}
                </Label>
                <Input
                  id="task-due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="border-border bg-muted text-foreground"
                />
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="task-contact" className="text-muted-foreground">
                {t('contact')}
              </Label>
              <select
                id="task-contact"
                value={contactId}
                onChange={(e) => handleContactChange(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">{t('noContact')}</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.phone || t('unnamedContact')}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="task-deal" className="text-muted-foreground">
                {t('deal')}
              </Label>
              <select
                id="task-deal"
                value={dealId}
                onChange={(e) => handleDealChange(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">{t('noDeal')}</option>
                {dealOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
                disabled={saving || !title.trim() || !stageId}
                className="flex-1"
              >
                {saving
                  ? t('saving')
                  : task
                    ? t('saveChanges')
                    : t('createTask')}
              </Button>
            </div>

            {task &&
              (confirmDelete ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                  <span className="text-red-300">{t('deletePrompt')}</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="text-muted-foreground hover:bg-muted rounded px-2 py-1"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deleting ? t('deleting') : t('confirmDelete')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex items-center justify-center gap-6 text-xs">
                  <button
                    type="button"
                    onClick={handleArchive}
                    disabled={archiving}
                    className="text-muted-foreground hover:text-foreground flex items-center gap-1 disabled:opacity-50"
                  >
                    <Archive className="size-3" />
                    {archiving ? t('archiving') : t('archiveTask')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="flex items-center gap-1 text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="size-3" />
                    {t('deleteTask')}
                  </button>
                </div>
              ))}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
