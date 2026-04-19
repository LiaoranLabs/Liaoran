import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chooseDirectory, hasDesktopDirectoryPicker } from "@/lib/desktop";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useState } from "react";

interface Props {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

export function WorkspacePathField({ id, value, onChange, className }: Props) {
  const { t } = useI18n();
  const [pickerError, setPickerError] = useState<string | null>(null);
  const canBrowse = hasDesktopDirectoryPicker();

  async function handleBrowse() {
    try {
      setPickerError(null);
      const picked = await chooseDirectory({
        title: t("projectSettings.workspacePickerTitle"),
        defaultPath: value.trim() || undefined,
      });
      if (picked) onChange(picked);
    } catch (err) {
      console.error("Failed to choose workspace folder", err);
      setPickerError(t("projectSettings.workspacePickerError"));
    }
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={id}>{t("sidebar.workspacePath")}</Label>
      <div className={canBrowse ? "flex gap-2" : ""}>
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            canBrowse
              ? t("projectSettings.workspacePathPlaceholderDesktop")
              : t("projectSettings.workspacePathPlaceholderManual")
          }
          className="font-mono text-sm"
        />
        {canBrowse && (
          <Button type="button" variant="outline" onClick={handleBrowse}>
            {t("projectSettings.browse")}
          </Button>
        )}
      </div>
      {pickerError && (
        <p className="text-xs text-destructive">{pickerError}</p>
      )}
    </div>
  );
}
