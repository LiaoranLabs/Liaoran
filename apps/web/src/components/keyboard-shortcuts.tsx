import { Keyboard } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  APP_SHORTCUTS,
  type AppShortcut,
  type ShortcutCombo,
} from "@/components/layout/app-shell.shortcuts";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

function isMacPlatform() {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform);
}

function modifierLabel(modifier: Extract<ShortcutCombo, { kind: "chord" }>["modifier"]) {
  return isMacPlatform() ? "⌘" : "Ctrl";
}

function keyLabel(key: string, mode: "single" | "chord" = "chord") {
  if (key === " ") return "Space";
  if (mode === "single") return key;
  return key.length === 1 ? key.toUpperCase() : key;
}

function Keycap({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border/80 bg-muted/40 px-1.5 text-[11px] font-medium leading-none text-muted-foreground shadow-inner">
      {children}
    </kbd>
  );
}

export function ShortcutKeyCombo({
  combo,
  compact = false,
  className,
}: {
  combo: ShortcutCombo;
  compact?: boolean;
  className?: string;
}) {
  if (combo.kind === "key") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/70 p-0.5",
          compact && "scale-[0.92]",
          className,
        )}
      >
        <Keycap>{keyLabel(combo.key, "single")}</Keycap>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/70 p-0.5",
        compact && "scale-[0.92]",
        className,
      )}
    >
      <Keycap>{modifierLabel(combo.modifier)}</Keycap>
      <Keycap>{keyLabel(combo.key, "chord")}</Keycap>
    </span>
  );
}

export function ShortcutHint({
  shortcutId,
  comboIndex = 0,
  className,
}: {
  shortcutId: AppShortcut["id"];
  comboIndex?: number;
  className?: string;
}) {
  const shortcut = APP_SHORTCUTS.find((item) => item.id === shortcutId);
  const combo = shortcut?.combos[comboIndex] ?? shortcut?.combos[0];

  if (!combo) return null;

  return <ShortcutKeyCombo combo={combo} compact className={className} />;
}

function ShortcutGroup({
  title,
  shortcuts,
}: {
  title: string;
  shortcuts: AppShortcut[];
}) {
  const { t } = useI18n();

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
        <span className="h-px flex-1 bg-border/70" />
        {title}
        <span className="h-px flex-1 bg-border/70" />
      </h3>
      <div className="divide-y divide-border/50 overflow-hidden rounded-lg border border-border/70 bg-background/45">
        {shortcuts.map((shortcut) => (
          <div
            key={shortcut.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5"
          >
            <span className="truncate text-sm text-foreground">
              {t(shortcut.labelKey)}
            </span>
            <span className="flex items-center gap-1.5">
              {shortcut.combos.map((combo, index) => (
                <ShortcutKeyCombo
                  key={
                    combo.kind === "chord"
                      ? `${combo.modifier}-${combo.key}`
                      : combo.key
                  }
                  combo={combo}
                  compact={index > 0}
                />
              ))}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function KeyboardShortcutsDialog() {
  const open = useUiStore((state) => state.shortcutsOpen);
  const openShortcuts = useUiStore((state) => state.openShortcuts);
  const closeShortcuts = useUiStore((state) => state.closeShortcuts);
  const { t } = useI18n();
  const primary = APP_SHORTCUTS.filter((item) => item.category === "primary");
  const navigate = APP_SHORTCUTS.filter((item) => item.category === "navigate");

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) =>
        nextOpen ? openShortcuts() : closeShortcuts()
      }
    >
      <DialogContent className="max-w-[calc(100%-2rem)] overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border bg-card/40 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary">
              <Keyboard className="size-4" />
            </span>
            <div>
              <DialogTitle>{t("shortcuts.title")}</DialogTitle>
              <DialogDescription className="mt-1">
                {t("shortcuts.subtitle")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="grid gap-5 p-5 sm:grid-cols-2">
          <ShortcutGroup title={t("shortcuts.group.primary")} shortcuts={primary} />
          <ShortcutGroup
            title={t("shortcuts.group.navigate")}
            shortcuts={navigate}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
