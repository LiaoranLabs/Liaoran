import {
  USER_DISPLAY_NAME_MAX_LENGTH,
  validateUserDisplayName,
} from "@liaoran/shared";
import { User } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUpdateUserProfile } from "@/hooks/use-users";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";

export function ProfileNameField() {
  const { user } = useProtectedSession();
  const { t } = useI18n();
  const inputId = useId();
  const mutation = useUpdateUserProfile();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const displayName = user.name?.trim() || t("brand.displayName");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (draft === null || mutation.isPending) return;
    const validated = validateUserDisplayName(draft);
    if (validated.error) {
      setError(t(validated.error));
      return;
    }
    setError(null);
    try {
      const profile = await mutation.mutateAsync({ name: validated.name });
      if (!profile) return;
      setDraft(null);
      toast.success(t("profile.nameSaved"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("profile.nameSaveFailed"),
      );
    }
  }

  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <User className="size-4" />
      </div>
      {draft === null ? (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">
              {t("profile.name")}
            </p>
            <p className="break-words text-sm font-medium text-foreground">
              {displayName}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("profile.editName")}
            onClick={() => {
              setError(null);
              setDraft(user.name ?? "");
            }}
          >
            {t("common.edit")}
          </Button>
        </div>
      ) : (
        <form
          className="min-w-0 flex-1 space-y-2"
          onSubmit={(event) => void save(event)}
        >
          <Label htmlFor={inputId}>{t("profile.name")}</Label>
          <Input
            id={inputId}
            name="name"
            autoComplete="name"
            value={draft}
            maxLength={USER_DISPLAY_NAME_MAX_LENGTH}
            placeholder={t("profile.namePlaceholder")}
            disabled={mutation.isPending}
            aria-invalid={Boolean(error)}
            aria-describedby={`${inputId}-help${error ? ` ${inputId}-error` : ""}`}
            onChange={(event) => {
              setDraft(event.target.value);
              setError(null);
            }}
          />
          <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
            {t("profile.nameHelp")}
          </p>
          {error ? (
            <p
              id={`${inputId}-error`}
              role="alert"
              className="text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={
                mutation.isPending || draft.trim() === (user.name ?? "").trim()
              }
            >
              {t(mutation.isPending ? "common.saving" : "common.save")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
