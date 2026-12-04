'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { TaskStage } from '@/types';

export const STAGE_COLORS = [
  '#64748b',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
] as const;

/** Create (stage = null) or edit a stage's name and color. */
export function StageDialog({
  open,
  onOpenChange,
  stage,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stage: TaskStage | null;
  onSave: (values: { name: string; color: string }) => Promise<boolean>;
}) {
  const t = useTranslations('Tasks.stageDialog');
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(STAGE_COLORS[0]);
  const [saving, setSaving] = useState(false);

  // Reset the fields every time the dialog opens (prop-driven sync).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setName(stage?.name ?? '');
    setColor(stage?.color ?? STAGE_COLORS[1]);
  }, [open, stage]);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function handleSave() {
    if (!name.trim() || saving) return;
    setSaving(true);
    const ok = await onSave({ name: name.trim(), color });
    setSaving(false);
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{stage ? t('editTitle') : t('newTitle')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="stage-name">{t('name')}</Label>
            <Input
              id="stage-name"
              autoFocus
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
              }}
              placeholder={t('namePlaceholder')}
              className="border-border bg-muted"
            />
          </div>
          <div className="grid gap-2">
            <Label>{t('color')}</Label>
            <div className="flex flex-wrap gap-2">
              {STAGE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={t('pickColor', { color: c })}
                  aria-pressed={color === c}
                  className={cn(
                    'ring-offset-background flex size-7 items-center justify-center rounded-full ring-offset-2 transition',
                    color === c && 'ring-foreground ring-2'
                  )}
                  style={{ backgroundColor: c }}
                >
                  {color === c && <Check className="size-3.5 text-white" />}
                </button>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button onClick={handleSave} disabled={!name.trim() || saving}>
            {saving ? t('saving') : stage ? t('save') : t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Confirm deleting a stage; its tasks are deleted with it. */
export function DeleteStageDialog({
  stage,
  taskCount,
  onOpenChange,
  onConfirm,
}: {
  stage: TaskStage | null;
  taskCount: number;
  onOpenChange: (open: boolean) => void;
  onConfirm: (stage: TaskStage) => Promise<boolean>;
}) {
  const t = useTranslations('Tasks.deleteStage');
  const [deleting, setDeleting] = useState(false);

  async function handleConfirm() {
    if (!stage) return;
    setDeleting(true);
    const ok = await onConfirm(stage);
    setDeleting(false);
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={!!stage} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('title', { name: stage?.name ?? '' })}</DialogTitle>
          <DialogDescription>
            {taskCount > 0
              ? t('descriptionWithTasks', { count: taskCount })
              : t('descriptionEmpty')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={deleting}
          >
            {t('cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={deleting}
            className="bg-red-600 text-white hover:bg-red-700"
          >
            {deleting ? t('deleting') : t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
