import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useProposals, type Proposal } from "@/hooks/use-proposals";
import { Check, X, Bell, Plus, Pencil } from "lucide-react";

function relativeTime(timestamp: string): string {
  const diff = Date.now() - new Date(timestamp).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function proposalSummary(proposal: Proposal): string {
  try {
    const p = JSON.parse(proposal.payload);
    if (proposal.type === "create") {
      return p.name ?? "Untitled card";
    }
    const fields = Object.keys(p).filter((k) => k !== "cardId" && k !== "comment");
    if (fields.length === 0) return "Comment only";
    return `Update ${fields.join(", ")}`;
  } catch {
    return proposal.type;
  }
}

function ProposalRow({
  proposal,
  onApprove,
  onReject,
}: {
  proposal: Proposal;
  onApprove: (id: string) => Promise<void>;
  onReject: (id: string) => Promise<void>;
}) {
  const [acting, setActing] = useState(false);

  async function handleApprove() {
    setActing(true);
    try {
      await onApprove(proposal.id);
    } finally {
      setActing(false);
    }
  }

  async function handleReject() {
    setActing(true);
    try {
      await onReject(proposal.id);
    } finally {
      setActing(false);
    }
  }

  return (
    <div className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          {proposal.type === "create" ? (
            <Badge variant="default" className="text-xs">
              <Plus className="mr-1 h-3 w-3" />
              Create
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-xs">
              <Pencil className="mr-1 h-3 w-3" />
              Update
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">
            {relativeTime(proposal.createdAt)}
          </span>
        </div>
        <p className="mt-1 text-sm truncate">{proposalSummary(proposal)}</p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <Button
          size="icon-xs"
          variant="ghost"
          className="text-green-500 hover:text-green-400 hover:bg-green-500/10"
          onClick={handleApprove}
          disabled={acting}
          title="Approve"
        >
          <Check className="h-4 w-4" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          className="text-destructive hover:text-destructive hover:bg-destructive/10"
          onClick={handleReject}
          disabled={acting}
          title="Reject"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function ProposalInbox({ projectId }: { projectId: string }) {
  const { proposals, pendingCount, approve, reject } = useProposals(projectId);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="relative">
          <Bell className="h-4 w-4" />
          {pendingCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
              {pendingCount > 9 ? "9+" : pendingCount}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Agent Proposals</DialogTitle>
        </DialogHeader>
        {proposals.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No pending proposals.
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto -mx-6">
            {proposals.map((p) => (
              <ProposalRow
                key={p.id}
                proposal={p}
                onApprove={approve}
                onReject={reject}
              />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
