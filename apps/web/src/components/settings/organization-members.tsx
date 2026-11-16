import { useCurrentSpace } from "@/hooks/use-spaces";
import type {
  OrganizationDetail,
  OrganizationMember,
  SpaceRole,
} from "@liaoran/shared";
import { useState } from "react";
import { personalApi } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";

export function OrganizationMembers({
  detail,
  busy,
  onAction,
}: {
  detail: OrganizationDetail;
  busy: boolean;
  onAction: (action: () => Promise<unknown>, message?: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const base = `/organizations/${encodeURIComponent(detail.organization.id)}`;
  const { canManage } = useCurrentSpace();
  const owner = detail.organization.role === "owner" && canManage;

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    await onAction(async () => {
      await personalApi.post(`${base}/invitations`, {
        email: email.trim(),
        role,
      });
      setEmail("");
    }, t("spaces.inviteSuccess"));
  }

  function updateRole(member: OrganizationMember, role: SpaceRole) {
    if (role === "owner" && !window.confirm(t("spaces.transferConfirm")))
      return;
    void onAction(() =>
      personalApi.patch(
        `${base}/members/${encodeURIComponent(member.userId)}`,
        { role },
      ),
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h3 className="font-medium">{t("spaces.members")}</h3>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {detail.members.map((member) => (
            <li
              key={member.userId}
              className="flex flex-wrap items-center gap-3 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {member.name || member.email}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {member.email}
                </p>
              </div>
              {owner && member.role !== "owner" ? (
                <>
                  <select
                    className="rounded-md border border-input bg-background px-2 py-1 text-sm"
                    value={member.role}
                    disabled={busy}
                    aria-label={`${member.name}: ${t("spaces.role")}`}
                    onChange={(event) =>
                      updateRole(member, event.target.value as SpaceRole)
                    }
                  >
                    <option value="editor">{t("spaces.editor")}</option>
                    <option value="viewer">{t("spaces.viewer")}</option>
                    <option value="owner">
                      {t("spaces.transferOwnership")}
                    </option>
                  </select>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t("spaces.removeConfirm")))
                        void onAction(() =>
                          personalApi.delete(
                            `${base}/members/${encodeURIComponent(member.userId)}`,
                          ),
                        );
                    }}
                  >
                    {t("spaces.remove")}
                  </Button>
                </>
              ) : (
                <span className="text-sm text-muted-foreground">
                  {t(`spaces.${member.role}`)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      {owner ? (
        <form onSubmit={(event) => void invite(event)} className="space-y-3">
          <h3 className="font-medium">{t("spaces.invite")}</h3>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="organization-invite-email">
                {t("spaces.email")}
              </Label>
              <Input
                id="organization-invite-email"
                type="email"
                required
                value={email}
                maxLength={254}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t("spaces.emailPlaceholder")}
                autoComplete="off"
                disabled={busy}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="organization-invite-role">
                {t("spaces.role")}
              </Label>
              <select
                id="organization-invite-role"
                value={role}
                onChange={(event) =>
                  setRole(event.target.value as "editor" | "viewer")
                }
                disabled={busy}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="editor">{t("spaces.editor")}</option>
                <option value="viewer">{t("spaces.viewer")}</option>
              </select>
            </div>
            <Button type="submit" disabled={busy || !email.trim()}>
              {t("spaces.invite")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("spaces.roleDescription")}
          </p>
        </form>
      ) : null}
      {owner && detail.invitations.length ? (
        <div className="space-y-3">
          <h3 className="font-medium">{t("spaces.pendingInvitations")}</h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {detail.invitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex items-center gap-3 p-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate">{invitation.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {t(`spaces.${invitation.role}`)} · {t("spaces.pending")}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void onAction(() =>
                      personalApi.delete(
                        `${base}/invitations/${encodeURIComponent(invitation.id)}`,
                      ),
                    )
                  }
                >
                  {t("spaces.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
