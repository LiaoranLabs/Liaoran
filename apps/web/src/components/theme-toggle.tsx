import { Check } from "lucide-react";
import type { ComponentProps } from "react";

import { ThemeConsumer } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DEFAULT_THEME,
  THEME_OPTIONS,
  getThemeOption,
} from "@/lib/themes";
import { cn } from "@/lib/utils";

interface ThemeToggleProps {
  align?: "start" | "center" | "end";
  className?: string;
  showLabel?: boolean;
  triggerSize?: ComponentProps<typeof Button>["size"];
  triggerVariant?: ComponentProps<typeof Button>["variant"];
}

export function ThemeToggle({
  align = "end",
  className,
  showLabel = false,
  triggerSize = "icon",
  triggerVariant = "ghost",
}: ThemeToggleProps = {}) {
  return (
    <ThemeConsumer>
      {(theme) => {
        const activeTheme = theme?.activeTheme ?? DEFAULT_THEME;
        const selectedTheme = theme?.selectedTheme ?? DEFAULT_THEME;
        const activeThemeOption = getThemeOption(activeTheme);
        const Icon = activeThemeOption?.icon;

        return (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant={triggerVariant}
                  size={triggerSize}
                  aria-label={`Theme: ${activeThemeOption?.label ?? "Theme"}`}
                  className={cn("gap-2 px-2", className)}
                />
              }
            >
              {Icon ? <Icon data-icon="inline-start" /> : null}
              {showLabel && <span>{activeThemeOption?.label}</span>}
            </DropdownMenuTrigger>
            <DropdownMenuContent align={align} className="w-32">
              {THEME_OPTIONS.map(({ value, label, icon: OptionIcon }) => (
                <DropdownMenuItem
                  key={value}
                  onClick={() => theme?.setSelectedTheme(value)}
                >
                  <OptionIcon data-icon="inline-start" />
                  <span className="flex-1">{label}</span>
                  {selectedTheme === value && <Check data-icon="inline-end" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      }}
    </ThemeConsumer>
  );
}
