import { Check, Languages } from "lucide-react";
import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface LanguageToggleProps {
  align?: "start" | "center" | "end";
  className?: string;
  showLabel?: boolean;
  triggerSize?: ComponentProps<typeof Button>["size"];
  triggerVariant?: ComponentProps<typeof Button>["variant"];
}

export function LanguageToggle({
  align = "end",
  className,
  showLabel = false,
  triggerSize = "icon",
  triggerVariant = "ghost",
}: LanguageToggleProps = {}) {
  const { locale, localeLabels, locales, setLocale, t } = useI18n();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={triggerVariant}
            size={triggerSize}
            aria-label={`${t("common.language")}: ${localeLabels[locale]}`}
            className={cn("gap-2 px-2", className)}
          />
        }
      >
        <Languages data-icon="inline-start" />
        {showLabel && <span>{localeLabels[locale]}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-40">
        <DropdownMenuLabel>{t("common.language")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {locales.map((value) => (
          <DropdownMenuItem key={value} onClick={() => setLocale(value)}>
            <span className="flex-1">{localeLabels[value]}</span>
            {locale === value && <Check data-icon="inline-end" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
