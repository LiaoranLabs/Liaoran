import { Check, Languages, Palette } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";

export function AppearanceCard() {
  const { locale, localeLabels, locales, setLocale, t } = useI18n();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="h-5 w-5 text-primary" />
          {t("settings.appearance")}
        </CardTitle>
      </CardHeader>
      <CardContent className="divide-y divide-border">
        <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
          <div className="min-w-0">
            <div className="text-sm font-medium">{t("settings.theme")}</div>
          </div>
          <ThemeToggle
            showLabel
            triggerVariant="outline"
            triggerSize="default"
            className="min-w-40 justify-between"
          />
        </div>
        <div className="flex items-center justify-between gap-4 py-3 last:pb-0">
          <div className="min-w-0">
            <div className="text-sm font-medium">{t("settings.language")}</div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  aria-label={`${t("settings.language")}: ${localeLabels[locale]}`}
                  className="min-w-40 justify-between"
                />
              }
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Languages className="h-4 w-4 text-muted-foreground" />
                <span className="truncate">{localeLabels[locale]}</span>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuLabel>{t("settings.language")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {locales.map((value) => (
                <DropdownMenuItem key={value} onClick={() => setLocale(value)}>
                  <span className="flex-1">{localeLabels[value]}</span>
                  {locale === value && <Check className="h-4 w-4" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardContent>
    </Card>
  );
}
