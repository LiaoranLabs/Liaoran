import {
  Check,
  ChevronDown,
  Loader2,
  Plus,
  Search,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { isImeComposing } from "@/lib/keyboard";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";
import { useI18n } from "@/lib/i18n";
import type { MetaSelectOption } from "./meta-field";

type CreatableMetaSelectResult = string | null | undefined;

function MetaOptionContent({
  fallbackIcon,
  label,
  option,
}: {
  fallbackIcon: LucideIcon;
  label: string;
  option: MetaSelectOption;
}) {
  const Icon = option.icon ?? fallbackIcon;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon
        className="size-3.5 shrink-0"
        style={option.iconColor ? { color: option.iconColor } : undefined}
      />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

export function CreatableMetaSelect({
  createErrorKey,
  createLabelKey,
  disabled,
  emptyKey,
  icon: FieldIcon,
  labelKey,
  nullable,
  noneIcon: NoneIcon = FieldIcon,
  onChange,
  onCreate,
  options,
  searchPlaceholderKey,
  value,
}: {
  icon: LucideIcon;
  noneIcon?: LucideIcon;
  labelKey: TranslationKey;
  value: string | null;
  onChange: (value: string | null) => void;
  options: MetaSelectOption[];
  onCreate: (
    name: string,
  ) => Promise<CreatableMetaSelectResult> | CreatableMetaSelectResult;
  searchPlaceholderKey: TranslationKey;
  createLabelKey: TranslationKey;
  createErrorKey: TranslationKey;
  nullable?: boolean;
  disabled?: boolean;
  emptyKey?: TranslationKey;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const noneLabel = t("task.detail.none");
  const fieldLabel = t(labelKey);
  const labelOf = useCallback(
    (opt: MetaSelectOption): string =>
      opt.labelKey ? t(opt.labelKey) : (opt.label ?? String(opt.value)),
    [t],
  );
  const normalizedQuery = query.trim();
  const queryKey = normalizedQuery.toLowerCase();
  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );
  const selectedLabel = selectedOption ? labelOf(selectedOption) : noneLabel;
  const filteredOptions = useMemo(
    () =>
      queryKey
        ? options.filter((opt) => labelOf(opt).toLowerCase().includes(queryKey))
        : options,
    [labelOf, options, queryKey],
  );
  const exactQueryMatch = useMemo(
    () =>
      queryKey
        ? options.find((opt) => labelOf(opt).trim().toLowerCase() === queryKey)
        : undefined,
    [labelOf, options, queryKey],
  );
  const noneMatches = !queryKey || noneLabel.toLowerCase().includes(queryKey);
  const canCreate = normalizedQuery.length > 0 && !exactQueryMatch;
  const hasRows =
    filteredOptions.length > 0 || (nullable && noneMatches) || canCreate;

  const resetTransientState = useCallback(() => {
    setQuery("");
    setCreateError(null);
  }, []);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (!nextOpen) resetTransientState();
    },
    [resetTransientState],
  );

  const choose = useCallback(
    (nextValue: string | null) => {
      onChange(nextValue);
      setOpen(false);
      resetTransientState();
    },
    [onChange, resetTransientState],
  );

  async function handleCreateQuery() {
    if (!normalizedQuery || creating) return;
    if (exactQueryMatch) {
      choose(exactQueryMatch.value);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const createdValue = await onCreate(normalizedQuery);
      if (createdValue) choose(createdValue);
      else handleOpenChange(false);
    } catch {
      setCreateError(t(createErrorKey));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {fieldLabel}
      </div>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              disabled={disabled}
              aria-label={`${fieldLabel}: ${selectedLabel}`}
              className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background/60 px-3 text-sm hover:bg-accent/30 disabled:cursor-not-allowed disabled:opacity-50"
            />
          }
        >
          <span
            className={cn(
              "min-w-0 truncate",
              selectedOption ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {selectedOption ? (
              <MetaOptionContent
                fallbackIcon={FieldIcon}
                option={selectedOption}
                label={selectedLabel}
              />
            ) : (
              <span className="flex items-center gap-1.5">
                <FieldIcon className="size-3.5 shrink-0" />
                {noneLabel}
              </span>
            )}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          disableAnchorTracking
          className="w-72 overflow-hidden p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (createError) setCreateError(null);
              }}
              onKeyDown={(event) => {
                if (isImeComposing(event)) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleCreateQuery();
                }
              }}
              placeholder={t(searchPlaceholderKey)}
              className="h-9 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
            />
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => void handleCreateQuery()}
              disabled={creating}
              className="flex w-full items-center gap-2 border-b border-border px-3 py-2.5 text-left text-sm hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded bg-primary/15 text-primary">
                {creating ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Plus className="size-3.5" />
                )}
              </span>
              <span className="min-w-0 truncate">
                {t(createLabelKey).replace("{name}", normalizedQuery)}
              </span>
            </button>
          )}
          {createError && (
            <p className="border-b border-border px-3 py-2 text-xs text-destructive">
              {createError}
            </p>
          )}
          <div className="max-h-72 overflow-y-auto overscroll-contain p-1">
            {nullable && noneMatches && (
              <button
                type="button"
                aria-current={value == null ? "true" : undefined}
                onClick={() => choose(null)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
                  <NoneIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  {noneLabel}
                </span>
                {value == null && <Check className="size-4 text-primary" />}
              </button>
            )}
            {filteredOptions.map((opt) => {
              const optionLabel = labelOf(opt);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-current={opt.value === value ? "true" : undefined}
                  onClick={() => choose(opt.value)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <MetaOptionContent
                      fallbackIcon={FieldIcon}
                      option={opt}
                      label={optionLabel}
                    />
                  </span>
                  {opt.value === value && (
                    <Check className="size-4 text-primary" />
                  )}
                </button>
              );
            })}
            {!hasRows && (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                {emptyKey ? t(emptyKey) : t("task.detail.none")}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
