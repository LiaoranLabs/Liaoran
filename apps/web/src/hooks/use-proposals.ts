import { useCallback, useEffect, useState } from "react";
import { api } from "@/api/client";

export interface Proposal {
  id: string;
  projectId: string;
  type: "create" | "update";
  payload: string; // JSON
  sourceTaskId: string | null;
  proposedBy: string;
  status: "pending" | "approved" | "rejected";
  resolvedAt: string | null;
  resolvedBy: string | null;
  reason: string | null;
  resultCardId: string | null;
  createdAt: string;
}

export function useProposals(projectId: string | undefined) {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchProposals = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!projectId) return;
      if (!opts?.silent) setLoading(true);
      try {
        const data = await api.get<Proposal[]>(
          `/projects/${projectId}/proposals?status=pending`
        );
        setProposals(data);
      } catch {
        // silent on poll errors
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    fetchProposals();
    const id = setInterval(() => fetchProposals({ silent: true }), 5000);
    return () => clearInterval(id);
  }, [fetchProposals]);

  const approve = useCallback(
    async (proposalId: string) => {
      if (!projectId) return;
      await api.post(`/projects/${projectId}/proposals/${proposalId}/approve`);
      setProposals((prev) => prev.filter((p) => p.id !== proposalId));
    },
    [projectId]
  );

  const reject = useCallback(
    async (proposalId: string, reason?: string) => {
      if (!projectId) return;
      await api.post(`/projects/${projectId}/proposals/${proposalId}/reject`, {
        reason,
      });
      setProposals((prev) => prev.filter((p) => p.id !== proposalId));
    },
    [projectId]
  );

  return {
    proposals,
    pendingCount: proposals.length,
    loading,
    approve,
    reject,
    refetch: fetchProposals,
  };
}
