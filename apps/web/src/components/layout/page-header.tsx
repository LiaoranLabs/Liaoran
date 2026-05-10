import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { ChevronRight, Pencil } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { isImeComposing } from "@/lib/keyboard";

interface Breadcrumb {
  label: string;
  to: string;
}

interface PageHeaderProps {
  /** Breadcrumb trail before the current page title */
  breadcrumbs?: Breadcrumb[];
  /** Current page title — double-click to rename */
  title: string;
  /** Called when title is renamed */
  onRename?: (newName: string) => void;
  /** Label shown after the title (e.g. "Board", "Project") */
  badge?: string;
  /** Extra content in the right area */
  actions?: ReactNode;
}

export function PageHeader({
  breadcrumbs,
  title,
  onRename,
  badge,
  actions,
}: PageHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);

  function startEditing() {
    if (!onRename) return;
    setName(title);
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }

  function commitRename() {
    if (!editing) return;
    const trimmed = name.trim();
    if (trimmed && trimmed !== title && onRename) {
      onRename(trimmed);
    }
    setEditing(false);
  }

  return (
    <div className="flex items-center gap-2 border-b border-border px-6 py-3">
      {breadcrumbs?.map((crumb, i) => (
        <span key={crumb.to} className="flex items-center gap-2">
          {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
          <Link
            to={crumb.to}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            {crumb.label}
          </Link>
        </span>
      ))}
      {breadcrumbs && breadcrumbs.length > 0 && (
        <ChevronRight className="h-3 w-3 text-muted-foreground" />
      )}

      {editing ? (
        <Input
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") setEditing(false);
          }}
          className="h-7 w-48 text-sm font-[510]"
        />
      ) : (
        <h2
          className={`group flex items-center gap-1.5 text-sm font-[510] ${onRename ? "cursor-pointer" : ""}`}
          onDoubleClick={startEditing}
          title={onRename ? "Double-click to rename" : undefined}
        >
          {title}
          {onRename && (
            <Pencil className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          )}
        </h2>
      )}

      {badge && (
        <>
          <Separator orientation="vertical" className="mx-2 h-4" />
          <span className="text-xs text-muted-foreground">{badge}</span>
        </>
      )}

      {actions && (
        <div className="ml-auto flex items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
