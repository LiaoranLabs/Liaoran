import { useQuery } from "@tanstack/react-query";
import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { api } from "@/api/client";
import { useCurrentSpace } from "@/hooks/use-spaces";
import type { AgentSummary } from "@/hooks/use-agents";
import { useProtectedSession } from "@/lib/session-context";
import { useI18n } from "@/lib/i18n";

export interface TaskOwnerMember {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
}

export function useTaskOwnerMembers(fresh = false) {
  const { space, isOrganization } = useCurrentSpace();
  return useQuery({
    queryKey: ["users", "task-owners", space?.id],
    queryFn: ({ signal }) => api.get<TaskOwnerMember[]>("/users", signal),
    enabled: isOrganization,
    staleTime: 10_000,
    refetchOnMount: fresh ? "always" : true,
    refetchOnWindowFocus: true,
  });
}

export function useTaskOwnerLabel(
  assigneeId: string | null | undefined,
  agents: readonly AgentSummary[],
) {
  const { user } = useProtectedSession();
  const { t } = useI18n();
  const members = useTaskOwnerMembers();
  const agent = agents.find(
    (entry) => entry.id === assigneeId && entry.botConfig != null,
  );
  if (agent)
    return {
      label: getAgentDisplayName(agent, t("brand.agentName")),
      isBot: true,
    };
  if (!assigneeId) return { label: t("task.owner.unassigned"), isBot: false };
  const member = members.data?.find((entry) => entry.id === assigneeId);
  const name =
    member?.name ||
    member?.email ||
    (assigneeId === user.id ? user.name || user.email : null) ||
    t("task.owner.membersUnavailable");
  return {
    label:
      assigneeId === user.id
        ? t("task.owner.self").replace("{name}", name)
        : name,
    isBot: false,
  };
}
