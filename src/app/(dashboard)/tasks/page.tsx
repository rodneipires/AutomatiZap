'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ListTodo, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { TaskBoard, type ColumnInfo } from '@/components/tasks/task-board';
import { TaskForm, type TaskFormValues } from '@/components/tasks/task-form';
import {
  DeleteStageDialog,
  StageDialog,
} from '@/components/tasks/stage-dialogs';
import { ArchivedTasksSheet } from '@/components/tasks/archived-tasks-sheet';
import { positionForDrop, positionForTop } from '@/lib/tasks/ordering';
import type { Task, TaskStage } from '@/types';

const TASK_SELECT =
  '*, contact:contacts(id, name, phone), deal:deals(id, title)';
/** Tasks loaded per stage at a time. */
const PAGE_SIZE = 50;

// First-visit board. Names resolve against Tasks.page.defaultStages.
const DEFAULT_STAGES = [
  { key: 'todo', color: '#64748b' },
  { key: 'doing', color: '#3b82f6' },
  { key: 'done', color: '#22c55e' },
] as const;

/** Paging state per stage, beyond what the board shows. */
interface ColumnState {
  total: number;
  /** Position of the first not-loaded task (null = column fully loaded). */
  nextHidden: number | null;
  loadingMore: boolean;
}

export default function TasksPage() {
  const t = useTranslations('Tasks.page');
  const supabase = useMemo(() => createClient(), []);
  const { user, accountId } = useAuth();
  const userId = user?.id ?? null;

  const [stages, setStages] = useState<TaskStage[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [columns, setColumns] = useState<Record<string, ColumnState>>({});
  const [loading, setLoading] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [formStageId, setFormStageId] = useState<string | undefined>();
  const [stageDialogOpen, setStageDialogOpen] = useState(false);
  const [editingStage, setEditingStage] = useState<TaskStage | null>(null);
  const [deletingStage, setDeletingStage] = useState<TaskStage | null>(null);
  const [deletingStageCount, setDeletingStageCount] = useState(0);
  const [archiveOpen, setArchiveOpen] = useState(false);

  // React StrictMode runs effects twice in dev: never seed twice.
  const seedAttempted = useRef(false);

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );

  /** Loaded tasks of a stage, in order (optionally without one task). */
  const tasksIn = useCallback(
    (stageId: string, exceptId?: string) =>
      tasks
        .filter((x) => x.stage_id === stageId && x.id !== exceptId)
        .sort((a, b) => a.position - b.position),
    [tasks]
  );

  /**
   * One page of a stage's active tasks, starting after `afterPosition`.
   * Fetches one extra row to learn where the hidden tail starts.
   */
  const fetchStagePage = useCallback(
    async (
      stageId: string,
      afterPosition: number | null,
      limit = PAGE_SIZE
    ) => {
      if (!userId) return null;
      let q = supabase
        .from('tasks')
        .select(TASK_SELECT, {
          count: afterPosition === null ? 'exact' : undefined,
        })
        .eq('user_id', userId)
        .eq('stage_id', stageId)
        .is('archived_at', null)
        .order('position')
        .limit(limit + 1);
      if (afterPosition !== null) q = q.gt('position', afterPosition);
      const { data, count, error } = await q;
      if (error) return null;
      const rows = (data ?? []) as Task[];
      return {
        rows: rows.slice(0, limit),
        nextHidden: rows.length > limit ? rows[limit].position : null,
        count,
      };
    },
    [supabase, userId]
  );

  /** (Re)load the first `limit` tasks of a stage, replacing what is on screen. */
  const reloadStage = useCallback(
    async (stageId: string, limit = PAGE_SIZE) => {
      const page = await fetchStagePage(stageId, null, limit);
      if (!page) return false;
      setTasks((prev) => [
        ...prev.filter((x) => x.stage_id !== stageId),
        ...page.rows,
      ]);
      setColumns((prev) => ({
        ...prev,
        [stageId]: {
          total: page.count ?? page.rows.length,
          nextHidden: page.nextHidden,
          loadingMore: false,
        },
      }));
      return true;
    },
    [fetchStagePage]
  );

  const load = useCallback(async () => {
    if (!userId || !accountId) return;
    const s = await supabase
      .from('task_stages')
      .select('*')
      .eq('user_id', userId)
      .order('position');
    if (s.error) {
      toast.error(t('loadError'));
      setLoading(false);
      return;
    }
    let loadedStages = (s.data ?? []) as TaskStage[];

    if (loadedStages.length === 0 && !seedAttempted.current) {
      seedAttempted.current = true;
      const { data: seeded, error } = await supabase
        .from('task_stages')
        .insert(
          DEFAULT_STAGES.map((d, i) => ({
            account_id: accountId,
            user_id: userId,
            name: t(`defaultStages.${d.key}`),
            color: d.color,
            position: i,
          }))
        )
        .select();
      if (!error && seeded) loadedStages = seeded as TaskStage[];
    }

    const pages = await Promise.all(
      loadedStages.map((st) => fetchStagePage(st.id, null))
    );
    if (pages.some((p) => p === null)) toast.error(t('loadError'));

    const nextColumns: Record<string, ColumnState> = {};
    const nextTasks: Task[] = [];
    loadedStages.forEach((st, i) => {
      const page = pages[i];
      nextTasks.push(...(page?.rows ?? []));
      nextColumns[st.id] = {
        total: page?.count ?? page?.rows.length ?? 0,
        nextHidden: page?.nextHidden ?? null,
        loadingMore: false,
      };
    });

    setStages(loadedStages);
    setTasks(nextTasks);
    setColumns(nextColumns);
    setLoading(false);
  }, [supabase, userId, accountId, t, fetchStagePage]);

  // load() only sets state after awaiting Supabase, not synchronously.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  /** Adjust a stage's active-task total (move, create, archive, delete...). */
  function bumpTotal(stageId: string, delta: number) {
    setColumns((prev) =>
      prev[stageId]
        ? {
            ...prev,
            [stageId]: {
              ...prev[stageId],
              total: Math.max(0, prev[stageId].total + delta),
            },
          }
        : prev
    );
  }

  async function handleLoadMore(stageId: string) {
    const loaded = tasksIn(stageId);
    const last = loaded[loaded.length - 1];
    if (!last) return;
    setColumns((prev) => ({
      ...prev,
      [stageId]: { ...prev[stageId], loadingMore: true },
    }));
    const page = await fetchStagePage(stageId, last.position);
    if (!page) {
      toast.error(t('loadError'));
      setColumns((prev) => ({
        ...prev,
        [stageId]: { ...prev[stageId], loadingMore: false },
      }));
      return;
    }
    setTasks((prev) => [...prev, ...page.rows]);
    setColumns((prev) => ({
      ...prev,
      [stageId]: {
        ...prev[stageId],
        nextHidden: page.nextHidden,
        loadingMore: false,
      },
    }));
  }

  // ---------- tasks ----------

  async function handleMoveTask(
    taskId: string,
    stageId: string,
    index: number
  ) {
    const task = tasks.find((x) => x.id === taskId);
    if (!task) return;
    const fromStage = task.stage_id;
    const drop = positionForDrop(
      tasksIn(stageId, taskId),
      index,
      columns[stageId]?.nextHidden ?? null
    );

    // Optimistic: the card stays where it was dropped.
    setTasks((prev) =>
      prev.map((x) =>
        x.id === taskId
          ? { ...x, stage_id: stageId, position: drop.position }
          : x
      )
    );
    if (fromStage !== stageId) {
      bumpTotal(fromStage, -1);
      bumpTotal(stageId, 1);
    }

    const { error } = await supabase
      .from('tasks')
      .update({ stage_id: stageId, position: drop.position })
      .eq('id', taskId);
    if (error) {
      toast.error(t('moveError'));
      load();
      return;
    }

    if (drop.needsRenumber) {
      // Gap too small: renumber the whole stage on the server (loaded or
      // not), then reload what is on screen with the fresh positions.
      const { error: rpcError } = await supabase.rpc('renumber_task_stage', {
        p_stage_id: stageId,
      });
      if (rpcError) {
        console.error('renumber_task_stage failed:', rpcError.message);
      }
      await reloadStage(
        stageId,
        Math.max(PAGE_SIZE, tasksIn(stageId).length + 1)
      );
    }
  }

  async function insertTask(
    values: Partial<TaskFormValues> & { stage_id: string; title: string }
  ): Promise<Task | null> {
    if (!userId || !accountId) return null;
    const { data, error } = await supabase
      .from('tasks')
      .insert({
        ...values,
        account_id: accountId,
        user_id: userId,
        // New tasks go on top of the stage (see ordering.ts).
        position: positionForTop(tasksIn(values.stage_id)),
      })
      .select(TASK_SELECT)
      .single();
    if (error || !data) {
      toast.error(t('saveError'));
      return null;
    }
    setTasks((prev) => [...prev, data as Task]);
    bumpTotal(values.stage_id, 1);
    return data as Task;
  }

  async function handleQuickAdd(stageId: string, title: string) {
    return !!(await insertTask({ stage_id: stageId, title }));
  }

  async function handleSaveTask(values: TaskFormValues): Promise<boolean> {
    if (!editingTask) {
      const created = await insertTask(values);
      if (created) toast.success(t('taskCreated'));
      return !!created;
    }

    // Changing the stage in the form sends the task to the top of the new one.
    const movedStage = values.stage_id !== editingTask.stage_id;
    const patch = movedStage
      ? { ...values, position: positionForTop(tasksIn(values.stage_id)) }
      : values;
    const { data, error } = await supabase
      .from('tasks')
      .update(patch)
      .eq('id', editingTask.id)
      .select(TASK_SELECT)
      .single();
    if (error || !data) {
      toast.error(t('saveError'));
      return false;
    }
    setTasks((prev) =>
      prev.map((x) => (x.id === editingTask.id ? (data as Task) : x))
    );
    if (movedStage) {
      bumpTotal(editingTask.stage_id, -1);
      bumpTotal(values.stage_id, 1);
    }
    toast.success(t('taskSaved'));
    return true;
  }

  async function handleDeleteTask(task: Task): Promise<boolean> {
    const { error } = await supabase.from('tasks').delete().eq('id', task.id);
    if (error) {
      toast.error(t('deleteError'));
      return false;
    }
    setTasks((prev) => prev.filter((x) => x.id !== task.id));
    if (!task.archived_at) bumpTotal(task.stage_id, -1);
    toast.success(t('taskDeleted'));
    return true;
  }

  async function handleArchiveTask(task: Task): Promise<boolean> {
    const { error } = await supabase
      .from('tasks')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', task.id);
    if (error) {
      toast.error(t('saveError'));
      return false;
    }
    setTasks((prev) => prev.filter((x) => x.id !== task.id));
    bumpTotal(task.stage_id, -1);
    toast.success(t('taskArchived'));
    return true;
  }

  async function handleArchiveStage(stage: TaskStage) {
    if (!userId) return;
    // Server-side: archives every active task of the stage, loaded or not.
    const { data, error } = await supabase
      .from('tasks')
      .update({ archived_at: new Date().toISOString() })
      .eq('stage_id', stage.id)
      .eq('user_id', userId)
      .is('archived_at', null)
      .select('id');
    if (error) {
      toast.error(t('saveError'));
      return;
    }
    setTasks((prev) => prev.filter((x) => x.stage_id !== stage.id));
    setColumns((prev) => ({
      ...prev,
      [stage.id]: { total: 0, nextHidden: null, loadingMore: false },
    }));
    toast.success(t('stageArchived', { count: data?.length ?? 0 }));
  }

  async function handleRestoreTask(task: Task): Promise<boolean> {
    const { data, error } = await supabase
      .from('tasks')
      .update({
        archived_at: null,
        position: positionForTop(tasksIn(task.stage_id)),
      })
      .eq('id', task.id)
      .select(TASK_SELECT)
      .single();
    if (error || !data) {
      toast.error(t('saveError'));
      return false;
    }
    setTasks((prev) => [...prev, data as Task]);
    bumpTotal(task.stage_id, 1);
    toast.success(t('taskRestored'));
    return true;
  }

  function openNewTask(stageId?: string) {
    setEditingTask(null);
    setFormStageId(stageId ?? sortedStages[0]?.id);
    setFormOpen(true);
  }

  function openTask(task: Task) {
    setEditingTask(task);
    setFormStageId(undefined);
    setFormOpen(true);
  }

  // ---------- stages ----------

  async function handleSaveStage({
    name,
    color,
  }: {
    name: string;
    color: string;
  }): Promise<boolean> {
    if (!userId || !accountId) return false;
    if (editingStage) {
      const { data, error } = await supabase
        .from('task_stages')
        .update({ name, color })
        .eq('id', editingStage.id)
        .select()
        .single();
      if (error || !data) {
        toast.error(t('saveError'));
        return false;
      }
      setStages((prev) =>
        prev.map((s) => (s.id === editingStage.id ? (data as TaskStage) : s))
      );
      return true;
    }
    const position = sortedStages.length
      ? sortedStages[sortedStages.length - 1].position + 1
      : 0;
    const { data, error } = await supabase
      .from('task_stages')
      .insert({ account_id: accountId, user_id: userId, name, color, position })
      .select()
      .single();
    if (error || !data) {
      toast.error(t('saveError'));
      return false;
    }
    const created = data as TaskStage;
    setStages((prev) => [...prev, created]);
    setColumns((prev) => ({
      ...prev,
      [created.id]: { total: 0, nextHidden: null, loadingMore: false },
    }));
    return true;
  }

  async function handleMoveStage(stage: TaskStage, direction: -1 | 1) {
    const i = sortedStages.findIndex((s) => s.id === stage.id);
    const other = sortedStages[i + direction];
    if (!other) return;
    // Swap positions with the neighbour.
    setStages((prev) =>
      prev.map((s) =>
        s.id === stage.id
          ? { ...s, position: other.position }
          : s.id === other.id
            ? { ...s, position: stage.position }
            : s
      )
    );
    const results = await Promise.all([
      supabase
        .from('task_stages')
        .update({ position: other.position })
        .eq('id', stage.id),
      supabase
        .from('task_stages')
        .update({ position: stage.position })
        .eq('id', other.id),
    ]);
    if (results.some((r) => r.error)) {
      toast.error(t('moveError'));
      load();
    }
  }

  async function openDeleteStage(stage: TaskStage) {
    // Count everything that goes with it: active (loaded or not) and archived.
    const { count } = await supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('stage_id', stage.id);
    setDeletingStageCount(count ?? columns[stage.id]?.total ?? 0);
    setDeletingStage(stage);
  }

  async function handleDeleteStage(stage: TaskStage): Promise<boolean> {
    // The database deletes the stage's tasks (archived included) with it.
    const { error } = await supabase
      .from('task_stages')
      .delete()
      .eq('id', stage.id);
    if (error) {
      toast.error(t('deleteError'));
      return false;
    }
    setStages((prev) => prev.filter((s) => s.id !== stage.id));
    setTasks((prev) => prev.filter((x) => x.stage_id !== stage.id));
    setColumns((prev) => {
      const next = { ...prev };
      delete next[stage.id];
      return next;
    });
    toast.success(t('stageDeleted'));
    return true;
  }

  const columnInfo = useMemo<Record<string, ColumnInfo>>(() => {
    const info: Record<string, ColumnInfo> = {};
    for (const [stageId, c] of Object.entries(columns)) {
      info[stageId] = {
        total: c.total,
        hasMore: c.nextHidden !== null,
        loadingMore: c.loadingMore,
      };
    }
    return info;
  }, [columns]);

  // ---------- render ----------

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="bg-muted h-8 w-48 animate-pulse rounded" />
        <div className="flex gap-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-muted/50 h-80 w-72 animate-pulse rounded-xl"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="bg-primary/10 flex size-9 items-center justify-center rounded-lg">
            <ListTodo className="text-primary size-5" />
          </div>
          <div>
            <h1 className="text-foreground text-lg font-semibold">
              {t('title')}
            </h1>
            <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setArchiveOpen(true)}>
            <Archive className="size-4" />
            {t('archived')}
          </Button>
          <Button
            onClick={() => openNewTask()}
            disabled={sortedStages.length === 0}
          >
            <Plus className="size-4" />
            {t('newTask')}
          </Button>
        </div>
      </div>

      <TaskBoard
        stages={sortedStages}
        tasks={tasks}
        columnInfo={columnInfo}
        onMoveTask={handleMoveTask}
        onOpenTask={openTask}
        onQuickAdd={handleQuickAdd}
        onAddStage={() => {
          setEditingStage(null);
          setStageDialogOpen(true);
        }}
        onEditStage={(stage) => {
          setEditingStage(stage);
          setStageDialogOpen(true);
        }}
        onDeleteStage={openDeleteStage}
        onMoveStage={handleMoveStage}
        onArchiveStage={handleArchiveStage}
        onLoadMore={handleLoadMore}
      />

      <TaskForm
        open={formOpen}
        onOpenChange={setFormOpen}
        task={editingTask}
        stages={sortedStages}
        defaultStageId={formStageId}
        onSave={handleSaveTask}
        onDelete={handleDeleteTask}
        onArchive={handleArchiveTask}
      />

      <StageDialog
        open={stageDialogOpen}
        onOpenChange={setStageDialogOpen}
        stage={editingStage}
        onSave={handleSaveStage}
      />

      <DeleteStageDialog
        stage={deletingStage}
        taskCount={deletingStageCount}
        onOpenChange={(open) => {
          if (!open) setDeletingStage(null);
        }}
        onConfirm={handleDeleteStage}
      />

      <ArchivedTasksSheet
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        userId={userId}
        stages={sortedStages}
        onRestore={handleRestoreTask}
        onDelete={handleDeleteTask}
      />
    </div>
  );
}
