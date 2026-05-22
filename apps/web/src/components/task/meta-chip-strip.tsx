// Todoist-style chip strip — Due / Project / Recurrence / Priority /
// Energy / Labels / Contexts as pill-shaped triggers, each opening a
// popover with the relevant picker. Mirrors the mobile TaskMetaRows
// so add-task feels the same on both surfaces.
import type { Project, Task, TaskPriority } from "@liaoran/shared";
import {
  Battery,
  BatteryMedium,
  Calendar,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Folder,
  Minus,
  RotateCw,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import {
  InlineCalendar,
  type RecurrenceRule,
} from "@/components/ui/inline-calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

const PRIORITY_ORDER: TaskPriority[] = ["urgent", "high", "medium", "low"];

const PRIORITY_DISPLAY: Record<
  TaskPriority,
  { icon: LucideIcon; tone: string; label: string }
> = {
  urgent: { icon: ChevronsUp, tone: "var(--priority-urgent)", label: "Urgent" },
  high: { icon: ChevronUp, tone: "var(--priority-high)", label: "High" },
  medium: { icon: Minus, tone: "var(--priority-medium)", label: "Medium" },
  low: { icon: ChevronDown, tone: "var(--priority-low)", label: "Low" },
};

const ENERGY_ORDER: EnergyLevel[] = ["low", "medium", "high"];

const ENERGY_DISPLAY: Record<
  EnergyLevel,
  { icon: LucideIcon; tone: string; label: string }
> = {
  low: { icon: Battery, tone: "var(--energy-low)", label: "Low" },
  medium: { icon: BatteryMedium, tone: "var(--energy-medium)", label: "Medium" },
  high: { icon: Zap, tone: "var(--energy-high)", label: "High" },
};

interface ChipVisualProps {
  icon: LucideIcon;
  label: string;
  /** Hex used for the icon, border, and text. */
  tone?: string;
  /** Faded styling for unset chips ("Add due", "Inbox"). */
  placeholder?: boolean;
  /** Tinted background — e.g. recurrence token, label color. */
  bg?: string;
}

function pillClassName(placeholder: boolean | undefined) {
  return cn(
    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition",
    placeholder
      ? "border-border/60 bg-transparent text-muted-foreground hover:bg-accent/40"
      : "border-border bg-accent/20 text-foreground hover:bg-accent/40",
  );
}

function pillStyle(tone: string | undefined, bg: string | undefined) {
  if (tone) return { borderColor: tone, color: tone, backgroundColor: bg };
  if (bg) return { backgroundColor: bg };
  return undefined;
}

/** Pure display chip (no popover). For already-attached labels /
 *  contexts where the click target is the X clear. */
export function MetaChip({
  icon: Icon,
  label,
  tone,
  placeholder,
  bg,
  onClear,
}: ChipVisualProps & { onClear?: () => void }) {
  return (
    <span
      className={pillClassName(placeholder)}
      style={pillStyle(tone, bg)}
    >
      <Icon className="h-4 w-4" style={tone ? { color: tone } : undefined} />
      <span>{label}</span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="-mr-1 ml-0.5 opacity-70 hover:opacity-100"
          aria-label="Clear"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

interface ChipPopoverProps extends ChipVisualProps {
  /** "x" clear button rendered next to the main pill body. Click is
   *  separate from the popover trigger so opening the popover doesn't
   *  clear the value. */
  onClear?: () => void;
  /** Static popover body, OR a render-prop receiving a `close`
   *  callback so the picker can dismiss itself after a selection. */
  content: React.ReactNode | ((close: () => void) => React.ReactNode);
  /** Width override for the popover content. */
  contentClassName?: string;
}

/** Popover-triggered chip — the pill body is the trigger button, so
 *  Radix anchors the popover to the chip's actual bounding box. The
 *  optional X clear is rendered as a sibling button inside the pill
 *  wrapper so clicks on it don't open the popover. */
function ChipPopover({
  icon: Icon,
  label,
  tone,
  placeholder,
  bg,
  onClear,
  content,
  contentClassName,
}: ChipPopoverProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span className={pillClassName(placeholder)} style={pillStyle(tone, bg)}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="inline-flex items-center gap-1.5"
              style={tone ? { color: tone } : undefined}
            />
          }
        >
          <Icon
            className="h-4 w-4"
            style={tone ? { color: tone } : undefined}
          />
          <span>{label}</span>
        </PopoverTrigger>
        {onClear && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            className="-mr-1 ml-0.5 opacity-70 hover:opacity-100"
            aria-label="Clear"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
      <PopoverContent
        align="start"
        className={cn("w-64 p-2", contentClassName)}
      >
        {typeof content === "function" ? content(() => setOpen(false)) : content}
      </PopoverContent>
    </Popover>
  );
}

function formatDateChip(d: Date): string {
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const hasTime =
    d.getHours() !== 23 || d.getMinutes() !== 59 || d.getSeconds() !== 59;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...(hasTime
      ? { hour: "numeric", minute: d.getMinutes() === 0 ? undefined : "2-digit" }
      : {}),
  });
}

