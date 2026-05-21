import { Check } from "lucide-react";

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

export function ThemeToggle() {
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
                  variant="ghost"
                  size="icon"
                  aria-label={`Theme: ${activeThemeOption?.label ?? "System"}`}
                  className="gap-2 px-2"
                />
              }
            >
              {Icon ? <Icon data-icon="inline-start" /> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-32">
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
