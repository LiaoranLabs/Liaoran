// Todoist-style chip strip — Due / Project / Recurrence / Priority /
// Energy / Labels / Contexts as pill-shaped triggers, each opening a
// popover with the relevant picker. Mirrors the mobile TaskMetaRows
// so add-task feels the same on both surfaces.
import type { Project, Section, Task, TaskPriority } from "@liaoran/shared";
import {
  Calendar,
  Check,
  ChevronLeft,
  Flag,
  Folder,
  FolderX,
  Layers,
  Minus,
  RotateCw,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  formatRecurrenceLabel,
  sortProjectsByOrder,
  type TaskRecurrence,
} from "@liaoran/shared";
import {
  useAllSections,
  useSections,
} from "@liaoran/shared/hooks/use-sections";
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { ENERGY_DISPLAY, PRIORITY_DISPLAY } from "@/lib/task-meta-display";
import { cn } from "@/lib/utils";
import { TaskLabelsEditor } from "@/components/task-labels-editor";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatDatePickerChip } from "@liaoran/shared/util/date-display";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

const PRIORITY_ORDER: TaskPriority[] = ["urgent", "high", "medium", "low"];

const ENERGY_ORDER: EnergyLevel[] = ["low", "medium", "high"];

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
      <Icon className="size-4" style={tone ? { color: tone } : undefined} />
      <span>{label}</span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="-mr-1 ml-0.5 opacity-70 hover:opacity-100"
          aria-label="Clear"
        >
          <X className="size-3.5" />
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
              aria-label={label}
              style={tone ? { color: tone } : undefined}
            />
          }
        >
          <Icon
            className="size-4"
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
            <X className="size-3.5" />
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

export interface MetaChipStripProps {
  projects: Project[];

  dueDate: Date | null;
  onDueDateChange: (next: Date | null) => void;

  recurrence: TaskRecurrence | null;
  onRecurrenceChange: (next: TaskRecurrence | null) => void;