const RECURRENCE_LABELS: Record<RecurrenceRule, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export interface MetaChipStripProps {
  projects: Project[];

  dueDate: Date | null;
  onDueDateChange: (next: Date | null) => void;

  recurrence: RecurrenceRule | null;
  onRecurrenceChange: (next: RecurrenceRule | null) => void;

  projectId: string | null;
  onProjectChange: (next: string | null) => void;

  priority: TaskPriority | null;
  onPriorityChange: (next: TaskPriority | null) => void;

  energyLevel: EnergyLevel | null;
  onEnergyChange: (next: EnergyLevel | null) => void;

  labelNames: string[];
  onLabelNamesChange: (next: string[]) => void;

  contexts: string[];
  onContextsChange: (next: string[]) => void;

  extraChips?: React.ReactNode;
}

export function MetaChipStrip({
  projects,
  dueDate,
  onDueDateChange,
  recurrence,
  onRecurrenceChange,
  projectId,
  onProjectChange,
  priority,
  onPriorityChange,
  energyLevel,
  onEnergyChange,
  labelNames,
  onLabelNamesChange,
  contexts,
  onContextsChange,
  extraChips,
}: MetaChipStripProps) {
  const { t } = useI18n();
  const projectName = useMemo(() => {
    if (projectId == null) return "Inbox";
    return projects.find((p) => p.id === projectId)?.name ?? "—";
  }, [projectId, projects]);
  const priorityChip = priority ? PRIORITY_DISPLAY[priority] : null;
  const energyChip = energyLevel ? ENERGY_DISPLAY[energyLevel] : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ChipPopover
          icon={Calendar}
          label={dueDate ? formatDateChip(dueDate) : "Add due"}
          placeholder={dueDate == null}
          onClear={dueDate ? () => onDueDateChange(null) : undefined}
          contentClassName="w-64 p-3"
          content={
            <InlineCalendar
              value={dueDate}
              onChange={onDueDateChange}
              recurrence={recurrence}
              onRecurrenceChange={onRecurrenceChange}
              todayLabel={t("common.today")}
              clearLabel={t("task.detail.waitingClear")}
            />
          }
        />

        <ChipPopover
          icon={Folder}
          label={projectName}
          placeholder={projectId == null}
          content={(close) => (
            <ProjectPickerList
              projects={projects}
              selectedId={projectId}
              onSelect={(id) => {
                onProjectChange(id);
                close();
              }}
            />
          )}
        />

        {recurrence && (
          <ChipPopover
            icon={RotateCw}
            label={RECURRENCE_LABELS[recurrence]}
            tone="var(--recurrence)"
            bg="var(--recurrence-bg)"
            onClear={() => onRecurrenceChange(null)}
            contentClassName="w-64 p-3"
            content={
              <InlineCalendar
                value={dueDate}
                onChange={onDueDateChange}
                recurrence={recurrence}
                onRecurrenceChange={onRecurrenceChange}
                todayLabel={t("common.today")}
                clearLabel={t("task.detail.waitingClear")}
              />
            }
          />
        )}

        <ChipPopover
          icon={priorityChip?.icon ?? Minus}
          label={priorityChip?.label ?? "Priority"}
          tone={priorityChip?.tone}
          placeholder={priority == null}
          onClear={priority ? () => onPriorityChange(null) : undefined}
          content={(close) => (
            <OptionsList
              items={PRIORITY_ORDER.map((p) => ({
                value: p,
                label: PRIORITY_DISPLAY[p].label,
                icon: PRIORITY_DISPLAY[p].icon,
                tone: PRIORITY_DISPLAY[p].tone,
              }))}
              selected={priority}
              onSelect={(v) => {
                onPriorityChange(v);
                close();
              }}
              clearLabel="No priority"
            />
          )}
        />

        <ChipPopover
          icon={energyChip?.icon ?? Zap}
          label={energyChip?.label ?? "Energy"}
          tone={energyChip?.tone}
          placeholder={energyLevel == null}
          onClear={energyLevel ? () => onEnergyChange(null) : undefined}
          content={(close) => (
            <OptionsList
              items={ENERGY_ORDER.map((e) => ({
                value: e,
                label: ENERGY_DISPLAY[e].label,
                icon: ENERGY_DISPLAY[e].icon,
                tone: ENERGY_DISPLAY[e].tone,
              }))}
              selected={energyLevel}
              onSelect={(v) => {
                onEnergyChange(v);
                close();
              }}
              clearLabel="No energy"
            />
          )}
        />
        {extraChips}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <TaskLabelsEditor
          kind="label"
          projectId={projectId}
          hideTitle
          selectedNames={labelNames}
          onChange={onLabelNamesChange}
        />
        <TaskLabelsEditor
          kind="context"
          projectId={projectId}
          hideTitle
          selectedNames={contexts}
          onChange={onContextsChange}
        />
      </div>
    </div>
  );
}

