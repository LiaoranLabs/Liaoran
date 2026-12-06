import { SandboxJobsCard } from "@/components/sandbox/sandbox-jobs-card";
import { SandboxCard } from "@/components/settings/sandbox-card";

export default function SandboxPage() {
  return (
    <div className="space-y-4 p-6">
      <SandboxCard />
      <SandboxJobsCard />
    </div>
  );
}
