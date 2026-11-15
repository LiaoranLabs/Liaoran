import {
  CONTENT_REPORT_REASONS,
  type ContentReportInput,
} from "@liaoran/shared";
import { Flag } from "lucide-react-native";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { personalApi } from "../api/client";
import { getSpaceSnapshot } from "../stores/space-store";
import { useI18n } from "../lib/i18n";
import { showAlert } from "../lib/alerts";
import { BottomSheet } from "./bottom-sheet";
import { Icon } from "./ui/icon";

function ReportReasons({
  value,
  onChange,
  disabled,
}: {
  value: ContentReportInput["reason"];
  onChange: (value: ContentReportInput["reason"]) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  return (
    <View className="gap-3" accessibilityRole="radiogroup">
      {CONTENT_REPORT_REASONS.map((reason) => (
        <Pressable
          key={reason}
          disabled={disabled}
          onPress={() => onChange(reason)}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === reason }}
          className={`rounded-lg border px-4 py-3 ${value === reason ? "border-primary bg-primary/10" : "border-border"}`}
        >
          <Text className="text-foreground">
            {t(`report.reason.${reason}`)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ReportAiContentButton({
  commentId,
  agentTaskId,
  getContent,
}: Pick<ContentReportInput, "commentId" | "agentTaskId"> & {
  getContent?: () => string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ContentReportInput["reason"]>("harmful");
  const [details, setDetails] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const reportedContent = useRef<string | undefined>(undefined);
  const reportScope = useRef<{
    userId: string | null;
    spaceId: string | undefined;
  } | null>(null);
  async function submit() {
    setPending(true);
    setFailed(false);
    try {
      const scope = reportScope.current;
      if (!scope?.userId || scope.userId !== getSpaceSnapshot().userId)
        throw new Error("The signed-in account has changed");
      await personalApi.post("/account/reports", {
        spaceId: scope.spaceId,
        commentId,
        agentTaskId,
        content: reportedContent.current,
        reason,
        details,
      });
      setOpen(false);
      setDetails("");
      showAlert(t("report.title"), t("report.received"));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Pressable
        accessibilityLabel={t("report.title")}
        accessibilityRole="button"
        onPress={() => {
          const snapshot = getSpaceSnapshot();
          reportScope.current = {
            userId: snapshot.userId,
            spaceId: snapshot.space?.id,
          };
          reportedContent.current = getContent?.().slice(-20_000);
          setOpen(true);
        }}
        hitSlop={8}
        className="min-h-9 flex-row items-center gap-1 px-1"
      >
        <Icon as={Flag} size={14} className="text-muted-foreground" />
        <Text className="text-muted-foreground text-xs">
          {t("report.title")}
        </Text>
      </Pressable>
      <BottomSheet
        open={open}
        onClose={() => {
          if (!pending) setOpen(false);
        }}
      >
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ padding: 20, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text className="text-foreground text-lg font-semibold">
            {t("report.title")}
          </Text>
          <Text className="text-muted-foreground text-sm leading-6">
            {t("report.description")}
          </Text>
          <ReportReasons
            value={reason}
            onChange={setReason}
            disabled={pending}
          />
          <TextInput
            multiline
            maxLength={2000}
            editable={!pending}
            value={details}
            onChangeText={setDetails}
            placeholder={t("report.details")}
            accessibilityLabel={t("report.details")}
            className="min-h-20 rounded-lg border border-border px-4 py-3 text-foreground"
          />
          {failed ? (
            <Text className="text-destructive" accessibilityRole="alert">
              {t("report.failed")}
            </Text>
          ) : null}
          <Pressable
            disabled={pending}
            onPress={() => void submit()}
            className="min-h-12 items-center justify-center rounded-xl bg-primary px-4 py-3"
          >
            {pending ? (
              <ActivityIndicator />
            ) : (
              <Text className="text-primary-foreground font-semibold">
                {t("report.submit")}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </BottomSheet>
    </>
  );
}

export function ReportAiRunButton({
  agentTaskId,
  messages,
}: {
  agentTaskId: string;
  messages: ReadonlyArray<{
    role: string;
    parts: ReadonlyArray<{ type: string; text?: string }>;
  }>;
}) {
  return (
    <ReportAiContentButton
      agentTaskId={agentTaskId}
      getContent={() =>
        messages
          .filter((message) => message.role === "assistant")
          .flatMap((message) =>
            message.parts
              .filter((part) => part.type === "text")
              .map((part) => part.text ?? ""),
          )
          .join("\n")
      }
    />
  );
}