function ProjectPickerList({
  projects,
  selectedId,
  onSelect,
}: {
  projects: Project[];
  selectedId: string | null;
  onSelect: (next: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, query]);
  return (
    <div className="flex max-h-72 flex-col gap-1">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search projects…"
        className="mb-1 h-8 rounded-md border border-input bg-background/60 px-2 text-sm outline-none focus-visible:border-primary/60"
      />
      <div className="-mx-1 flex-1 overflow-y-auto">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={cn(
            "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
            selectedId === null && "bg-accent/60",
          )}
        >
          <Folder className="h-4 w-4 text-muted-foreground" />
          <span>Inbox</span>
        </button>
        {filtered.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onSelect(p.id)}
            className={cn(
              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
              selectedId === p.id && "bg-accent/60",
            )}
          >
            <Folder className="h-4 w-4 text-muted-foreground" />
            <span className="truncate">{p.name}</span>
          </button>
        ))}
        {filtered.length === 0 && (
          <p className="px-2 py-3 text-xs text-muted-foreground">No matches.</p>
        )}
      </div>
    </div>
  );
}

function OptionsList<T extends string>({
  items,
  selected,
  onSelect,
  clearLabel,
}: {
  items: { value: T; label: string; icon: LucideIcon; tone: string }[];
  selected: T | null;
  onSelect: (next: T | null) => void;
  clearLabel: string;
}) {
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={cn(
          "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent",
          selected == null && "bg-accent/60",
        )}
      >
        <X className="h-4 w-4" />
        <span>{clearLabel}</span>
      </button>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onSelect(item.value)}
            className={cn(
              "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
              selected === item.value && "bg-accent/60",
            )}
          >
            <Icon className="h-4 w-4" style={{ color: item.tone }} />
            <span style={{ color: item.tone }}>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