  projectId: string | null;
  sectionId: string | null;
  onPlacementChange: (next: {
    projectId: string | null;
    sectionId: string | null;
  }) => void;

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
  sectionId,
  onPlacementChange,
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
  const { t, locale } = useI18n();
  // Only the current project's sections are needed while the strip is
  // mounted; the project picker subscribes to the full cross-project
  // list itself, and only while its popover is open.
  const { data: projectSections = [] } = useSections(projectId);
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects),
    [projects],
  );
  const projectName = useMemo(() => {
    if (projectId == null) return t("sidebar.inbox");
    return projects.find((p) => p.id === projectId)?.name ?? "—";
  }, [projectId, projects, t]);
  const sectionName = useMemo(
    () => projectSections.find((section) => section.id === sectionId)?.title,
    [projectSections, sectionId],
  );
  const priorityChip = priority ? PRIORITY_DISPLAY[priority] : null;
  const energyChip = energyLevel ? ENERGY_DISPLAY[energyLevel] : null;

  function clearDueDate() {
    onDueDateChange(null);
    onRecurrenceChange(null);
  }

  function handleDueDateChange(next: Date | null) {
    if (next === null) {
      clearDueDate();
      return;
    }
    onDueDateChange(next);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ChipPopover
          icon={Calendar}
          label={
            dueDate
              ? formatDatePickerChip(dueDate, locale)
              : t("mobile.meta.addDue")
          }
          placeholder={dueDate == null}
          onClear={dueDate ? clearDueDate : undefined}
          contentClassName="w-64 p-3"
          content={
            <InlineCalendar
              value={dueDate}
              onChange={handleDueDateChange}
              recurrence={recurrence}
              onRecurrenceChange={onRecurrenceChange}
            />
          }
        />

        <ChipPopover
          icon={Folder}
          label={projectName}
          placeholder={projectId == null}
          content={(close) => (
            <ProjectPickerList
              projects={sortedProjects}
              selectedProjectId={projectId}
              selectedSectionId={sectionId}
              onSelect={(nextProjectId, nextSectionId) => {
                onPlacementChange({
                  projectId: nextProjectId,
                  sectionId: nextSectionId,
                });
                close();
              }}
            />
          )}
        />

        {projectId != null &&
          (projectSections.length > 0 || sectionId != null) && (
            <ChipPopover
              icon={Layers}
              label={sectionName ?? t("task.detail.section")}
              placeholder={sectionId == null}
              onClear={
                sectionId != null
                  ? () => onPlacementChange({ projectId, sectionId: null })
                  : undefined
              }
              content={(close) => (
                <SectionPickerList
                  sections={projectSections}
                  selectedId={sectionId}
                  onSelect={(nextSectionId) => {
                    onPlacementChange({
                      projectId,
                      sectionId: nextSectionId,
                    });
                    close();
                  }}
                />
              )}
            />
          )}

        {recurrence && (
          <ChipPopover
            icon={RotateCw}
            label={formatRecurrenceLabel(recurrence, t)}
            tone="var(--recurrence)"
            bg="var(--recurrence-bg)"
            onClear={() => onRecurrenceChange(null)}
            contentClassName="w-64 p-3"
            content={
              <InlineCalendar
                value={dueDate}
                onChange={handleDueDateChange}
                recurrence={recurrence}
                onRecurrenceChange={onRecurrenceChange}
              />
            }
          />
        )}

        <ChipPopover
          icon={priorityChip?.Icon ?? Flag}
          label={
            priorityChip
              ? t(priorityChip.labelKey)
              : t("task.detail.priority")
          }
          tone={priorityChip?.color}
          placeholder={priority == null}
          onClear={priority ? () => onPriorityChange(null) : undefined}
          content={(close) => (
            <OptionsList
              clearIcon={X}
              items={PRIORITY_ORDER.map((p) => ({
                value: p,
                label: t(PRIORITY_DISPLAY[p].labelKey),
                icon: PRIORITY_DISPLAY[p].Icon,
                tone: PRIORITY_DISPLAY[p].color,
              }))}
              selected={priority}
              onSelect={(v) => {
                onPriorityChange(v);
                close();
              }}
              clearLabel={t("mobile.priority.noPriority")}
            />
          )}
        />

        <ChipPopover
          icon={energyChip?.Icon ?? Zap}
          label={
            energyChip ? t(energyChip.labelKey) : t("task.detail.energy")
          }
          tone={energyChip?.color}
          placeholder={energyLevel == null}
          onClear={energyLevel ? () => onEnergyChange(null) : undefined}
          content={(close) => (
            <OptionsList
              clearIcon={Minus}
              items={ENERGY_ORDER.map((e) => ({
                value: e,
                label: t(ENERGY_DISPLAY[e].labelKey),
                icon: ENERGY_DISPLAY[e].Icon,
                tone: ENERGY_DISPLAY[e].color,
              }))}
              selected={energyLevel}
              onSelect={(v) => {
                onEnergyChange(v);
                close();
              }}
              clearLabel={t("mobile.energy.noPreference")}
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

/** One row in the project/section pickers: icon, truncated label, and
 * a check when selected. */
function PickerRowButton({
  icon: Icon,
  label,
  selected,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
        selected && "bg-accent/60",
      )}
    >
      <Icon className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {selected && <Check className="size-4 text-primary" />}
    </button>
  );
}

function PickerSearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  return (
    <input
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="mb-1 h-8 rounded-md border border-input bg-background/60 px-2 text-sm outline-none focus-visible:border-primary/60"
    />
  );
}

