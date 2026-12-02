import { BackofficeUserSortBySchema } from "@liaoran/shared";
import { ArrowUpDown, CalendarDays, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  ACCOUNT_FILTERS,
  SORT_LABELS,
  accountFilterValue,
  accountSort,
  type AccountFilter,
} from "@/lib/backoffice-filters";
import { useI18n } from "@/lib/i18n";

const NONE = "";
const DATE_PARAMS = [
  ["from", "backoffice.filter.createdFrom"],
  ["to", "backoffice.filter.createdTo"],
] as const;

type Translate = ReturnType<typeof useI18n>["t"];

function optionText(filter: AccountFilter, value: string, t: Translate) {
  const key = filter.optionLabels?.[value];
  return key ? t(key) : value.replace(/_/g, " ");
}

export function AccountFilters({
  params,
  onChange,
  onClear,
  summary,
}: {
  params: URLSearchParams;
  onChange: (name: string, value: string) => void;
  onClear: (names: string[]) => void;
  summary: string | null;
}) {
  const { t } = useI18n();
  const sort = accountSort(params);
  const from = params.get("from");
  const to = params.get("to");
  const chips = ACCOUNT_FILTERS.flatMap((filter) => {
    const value = accountFilterValue(filter, params);
    return value
      ? [
          {
            params: [filter.param] as string[],
            name: t(filter.label),
            value: optionText(filter, value, t),
          },
        ]
      : [];
  });
  if (from || to) {
    chips.push({
      params: ["from", "to"],
      name: t("backoffice.filter.created"),
      value: `${from ?? "…"} – ${to ?? "…"}`,
    });
  }

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={params.get("q") ?? ""}
            onChange={(event) => onChange("q", event.currentTarget.value)}
            aria-label={t("backoffice.searchPlaceholder")}
            placeholder={t("backoffice.searchPlaceholder")}
            className="h-8 pl-8"
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <Plus />
            {t("backoffice.filter.add")}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {ACCOUNT_FILTERS.map((filter) => (
              <DropdownMenuSub key={filter.param}>
                <DropdownMenuSubTrigger>{t(filter.label)}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup
                    value={accountFilterValue(filter, params) ?? NONE}
                    onValueChange={(value) =>
                      onChange(filter.param, String(value))
                    }
                  >
                    <DropdownMenuRadioItem value={NONE}>
                      {t("backoffice.filter.all")}
                    </DropdownMenuRadioItem>
                    {filter.options.map((value) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {optionText(filter, value, t)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover>
          <PopoverTrigger render={<Button variant="outline" />}>
            <CalendarDays />
            {t("backoffice.filter.created")}
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-60 flex-col gap-2">
            {DATE_PARAMS.map(([name, label]) => (
              <label
                key={name}
                className="flex flex-col gap-1 text-xs text-muted-foreground"
              >
                {t(label)}
                <Input
                  type="date"
                  value={params.get(name) ?? ""}
                  onChange={(event) =>
                    onChange(name, event.currentTarget.value)
                  }
                  className="h-8"
                />
              </label>
            ))}
          </PopoverContent>
        </Popover>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ArrowUpDown />
            {t("backoffice.filter.sortBy")}: {t(SORT_LABELS[sort])}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(value) => onChange("sort", String(value))}
            >
              {BackofficeUserSortBySchema.options.map((value) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  {t(SORT_LABELS[value])}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex min-h-6 flex-wrap items-center gap-1.5 text-xs">
        {chips.map((chip) => (
          <span
            key={chip.name}
            className="inline-flex h-6 items-center gap-1.5 rounded-full bg-primary/10 pl-2.5 pr-1"
          >
            <span className="text-muted-foreground">{chip.name}</span>
            <span className="font-medium">{chip.value}</span>
            <button
              type="button"
              aria-label={t("backoffice.filter.remove").replace(
                "{name}",
                () => chip.name,
              )}
              onClick={() => onClear(chip.params)}
              className="flex size-4 items-center justify-center rounded-full hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        {chips.length > 0 && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onClear(chips.flatMap((chip) => chip.params))}
          >
            {t("backoffice.filter.reset")}
          </Button>
        )}
        {summary && (
          <span className="ml-auto text-muted-foreground">{summary}</span>
        )}
      </div>
    </div>
  );
}
