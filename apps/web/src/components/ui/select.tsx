import { Select as SelectPrimitive } from "@base-ui-components/react/select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

type SelectRootProps<Value, Multiple extends boolean | undefined> = React.ComponentProps<
  typeof SelectPrimitive.Root<Value, Multiple>
>;

type CollectedItem = { value: unknown; label: React.ReactNode };

const SelectItemsContext = React.createContext<readonly CollectedItem[]>([]);

function collectItemsFromChildren(
  children: React.ReactNode,
  into: CollectedItem[],
) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === SelectItem) {
      const props = child.props as {
        value?: unknown;
        children?: React.ReactNode;
      };
      if (props.value !== undefined) {
        into.push({ value: props.value, label: props.children });
      }
      return;
    }
    const inner = (child.props as { children?: React.ReactNode }).children;
    if (inner !== undefined) collectItemsFromChildren(inner, into);
  });
}

function Select<Value = string, Multiple extends boolean | undefined = false>({
  onValueChange,
  items: itemsProp,
  children,
  ...props
}: Omit<SelectRootProps<Value, Multiple>, "onValueChange"> & {
  onValueChange?: (value: Value) => void;
}) {
  const items = React.useMemo<readonly CollectedItem[]>(() => {
    if (Array.isArray(itemsProp)) return itemsProp as readonly CollectedItem[];
    if (itemsProp && typeof itemsProp === "object") {
      return Object.entries(itemsProp as Record<string, React.ReactNode>).map(
        ([value, label]) => ({ value, label }),
      );
    }
    const collected: CollectedItem[] = [];
    collectItemsFromChildren(children, collected);
    return collected;
  }, [children, itemsProp]);

  return (
    <SelectItemsContext.Provider value={items}>
      <SelectPrimitive.Root
        items={items.length > 0 ? (items as readonly { value: any; label: React.ReactNode }[]) : undefined}
        onValueChange={(value) => {
          if (value != null) onValueChange?.(value as Value);
        }}
        {...props}
      >
        {children}
      </SelectPrimitive.Root>
    </SelectItemsContext.Provider>
  );
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({
  placeholder,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectPrimitive.Value>, "children"> & {
  placeholder?: React.ReactNode;
  children?:
    | React.ReactNode
    | ((value: unknown) => React.ReactNode);
}) {
  const items = React.useContext(SelectItemsContext);
  return (
    <SelectPrimitive.Value data-slot="select-value" {...props}>
      {children ??
        ((value) => {
          if (value === null || value === undefined || value === "") {
            return placeholder;
          }
          const match = items.find((item) => item.value === value);
          return match?.label ?? (value as React.ReactNode);
        })}
    </SelectPrimitive.Value>
  );
}

function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-9 w-full items-center justify-between gap-2 rounded-md bg-white/[0.04] px-3 py-2 text-sm outline-none ring-ring/10 transition-[background-color,box-shadow] hover:bg-white/[0.06] focus:ring-[3px] focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground data-[popup-open]:bg-white/[0.06] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={<ChevronDownIcon className="size-4 opacity-50" />}
      />
    </SelectPrimitive.Trigger>
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownArrow>
  );
}

type SelectContentProps = React.ComponentProps<typeof SelectPrimitive.Popup> &
  Pick<
    React.ComponentProps<typeof SelectPrimitive.Positioner>,
    "side" | "sideOffset" | "align" | "alignOffset" | "alignItemWithTrigger"
  >;

function SelectContent({
  className,
  children,
  side,
  sideOffset = 4,
  align,
  alignOffset,
  alignItemWithTrigger,
  ...props
}: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            "relative z-50 max-h-[min(var(--available-height),24rem)] min-w-[var(--anchor-width)] overflow-hidden rounded-md bg-popover text-popover-foreground shadow-lg shadow-black/40 ring-1 ring-black/40 transition-[opacity,transform] duration-100 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0",
            className,
          )}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List className="p-1">
            {children}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.GroupLabel>) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-2 py-1.5 text-sm font-medium", className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
