const AGENT_RUNTIME_PATH =
  /^\/agents\/(?:liaoran-task-agent|user-workspace)(?:\/|$)/;

export function isAgentRuntimePath(pathname: string) {
  return AGENT_RUNTIME_PATH.test(pathname);
}
