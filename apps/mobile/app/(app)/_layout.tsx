import { Redirect, Stack } from "expo-router";
import { Fragment, lazy, Suspense } from "react";
import { AuthProgress } from "../../src/auth/auth-progress";
import { ROOT_LOGIN_ROUTE } from "../../src/auth/route-guard";
import { useAppAuthStatus } from "../../src/auth/use-app-auth-status";
import { RuntimeLoadingOverlay } from "../../src/components/runtime-loading-overlay";
import { TaskWorkspace } from "../../src/components/task-workspace";
import { useSpaceEpoch } from "../../src/stores/space-store";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";
import type { Theme } from "../../src/styles/themes/colors";

const AppRuntimeShell = lazy(() => import("../../src/offline/offline-shell"));
const SHEET_CORNER_RADIUS = 24;

export default function AppLayout() {
  return (
    <ThemeConsumer>
      {(context) =>
        context ? <ThemedAppLayout theme={context.theme} /> : null
      }
    </ThemeConsumer>
  );
}

function ThemedAppLayout({ theme }: { theme: Theme }) {
  const status = useAppAuthStatus();
  const epoch = useSpaceEpoch();
  const bg = theme.colors.background;
  if (status === "checking") return <AuthProgress />;
  if (status === "signed-out") return <Redirect href={ROOT_LOGIN_ROUTE} />;
  return (
    <Fragment key={epoch}>
      <TaskWorkspace>
        <Stack
          screenOptions={{
            headerShown: false,
            statusBarStyle: theme.statusBarStyle,
            contentStyle: { backgroundColor: bg },
          }}
        >
          <Stack.Screen name="tasks/[id]" options={{ animation: "none" }} />
          <Stack.Screen
            name="capture"
            options={{
              presentation: "formSheet",
              sheetAllowedDetents: [0.55, 1.0],
              sheetGrabberVisible: true,
              sheetCornerRadius: SHEET_CORNER_RADIUS,
              sheetExpandsWhenScrolledToEdge: true,
            }}
          />
        </Stack>
      </TaskWorkspace>
      <Suspense fallback={<RuntimeLoadingOverlay />}>
        <AppRuntimeShell />
      </Suspense>
    </Fragment>
  );
}
