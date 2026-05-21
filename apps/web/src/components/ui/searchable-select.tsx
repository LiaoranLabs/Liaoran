import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

export interface SearchableSelectOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  value: string | undefined;
  onValueChange: (value: string) => void;
  options: SearchableSelectOption[];
  /** Placeholder shown in the trigger when no value is selected. */
  placeholder?: string;
  /** Placeholder for the search input inside the popup. */
  searchPlaceholder?: string;
  /** Text shown when the filtered list is empty. */
  emptyMessage?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
}

/**
 * Filterable picker for long option lists. Use this instead of `<Select>`
 * when N items can be tens or hundreds (model dropdowns, project pickers
 * with many projects, etc.); the plain Select forces the user to scroll
 * through everything.
 *
 * Backed by Base UI's Combobox — items with a `{ value, label }` shape
 * are filtered by `label` automatically, and the trigger renders the
 * matching label for the controlled string `value`.
 */
export function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  className,
  disabled,
  id,
}: SearchableSelectProps) {
  const selectedItem = React.useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value],
  );

  return (
    <Combobox.Root
      items={options}
      value={selectedItem}
      onValueChange={(v) => {
        if (v && typeof v === "object" && "value" in v) {
          onValueChange((v as SearchableSelectOption).value);
        }
      }}
    >
      <Combobox.Trigger
        id={id}
        disabled={disabled}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background/60 px-3 py-2 text-sm outline-none ring-ring/10 transition-[background-color,box-shadow] hover:bg-accent focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 data-[popup-open]:bg-accent",
          className,
        )}
      >
        <span
          className={cn(
            "line-clamp-1 flex-1 text-left",
            !selectedItem && "text-muted-foreground",
          )}
        >
          {selectedItem?.label ?? placeholder}
        </span>
        <Combobox.Icon
          render={
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground opacity-50" />
          }
        />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="z-[100]">
          <Combobox.Popup
            className={cn(
              "min-w-[var(--anchor-width)] overflow-hidden rounded-md border border-border/40 bg-popover text-popover-foreground shadow-lg shadow-elevation-shadow ring-1 ring-elevation-shadow",
              "transition-[opacity,transform] duration-100 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0",
            )}
          >
            <div className="flex items-center gap-2 border-b border-border/40 px-3">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
              <Combobox.Input
                placeholder={searchPlaceholder ?? "Search…"}
                className="flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            {/*
             * Base UI keeps Empty mounted as an aria-live status region
             * even when matches exist. Without `:empty:hidden` the
             * padding leaves a ~3rem gap above every populated list.
             */}
            <Combobox.Empty className="px-3 py-6 text-center text-sm text-muted-foreground [&:empty]:hidden">
              {emptyMessage ?? "No matches"}
            </Combobox.Empty>
            <Combobox.List className="max-h-80 overflow-y-auto overscroll-contain p-1">
              {(item: SearchableSelectOption) => (
                <Combobox.Item
                  key={item.value}
                  value={item}
                  className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                >
                  <span className="line-clamp-1 flex-1">{item.label}</span>
                  <Combobox.ItemIndicator>
                    <CheckIcon className="size-4 text-primary" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
