import { usePathname, useSegments } from "expo-router";
import { getAppTab } from "../auth/route-guard";
import type { TranslationKey } from "@liaoran/shared";
import { ListTodo, Settings, type LucideIcon } from "lucide-react-native";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  Keyboard,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useAndroidBack } from "../hooks/use-android-back";
import { useSettingsPane } from "../hooks/use-settings-pane";
import { trackPage } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { SettingsMenuContext } from "../lib/settings-navigation";
import { TaskWorkspaceContext } from "../lib/task-workspace";
import { SettingsPane } from "./settings-pane";
import { TaskDetail, type TaskDetailHandle } from "./task-detail";
import { Icon } from "./ui/icon";

const SPLIT_MIN_WIDTH = 600;

export function TaskWorkspace({ children }: { children: ReactNode }) {
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const tab = getAppTab(useSegments());
  const [taskId, setTaskId] = useState<string | null>(null);
  const selectedTaskIdRef = useRef<string | null>(null);
  const wide =
    width - insets.left - insets.right >=
    SPLIT_MIN_WIDTH * Math.max(1, fontScale);
  const settings = useSettingsPane(wide);
  const settingsPath = settings.sectionPath;
  const detailRef = useRef<TaskDetailHandle>(null);
  const tabsVisible = tab !== null;
  const settingsVisible = tab === "settings";
  const taskListVisible = tabsVisible && !settingsVisible;
  const split = tabsVisible && wide;
  const settingsOverlay = settingsVisible && !split && settingsPath !== null;

  const screen = settingsVisible
    ? settings.entries.at(-1)?.location.pathname ?? pathname
    : taskListVisible && taskId
      ? `/tasks/${taskId}`
      : pathname;
  useEffect(() => {
    if (screen && screen !== "/") trackPage(screen);
  }, [screen]);

  const closeTask = useCallback(() => {
    selectedTaskIdRef.current = null;
    setTaskId(null);
  }, []);
  const openTask = useCallback((nextId: string) => {
    if (nextId === selectedTaskIdRef.current) return;
    detailRef.current?.save();
    Keyboard.dismiss();
    selectedTaskIdRef.current = nextId;
    setTaskId(nextId);
  }, []);
  const openSettings = settings.open;
  const backSettings = settings.back;
  const navigation = useMemo(() => ({ taskId, openTask }), [taskId, openTask]);
  const settingsMenu = useMemo(
    () => ({ settingsPath, openSettings }),
    [settingsPath, openSettings],
  );

  const saveAndCloseTask = useCallback(() => {
    detailRef.current?.save();
    closeTask();
  }, [closeTask]);
  useAndroidBack(backSettings, settingsVisible && settingsPath !== null);
  useAndroidBack(saveAndCloseTask, split && taskListVisible && taskId !== null);

  return (
    <TaskWorkspaceContext value={navigation}>
      <SettingsMenuContext value={settingsMenu}>
        <SafeAreaView
          className="flex-1 bg-background"
          edges={["left", "right"]}
        >
          <View className="flex-1 flex-row">
            <View className="min-w-0 flex-1">{children}</View>
            <WorkspaceDetails
              split={split}
              settingsOverlay={settingsOverlay}
              settingsVisible={settingsVisible}
              taskListVisible={taskListVisible}
              taskId={taskId}
              detailRef={detailRef}
              closeTask={closeTask}
              settings={settings}
            />
          </View>
        </SafeAreaView>
      </SettingsMenuContext>
    </TaskWorkspaceContext>
  );
}

function WorkspaceDetails({
  split,
  settingsOverlay,
  settingsVisible,
  taskListVisible,
  taskId,
  detailRef,
  closeTask,
  settings,
}: {
  split: boolean;
  settingsOverlay: boolean;
  settingsVisible: boolean;
  taskListVisible: boolean;
  taskId: string | null;
  detailRef: Ref<TaskDetailHandle>;
  closeTask: () => void;
  settings: ReturnType<typeof useSettingsPane>;
}) {
  const settingsPath = settings.sectionPath;
  return (
    <View
      className={split ? "min-w-0 flex-1 border-l border-hairline" : undefined}
      style={
        split
          ? undefined
          : settingsOverlay
            ? StyleSheet.absoluteFill
            : styles.hiddenPane
      }
    >
      <View style={settingsVisible ? styles.hiddenContent : styles.fill}>
        {taskId ? (
          <TaskDetail
            key={taskId}
            ref={detailRef}
            taskId={taskId}
            modal={!split}
            visible={taskListVisible}
            onClose={closeTask}
          />
        ) : split && taskListVisible ? (
          <EmptyPane
            icon={ListTodo}
            title="task.detail.selectTask"
            hint="task.detail.selectTaskHint"
          />
        ) : null}
      </View>
      <View style={settingsVisible ? styles.fill : styles.hiddenContent}>
        {settingsPath ? (
          <SettingsPane
            entries={settings.entries}
            navigationFor={settings.navigationFor}
          />
        ) : split && settingsVisible ? (
          <EmptyPane
            icon={Settings}
            title="settings.selectSection"
            hint="settings.selectSectionHint"
          />
        ) : null}
      </View>
    </View>
  );
}

function EmptyPane({
  icon,
  title,
  hint,
}: {
  icon: LucideIcon;
  title: TranslationKey;
  hint: TranslationKey;
}) {
  const { t } = useI18n();
  return (
    <View className="flex-1 items-center justify-center gap-3 px-6 bg-background">
      <Icon as={icon} className="text-muted-foreground" size={28} />
      <Text className="text-foreground text-lg font-semibold text-center">
        {t(title)}
      </Text>
      <Text className="text-muted-foreground text-sm text-center">
        {t(hint)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hiddenContent: { display: "none" },
  hiddenPane: { width: 0, overflow: "hidden" },
});
