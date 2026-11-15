import { useLocalSearchParams } from "expo-router";
import WorkspaceScreen from "../../../src/screens/workspace";

export default function WorkspaceRoute() {
  const { dir } = useLocalSearchParams<{ dir?: string }>();
  return <WorkspaceScreen dir={dir} />;
}
