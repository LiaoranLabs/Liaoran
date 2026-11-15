import { useLocalSearchParams } from "expo-router";
import WorkspaceFileScreen from "../../../src/screens/workspace-file";

export default function WorkspaceFileRoute() {
  const { path } = useLocalSearchParams<{ path: string }>();
  return <WorkspaceFileScreen path={path ?? ""} />;
}