function ProjectPickerList({
  projects,
  selectedProjectId,
  selectedSectionId,
  onSelect,
}: {
  projects: Project[];
  selectedProjectId: string | null;
  selectedSectionId: string | null;
  onSelect: (projectId: string | null, sectionId: string | null) => void;
}) {
  const { t } = useI18n();
  // Mounted only while the popover is open, so the cross-project
  // section subscription doesn't run for the strip's whole lifetime.
  const { data: sections = [] } = useAllSections();
  const [query, setQuery] = useState("");
  const [stagedProject, setStagedProject] = useState<Project | null>(null);
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, query]);
  const stagedSections = useMemo(
    () =>
      stagedProject
        ? sections.filter((section) => section.projectId === stagedProject.id)
        : [],
    [sections, stagedProject],
  );

  function commit(projectId: string | null, sectionId: string | null) {
    setQuery("");
    setStagedProject(null);
    onSelect(projectId, sectionId);
  }

  function selectProject(project: Project | null) {
    if (project == null) {
      commit(null, null);
      return;
    }
    const hasSections = sections.some(
      (section) => section.projectId === project.id,
    );
    if (!hasSections) {
      commit(project.id, null);
      return;
    }
    setStagedProject(project);
  }

  if (stagedProject) {
    return (
      <div className="flex max-h-72 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-1 pb-2">
          <button
            type="button"
            onClick={() => setStagedProject(null)}
            aria-label={t("task.detail.project")}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="min-w-0 truncate text-sm font-medium">
            {stagedProject.name}
          </span>
        </div>
        <SectionPickerList
          sections={stagedSections}
          selectedId={
            stagedProject.id === selectedProjectId
              ? selectedSectionId
              : undefined
          }
          onSelect={(sectionId) => commit(stagedProject.id, sectionId)}
        />
      </div>
    );
  }

  return (
    <div className="flex max-h-72 flex-col gap-1">
      <PickerSearchInput
        value={query}
        onChange={setQuery}
        placeholder={t("task.detail.projectPickerPlaceholder")}
        ariaLabel={t("task.detail.project")}
      />
      <div className="-mx-1 flex-1 overflow-y-auto">
        <PickerRowButton
          icon={FolderX}
          label={t("sidebar.inbox")}
          selected={selectedProjectId === null}
          onClick={() => selectProject(null)}
        />
        {filtered.map((p) => (
          <PickerRowButton
            key={p.id}
            icon={Folder}
            label={p.name}
            selected={selectedProjectId === p.id}
            onClick={() => selectProject(p)}
          />
        ))}
        {filtered.length === 0 && (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            {t("task.detail.noProjectMatches")}
          </p>
        )}
      </div>
    </div>
  );
}

function SectionPickerList({
  sections,
  selectedId,
  onSelect,
}: {
  sections: Section[];
  /** Undefined means the staged project has not been committed yet. */
  selectedId: string | null | undefined;
  onSelect: (next: string | null) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const normalized = query.toLowerCase().trim();
    if (!normalized) return sections;
    return sections.filter((section) =>
      section.title.toLowerCase().includes(normalized),
    );
  }, [query, sections]);

  return (
    <div className="flex max-h-72 min-h-0 flex-col gap-1">
      <PickerSearchInput
        value={query}
        onChange={setQuery}
        placeholder={t("task.detail.sectionPickerPlaceholder")}
        ariaLabel={t("task.detail.section")}
      />
      <div className="-mx-1 overflow-y-auto">
        <PickerRowButton
          icon={Layers}
          label={t("filters.sectionNone")}
          selected={selectedId === null}
          onClick={() => onSelect(null)}
        />
        {filtered.map((section) => (
          <PickerRowButton
            key={section.id}
            icon={Layers}
            label={section.title}
            selected={selectedId === section.id}
            onClick={() => onSelect(section.id)}
          />
        ))}
        {filtered.length === 0 && query.trim().length > 0 && (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            {t("task.detail.noSectionMatches")}
          </p>
        )}
      </div>
    </div>
  );
}

function OptionsList<T extends string>({
  clearIcon: ClearIcon,
  items,
  selected,
  onSelect,
  clearLabel,
}: {
  clearIcon: LucideIcon;
  items: { value: T; label: string; icon: LucideIcon; tone: string }[];
  selected: T | null;
  onSelect: (next: T | null) => void;
  clearLabel: string;
}) {
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-pressed={selected == null}
        onClick={() => onSelect(null)}
        className={cn(
          "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent",
          selected == null && "bg-accent/60",
        )}
      >
        <ClearIcon className="size-4" />
        <span className="min-w-0 flex-1">{clearLabel}</span>
        {selected == null && <Check className="size-4 text-primary" />}
      </button>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={selected === item.value}
            onClick={() => onSelect(item.value)}
            className={cn(
              "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
              selected === item.value && "bg-accent/60",
            )}
          >
            <Icon className="size-4" style={{ color: item.tone }} />
            <span className="min-w-0 flex-1" style={{ color: item.tone }}>
              {item.label}
            </span>
            {selected === item.value && (
              <Check className="size-4 text-primary" />
            )}
          </button>
        );
      })}
    </div>
  );
}
