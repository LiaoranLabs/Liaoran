import { BellRing } from "lucide-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, AppState, Linking, Switch, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import {
  getTaskAlarmStatus,
  requestTaskAlarmPermission,
  type TaskAlarmStatus,
} from "../lib/task-alarms";
import { Icon } from "./ui/icon";

export function TaskAlarmSwitch({
  value, date, onChange,
}: {
  value: boolean;
  date: Date;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<TaskAlarmStatus | null>(null);
  const [pending, setPending] = useState(false);
  const mounted = useRef(false);
  const latestDate = useRef(date);
  useLayoutEffect(() => { latestDate.current = date; }, [date]);
  useEffect(() => {
    mounted.current = true;
    function refresh() {
      void getTaskAlarmStatus().then(
        (next) => { if (mounted.current) setStatus(next); },
        () => { if (mounted.current) setStatus("denied"); },
      );
    }
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => { mounted.current = false; subscription.remove(); };
  }, []);

  async function toggle(enabled: boolean) {
    if (!enabled) { onChange(false); return; }
    if (date.getTime() <= Date.now()) {
      Alert.alert(t("mobile.date.alarm"), t("mobile.date.alarm.future"));
      return;
    }
    setPending(true);
    try {
      const granted = await requestTaskAlarmPermission();
      if (!mounted.current) return;
      if (granted) {
        setStatus("granted");
        if (latestDate.current.getTime() <= Date.now()) {
          Alert.alert(t("mobile.date.alarm"), t("mobile.date.alarm.future"));
          return;
        }
        onChange(true);
      } else {
        setStatus("denied");
        Alert.alert(t("mobile.date.alarm"), t("mobile.date.alarm.permission"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("mobile.date.alarm.settings"), onPress: () => { void Linking.openSettings(); } },
        ]);
      }
    } catch {
      if (mounted.current) Alert.alert(t("mobile.date.alarm.failed"), t("mobile.date.alarm.permission"));
    } finally {
      setPending(false);
    }
  }

  const unavailable = status === "unsupported" || status === "unavailable";
  const hint = status === "unsupported"
    ? t("mobile.date.alarm.unsupported")
    : status === "unavailable"
      ? t("mobile.date.alarm.update")
      : status === "denied"
        ? t("mobile.date.alarm.permission")
        : null;
  return (
    <View className="border-t border-border px-4 py-3">
      <View className="flex-row items-center gap-2">
        <Icon as={BellRing} size={18} className="text-muted-foreground" />
        <Text className="text-foreground text-base flex-1">{t("mobile.date.alarm")}</Text>
        <Switch
          value={value}
          disabled={pending || status == null || (unavailable && !value)}
          onValueChange={(next) => { void toggle(next); }}
          accessibilityLabel={t("mobile.date.alarm")}
        />
      </View>
      {hint && <Text className="text-muted-foreground text-sm mt-1">{hint}</Text>}
    </View>
  );
}
