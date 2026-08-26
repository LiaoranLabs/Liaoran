import { useMemo } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";

export interface CaptureContext {
  projectId: string | null;
  sectionId: string | null;
  dueDate: Date | null;
}

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}


export function useCaptureContext(): CaptureContext {
  const { pathname } = useLocation();
  const params = useParams<{ projectId?: string }>();
  const [searchParams] = useSearchParams();

  return useMemo(() => {
    const projectId = params.projectId ?? null;
    const sectionRaw = searchParams.get("section");
    const sectionId =
      sectionRaw && sectionRaw !== "unsorted" ? sectionRaw : null;
    const dueDate = pathname === "/today" ? endOfToday() : null;
    return { projectId, sectionId, dueDate };
  }, [pathname, params.projectId, searchParams]);
}
