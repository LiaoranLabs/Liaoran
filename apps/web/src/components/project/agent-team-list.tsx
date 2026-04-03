import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Agent, useAgents } from "@/hooks/use-agents";
import {
  useAddProjectAgent,
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { Bot, Crown, MessageSquare, UserPlus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";

function formatPersona(persona?: string | null) {
  if (!persona) return "Unknown persona";
  return persona
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function AgentTeamList({
  projectId,
  currentRole,
  pmAgentId,
  onPmChange,
}: {
  projectId: string;
  currentRole: string;
  pmAgentId: string | null;
  onPmChange?: (agentId: string) => void;
}) {
  const { data: assignments = [] } = useProjectAgents(projectId);
  const { data: agents = [] } = useAgents();
  const addProjectAgent = useAddProjectAgent(projectId);
  const removeProjectAgent = useRemoveProjectAgent(projectId);
  const [pendingAgentId, setPendingAgentId] = useState("");

  const isAdmin = currentRole === "admin";
  const assignedAgentIds = useMemo(
    () => new Set(assignments.map((assignment) => assignment.agentId)),
    [assignments]
  );
  const availableAgents = agents.filter((agent) => !assignedAgentIds.has(agent.id));

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">AI Team</h3>
        <p className="text-sm text-muted-foreground">
          Assign a dedicated AI team to this project and pick one agent as the PM.
        </p>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-4">
        <Label htmlFor="project-pm-agent">Project Manager Agent</Label>
        <Select
          value={pmAgentId ?? undefined}
          onValueChange={(agentId) => onPmChange?.(agentId)}
          disabled={!isAdmin || assignments.length === 0}
        >
          <SelectTrigger id="project-pm-agent">
            <SelectValue placeholder="Select the PM agent" />
          </SelectTrigger>
          <SelectContent>
            {assignments.map((assignment) => (
              <SelectItem key={assignment.agentId} value={assignment.agentId}>
                {assignment.agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {assignments.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
          No AI agents assigned yet.
        </div>
      ) : (
        <div className="space-y-3">
          {assignments.map((assignment) => {
            const agent = assignment.agent as Agent;
            const isPm = assignment.agentId === pmAgentId;

            return (
              <div
                key={assignment.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{agent.name}</span>
                      {isPm && (
                        <Badge variant="secondary" className="gap-1">
                          <Crown className="h-3 w-3" />
                          PM
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatPersona(agent.botConfig?.persona)} · {agent.botConfig?.model ?? "No model"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon-sm" asChild>
                    <Link to={`/projects/${projectId}/chat/${assignment.agentId}`}>
                      <MessageSquare className="h-4 w-4" />
                    </Link>
                  </Button>
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={isPm}
                      onClick={() => removeProjectAgent.mutate(assignment.agentId)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isAdmin && availableAgents.length > 0 && (
        <div className="rounded-lg border border-dashed border-border p-4">
          <div className="mb-3 flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-muted-foreground" />
            <h4 className="text-sm font-medium">Add Agent To Project Team</h4>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto]">
            <Select
              value={pendingAgentId || undefined}
              onValueChange={setPendingAgentId}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Choose an AI agent" />
              </SelectTrigger>
              <SelectContent>
                {availableAgents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name} ({agent.botConfig?.model ?? "No model"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              className="h-9"
              disabled={!pendingAgentId || addProjectAgent.isPending}
              onClick={() => {
                addProjectAgent.mutate(
                  { agentId: pendingAgentId },
                  {
                    onSuccess: () => {
                      setPendingAgentId("");
                    },
                  }
                );
              }}
            >
              Add Agent
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
