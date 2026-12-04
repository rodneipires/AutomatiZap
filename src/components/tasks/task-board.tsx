'use client';

import { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { Task, TaskStage } from '@/types';
import { TaskCard } from './task-card';

/** Task ids per stage id, in display order. */
type Columns = Record<string, string[]>;

const COLUMN_PREFIX = 'column:';

/** Per-stage paging info (stages load their tasks 50 at a time). */
export interface ColumnInfo {
  /** Active (not archived) tasks in the stage, loaded or not. */
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
}

interface TaskBoardProps {
  stages: TaskStage[];
  tasks: Task[];
  columnInfo: Record<string, ColumnInfo>;
  /** `index` is the task's index in the target stage, counted without it. */
  onMoveTask: (taskId: string, stageId: string, index: number) => void;
  onOpenTask: (task: Task) => void;
  onQuickAdd: (stageId: string, title: string) => Promise<boolean>;
  onAddStage: () => void;
  onEditStage: (stage: TaskStage) => void;
  onDeleteStage: (stage: TaskStage) => void;
  onMoveStage: (stage: TaskStage, direction: -1 | 1) => void;
  onArchiveStage: (stage: TaskStage) => void;
  onLoadMore: (stageId: string) => void;
}

export function TaskBoard({
  stages,
  tasks,
  columnInfo,
  onMoveTask,
  onOpenTask,
  onQuickAdd,
  onAddStage,
  onEditStage,
  onDeleteStage,
  onMoveStage,
  onArchiveStage,
  onLoadMore,
}: TaskBoardProps) {
  const t = useTranslations('Tasks.board');

  const tasksById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks]
  );

  const columnsFromProps = useMemo<Columns>(() => {
    const cols: Columns = {};
    for (const stage of stages) cols[stage.id] = [];
    for (const task of [...tasks].sort((a, b) => a.position - b.position)) {
      cols[task.stage_id]?.push(task.id);
    }
    return cols;
  }, [stages, tasks]);

  // While dragging, the board shows a local copy that follows the pointer.
  const [dragColumns, setDragColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const columns = dragColumns ?? columnsFromProps;

  const sensors = useSensors(
    // A small distance keeps a click on the card opening it instead of dragging.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function containerOf(id: string, cols: Columns): string | null {
    if (id.startsWith(COLUMN_PREFIX)) return id.slice(COLUMN_PREFIX.length);
    for (const [stageId, ids] of Object.entries(cols))
      if (ids.includes(id)) return stageId;
    return null;
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
    setDragColumns(structuredClone(columnsFromProps));
  }

  // Moving across columns happens live, so the card shows where it will land.
  function handleDragOver({ active, over }: DragOverEvent) {
    if (!over || !dragColumns) return;
    const activeKey = String(active.id);
    const overKey = String(over.id);
    const from = containerOf(activeKey, dragColumns);
    const to = containerOf(overKey, dragColumns);
    if (!from || !to || from === to) return;

    setDragColumns((prev) => {
      if (!prev) return prev;
      const source = prev[from].filter((id) => id !== activeKey);
      const target = [...prev[to]];
      const overIndex = target.indexOf(overKey);
      // Over a card: land before it, or after it when dragging past its middle.
      let insertAt = target.length;
      if (overIndex >= 0) {
        const activeRect = active.rect.current.translated;
        const below =
          activeRect && activeRect.top > over.rect.top + over.rect.height / 2;
        insertAt = overIndex + (below ? 1 : 0);
      }
      target.splice(insertAt, 0, activeKey);
      return { ...prev, [from]: source, [to]: target };
    });
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    const activeKey = String(active.id);
    const cols = dragColumns;
    setActiveId(null);
    setDragColumns(null);
    if (!cols || !over) return;

    const stageId = containerOf(activeKey, cols);
    if (!stageId) return;
    let ordered = cols[stageId];

    // Reorder inside the same column.
    const overKey = String(over.id);
    if (
      containerOf(overKey, cols) === stageId &&
      overKey !== activeKey &&
      !overKey.startsWith(COLUMN_PREFIX)
    ) {
      ordered = arrayMove(
        ordered,
        ordered.indexOf(activeKey),
        ordered.indexOf(overKey)
      );
    }

    const index = ordered.indexOf(activeKey);
    const original = tasksById.get(activeKey);
    const originalIndex =
      columnsFromProps[original?.stage_id ?? '']?.indexOf(activeKey) ?? -1;
    if (original && original.stage_id === stageId && originalIndex === index)
      return;

    onMoveTask(activeKey, stageId, index);
  }

  function handleDragCancel() {
    setActiveId(null);
    setDragColumns(null);
  }

  const activeTask = activeId ? (tasksById.get(activeId) ?? null) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className="flex snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-4 lg:snap-none">
        {stages.map((stage, i) => (
          <StageColumn
            key={stage.id}
            stage={stage}
            taskIds={columns[stage.id] ?? []}
            info={columnInfo[stage.id]}
            tasksById={tasksById}
            isFirst={i === 0}
            isLast={i === stages.length - 1}
            onOpenTask={onOpenTask}
            onQuickAdd={onQuickAdd}
            onEditStage={onEditStage}
            onDeleteStage={onDeleteStage}
            onMoveStage={onMoveStage}
            onArchiveStage={onArchiveStage}
            onLoadMore={onLoadMore}
          />
        ))}

        <button
          type="button"
          onClick={onAddStage}
          className="border-border text-muted-foreground hover:border-primary/40 hover:text-foreground flex w-[85vw] max-w-[300px] min-w-[260px] shrink-0 snap-start items-center justify-center gap-2 rounded-xl border-2 border-dashed py-6 text-sm transition-colors lg:w-72"
        >
          <Plus className="size-4" />
          {t('addStage')}
        </button>
      </div>

      <DragOverlay
        dropAnimation={{ duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}
      >
        {activeTask ? <TaskCard task={activeTask} isOverlay /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function StageColumn({
  stage,
  taskIds,
  info,
  tasksById,
  isFirst,
  isLast,
  onOpenTask,
  onQuickAdd,
  onEditStage,
  onDeleteStage,
  onMoveStage,
  onArchiveStage,
  onLoadMore,
}: {
  stage: TaskStage;
  taskIds: string[];
  info?: ColumnInfo;
  tasksById: Map<string, Task>;
  isFirst: boolean;
  isLast: boolean;
  onOpenTask: (task: Task) => void;
  onQuickAdd: (stageId: string, title: string) => Promise<boolean>;
  onEditStage: (stage: TaskStage) => void;
  onDeleteStage: (stage: TaskStage) => void;
  onMoveStage: (stage: TaskStage, direction: -1 | 1) => void;
  onArchiveStage: (stage: TaskStage) => void;
  onLoadMore: (stageId: string) => void;
}) {
  const t = useTranslations('Tasks.board');
  const total = info?.total ?? taskIds.length;
  const { setNodeRef, isOver } = useDroppable({
    id: `${COLUMN_PREFIX}${stage.id}`,
  });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  async function submitQuickAdd() {
    const value = title.trim();
    if (!value || saving) return;
    setSaving(true);
    const ok = await onQuickAdd(stage.id, value);
    setSaving(false);
    if (ok) setTitle('');
  }

  return (
    <div className="border-border bg-card/60 flex max-h-[calc(100vh-13rem)] w-[85vw] max-w-[300px] min-w-[260px] shrink-0 snap-start flex-col rounded-xl border lg:w-72">
      <div
        className="h-[3px] shrink-0 rounded-t-xl"
        style={{ backgroundColor: stage.color }}
      />
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <h3
          className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold"
          title={stage.name}
        >
          {stage.name}
        </h3>
        <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">
          {total}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t('stageMenu', { name: stage.name })}
            className="text-muted-foreground hover:bg-muted hover:text-foreground data-[popup-open]:bg-muted flex size-7 shrink-0 items-center justify-center rounded-md"
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onEditStage(stage)}>
              <Pencil className="size-4" />
              {t('editStage')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={isFirst}
              onClick={() => onMoveStage(stage, -1)}
            >
              <ArrowLeft className="size-4" />
              {t('moveLeft')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={isLast}
              onClick={() => onMoveStage(stage, 1)}
            >
              <ArrowRight className="size-4" />
              {t('moveRight')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={total === 0}
              onClick={() => onArchiveStage(stage)}
            >
              <Archive className="size-4" />
              {t('archiveAll')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onDeleteStage(stage)}
            >
              <Trash2 className="size-4" />
              {t('deleteStage')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="shrink-0 px-2 pb-2">
        {adding ? (
          <div className="flex flex-col gap-2">
            <Input
              autoFocus
              value={title}
              maxLength={300}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitQuickAdd();
                if (e.key === 'Escape') {
                  setAdding(false);
                  setTitle('');
                }
              }}
              placeholder={t('quickAddPlaceholder')}
              className="border-border bg-muted text-sm"
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={submitQuickAdd}
                disabled={!title.trim() || saving}
              >
                {t('quickAddSave')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setTitle('');
                }}
              >
                {t('quickAddCancel')}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setAdding(true)}
            className="text-muted-foreground hover:bg-muted hover:text-foreground w-full justify-start"
          >
            <Plus className="size-3.5" />
            {t('addTask')}
          </Button>
        )}
      </div>

      <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className={cn(
            'mx-2 flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto rounded-lg p-1 transition-colors',
            isOver &&
              'bg-primary/5 outline-primary outline-2 outline-offset-2 outline-dashed'
          )}
        >
          {taskIds.length === 0 ? (
            <div className="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-lg border-2 border-dashed py-6 text-xs">
              {t('emptyStage')}
            </div>
          ) : (
            taskIds.map((id) => {
              const task = tasksById.get(id);
              return task ? (
                <SortableTask key={id} task={task} onOpen={onOpenTask} />
              ) : null;
            })
          )}
          {info?.hasMore && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onLoadMore(stage.id)}
              disabled={info.loadingMore}
              className="text-muted-foreground hover:bg-muted hover:text-foreground w-full shrink-0"
            >
              {info.loadingMore ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                t('loadMore', { count: total - taskIds.length })
              )}
            </Button>
          )}
        </div>
      </SortableContext>
      <div className="h-2 shrink-0" />
    </div>
  );
}

function SortableTask({
  task,
  onOpen,
}: {
  task: Task;
  onOpen: (task: Task) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.35 : 1,
        touchAction: 'none',
      }}
    >
      <TaskCard task={task} onOpen={onOpen} />
    </div>
  );
}
