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
import { useUsers } from "@/hooks/use-users";
import { api } from "@/api/client";
import type { ProjectMember } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, X } from "lucide-react";

function useProjectMembers(projectId: string) {
  return useQuery({
    queryKey: ["project-members", projectId],
    queryFn: () => api.get<ProjectMember[]>(`/projects/${projectId}/members`),
    enabled: !!projectId,
  });
}

export function MemberList({
  projectId,
  currentRole,
}: {
  projectId: string;
  currentRole: string;
}) {
  const { data: members = [] } = useProjectMembers(projectId);
  const { data: allUsers = [] } = useUsers();
  const queryClient = useQueryClient();

  const addMember = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string }) =>
      api.post(`/projects/${projectId}/members`, { userId, role }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["project-members", projectId],
      }),
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) =>
      api.delete(`/projects/${projectId}/members/${userId}`),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["project-members", projectId],
      }),
  });

  const memberUserIds = new Set(members.map((m) => m.userId));
  const nonMembers = allUsers.filter((u) => !memberUserIds.has(u.id));
  const isAdmin = currentRole === "admin";

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium">Members</h3>
      {members.map((member) => {
        const user = allUsers.find((u) => u.id === member.userId);
        return (
          <div
            key={member.id}
            className="flex items-center justify-between gap-2 text-sm"
          >
            <div className="flex items-center gap-2">
              <Avatar className="h-6 w-6">
                <AvatarFallback className="text-xs">
                  {user?.name?.[0]?.toUpperCase() ?? "?"}
                </AvatarFallback>
              </Avatar>
              <span>{user?.name ?? member.userId}</span>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline">{member.role}</Badge>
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
        <Select
          value=""
          onValueChange={(userId) => {
            addMember.mutate({ userId, role: "editor" });
          }}
        >
          <SelectTrigger className="h-8">
            <UserPlus className="h-3 w-3" />
            <SelectValue placeholder="Add member" />
          </SelectTrigger>
          <SelectContent>
            {nonMembers.map((user) => (
              <SelectItem key={user.id} value={user.id}>
                {user.name} ({user.email})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
