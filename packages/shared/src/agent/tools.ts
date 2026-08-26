
export type ToolCategory =
  | "files"
  | "gtd"
  | "skills"
  | "memory"
  | "search"
  | "codemode"
  | "sandbox"
  | "mcp";

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
  category: ToolCategory;
}
