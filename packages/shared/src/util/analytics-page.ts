const pages = Object.entries({
  "/": "Home",
  "/download": "Download",
  "/login": "Login",
  "/inbox": "Inbox",
  "/today": "Today",
  "/calendar": "Calendar",
  "/tasks": "Tasks",
  "/tasks/:id": "Task details",
  "/capture": "Capture",
  "/filters": "Filters",
  "/filters/:filterKey": "Filter details",
  "/labels/:labelName": "Label details",
  "/agent/:agentId": "Agent",
  "/agents/tasks/:agentTaskId/terminal": "Agent terminal",
  "/projects": "Projects",
  "/projects/:projectId": "Project details",
  "/projects/:projectId/settings": "Project settings",
  "/manage-projects": "Manage projects",
  "/workspace": "Workspace",
  "/workspace/file": "Workspace file",
  "/settings": "Settings",
  "/settings/profile": "Profile",
  "/settings/spaces": "Spaces",
  "/settings/organizations": "Organizations",
  "/settings/theme": "Theme",
  "/settings/language": "Language",
  "/settings/delete-account": "Delete account",
  "/settings/mcp": "MCP",
  "/settings/skills": "Skills",
  "/settings/sandbox": "Sandbox",
  "/settings/sandbox/terminal": "Sandbox terminal",
  "/settings/billing": "Billing",
  "/settings/billing/usage": "Billing usage",
  "/backoffice": "Backoffice",
  "/backoffice/reports": "Backoffice reports",
  "/backoffice/users/:userId": "Backoffice user",
}).map(([path, name]) => ({
  pattern: new RegExp(`^${path.replace(/:\w+/g, "[^/]+")}$`, "i"),
  page: { path, name },
}));

export function createPageTracker(
  report: (page: { path: string; name: string }) => void,
) {
  let previous: string | undefined;
  return (pathname: string) => {
    const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
    if (previous === path) return;
    previous = path;
    const match = pages.find(({ pattern }) => pattern.test(path));
    if (match) report(match.page);
  };
}
