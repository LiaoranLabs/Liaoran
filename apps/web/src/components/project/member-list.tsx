import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAddProjectMember, useProjectMembers, useRemoveProjectMember, useUpdateProjectMember } from "@/hooks/use-project-members";
import { useProjectUsers } from "@/hooks/use-users";
import type { ProjectRole } from "@liaoran/shared";
import { UserPlus, X } from "lucide-react";
import { useState } from "react";

export function MemberList({
  projectId,
  currentRole,
}: {
  projectId: string;
  currentRole: string;
}) {
  const { data: members = [] } = useProjectMembers(projectId);
  const { data: allUsers = [] } = useProjectUsers(projectId);
  const addMember = useAddProjectMember(projectId);
  const updateMember = useUpdateProjectMember(projectId);
  const removeMember = useRemoveProjectMember(projectId);
  const [pendingUserId, setPendingUserId] = useState<string>("");
  const [pendingRole, setPendingRole] = useState<ProjectRole>("editor");

  const memberUserIds = new Set(members.map((m) => m.userId));
  const nonMembers = allUsers.filter((u) => !u.isBot && !memberUserIds.has(u.id));
  const isAdmin = currentRole === "admin";

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Members</h3>
        <p className="text-sm text-muted-foreground">
          Manage the human collaborators who can access this project.
        </p>
      </div>
      {members.map((member) => {
        const user = member.user;
        return (
          <div
            key={member.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-3 text-sm"
          >
            <div className="flex items-center gap-2">
              <Avatar className="h-6 w-6">
                <AvatarFallback className="text-xs">
                  {user?.name?.[0]?.toUpperCase() ?? "?"}
                </AvatarFallback>
              </Avatar>
              <div>
                <div className="flex items-center gap-2">
                  <span>{user?.name ?? member.userId}</span>
                </div>
                <p className="text-xs text-muted-foreground">{user?.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin ? (
                <Select
                  value={member.role}
                  onValueChange={(role) =>
                    updateMember.mutate({
                      userId: member.userId,
                      role: role as ProjectRole,
                    })
                  }
                >
                  <SelectTrigger className="h-8 w-[110px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="editor">Editor</SelectItem>
                    <SelectItem value="viewer">Viewer</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Badge variant="outline">{member.role}</Badge>
              )}
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => removeMember.mutate(member.userId)}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {isAdmin && nonMembers.length > 0 && (
        <div className="rounded-lg border border-dashed border-border p-4">
          <div className="mb-3 flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-muted-foreground" />
            <h4 className="text-sm font-medium">Add Team Member</h4>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_140px_auto]">
            <Select value={pendingUserId || undefined} onValueChange={setPendingUserId}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Choose a user" />
              </SelectTrigger>
              <SelectContent>
                {nonMembers.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.name} ({user.email})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={pendingRole}
              onValueChange={(role) => setPendingRole(role as ProjectRole)}
            >
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="editor">Editor</SelectItem>
                <SelectItem value="viewer">Viewer</SelectItem>
              </SelectContent>
            </Select>
            <Button
              className="h-9"
              disabled={!pendingUserId || addMember.isPending}
              onClick={() => {
                addMember.mutate(
                  { userId: pendingUserId, role: pendingRole },
                  {
                    onSuccess: () => {
                      setPendingUserId("");
                      setPendingRole("editor");
                    },
                  }
                );
              }}
            >
              Add
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
