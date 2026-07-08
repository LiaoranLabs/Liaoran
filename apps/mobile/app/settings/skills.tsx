/* oxlint-disable react-doctor/rn-prefer-content-inset-adjustment -- SafeAreaView also wraps the fixed header, not only the ScrollView. */
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import { router } from "expo-router";
import {
  ArrowLeft,
  FileText,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react-native";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WORKSPACE_SKILLS_DIR } from "@liaoran/shared/files/workspace-skills";
import {
  getWorkspaceUploadLimitViolation,
  type WorkspaceUploadLimitViolation,
} from "@liaoran/shared/files/workspace-upload";
import { useState } from "react";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { UpgradeSheet } from "../../src/components/upgrade-sheet";
import { useI18n, type TranslateFn } from "../../src/lib/i18n";
import { useBillingUsage } from "../../src/lib/use-billing";
import { safeBack } from "../../src/lib/navigation";
import { useWorkspaceSkills } from "../../src/lib/use-workspace-skills";
import {
  useUploadWorkspaceFiles,
  type WorkspaceUploadAsset,
} from "../../src/lib/use-workspace-files";
import { skillUploadRelativePathFromMarkdown } from "../../src/lib/workspace-skills";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUploadLimitViolation(
  t: TranslateFn,
  violation: WorkspaceUploadLimitViolation,
): string {
  switch (violation.code) {
    case "too_many_files":
      return t("workspace.uploadRejected.tooManyFiles").replace(
        "{max}",
        String(violation.max),
      );
    case "file_too_large":
      return t("workspace.uploadRejected.fileTooLarge")
        .replace("{name}", violation.name)
        .replace("{size}", formatBytes(violation.size))
        .replace("{max}", formatBytes(violation.max));
    case "total_too_large":
      return t("workspace.uploadRejected.totalTooLarge")
        .replace("{size}", formatBytes(violation.size))
        .replace("{max}", formatBytes(violation.max));
    case "path_too_deep":
      return t("workspace.uploadRejected.pathTooDeep")
        .replace("{name}", violation.name)
        .replace("{depth}", String(violation.depth))
        .replace("{max}", String(violation.max));
    case "path_too_long":
      return t("workspace.uploadRejected.pathTooLong")
        .replace("{name}", violation.name)
        .replace("{length}", String(violation.length))
        .replace("{max}", String(violation.max));
  }
}

export default function SkillsSettingsScreen() {
  const { t } = useI18n();
  const skills = useWorkspaceSkills();
  const upload = useUploadWorkspaceFiles();
  const billing = useBillingUsage();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // Skills are a paid feature — prompt free users to upgrade.
  const skillsBlocked = billing.data?.features.skills === false;

  async function handleUploadSkillFile() {
    if (skillsBlocked) {
      setUpgradeOpen(true);
      return;
    }
    try {
      const result = await DocumentPicker.getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
        type: ["text/markdown", "text/plain", "application/octet-stream"],
      });
      if (result.canceled) return;

      const picked = result.assets[0];
      if (!picked) return;

      const markdown = await FileSystem.readAsStringAsync(picked.uri);
      const relativePath = skillUploadRelativePathFromMarkdown(
        markdown,
        picked.name || "SKILL.md",
      );
      const file: WorkspaceUploadAsset = {
        uri: picked.uri,
        name: picked.name || "SKILL.md",
        mimeType: picked.mimeType || "text/markdown",
        size: picked.size,
        relativePath,
      };
      const violation = getWorkspaceUploadLimitViolation([
        {
          name: file.name,
          size: file.size ?? 0,
          relativePath: file.relativePath,
        },
      ]);
      if (violation) {
        Alert.alert(
          t("settings.skills"),
          formatUploadLimitViolation(t, violation),
        );
        return;
      }

      upload.mutate(
        {
          dir: WORKSPACE_SKILLS_DIR,
          files: [file],
          conflict: "overwrite",
        },
        {
          onSuccess: (res) => {
            Alert.alert(
              t("settings.skills"),
              t("settings.skills.uploadSuccess").replace(
                "{count}",
                String(res.written.length),
              ),
            );
          },
          onError: (e) =>
            Alert.alert(
              t("settings.skills"),
              t("settings.skills.uploadFailed").replace(
                "{error}",
                e instanceof Error ? e.message : String(e),
              ),
            ),
        },
      );
    } catch (e) {
      Alert.alert(
        t("settings.skills"),
        t("settings.skills.uploadFailed").replace(
          "{error}",
          e instanceof Error ? e.message : String(e),
        ),
      );
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => safeBack("/(tabs)/settings")} hitSlop={8}>
          <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("settings.skills")}
        </Text>
        <Pressable
          onPress={() => void skills.refetch()}
          disabled={skills.isFetching}
          hitSlop={8}
        >
          {skills.isFetching ? (
            <ActivityIndicator size="small" />
          ) : (
            <UiIcon as={RefreshCw} className="text-muted-foreground" size={20} />
          )}
        </Pressable>
      </View>

      <ScrollView className="flex-1">
        <View className="px-4 pt-5 pb-4">
          <View className="flex-row items-center">
            <View className="size-10 rounded-full bg-primary/10 items-center justify-center">
              <UiIcon as={Sparkles} className="text-primary" size={20} />
            </View>
            <View className="ml-3 flex-1 min-w-0">
              <Text className="text-foreground text-lg font-semibold">
                {t("settings.skills")}
              </Text>
              <Text className="text-muted-foreground text-sm mt-1">
                {t("settings.skillsDescription")}
              </Text>
            </View>
            <View className="ml-3 rounded-full bg-muted px-2.5 py-1">
              <Text className="text-muted-foreground text-xs font-medium">
                {String(skills.data?.length ?? 0)}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => void handleUploadSkillFile()}
            disabled={upload.isPending}
            className="mt-5 min-h-11 flex-row items-center justify-center rounded-md border border-border bg-card px-4 py-2 active:opacity-70"
            style={{ opacity: upload.isPending ? 0.5 : 1 }}
          >
            {upload.isPending ? (
              <ActivityIndicator size="small" />
            ) : (
              <UiIcon as={Upload} className="text-foreground" size={17} />
            )}
            <Text className="text-foreground text-sm font-medium ml-2">
              {t("settings.skills.uploadFile")}
            </Text>
          </Pressable>
        </View>

        <View className="border-t border-border">
          {skills.isLoading ? (
            <View className="px-4 py-6 items-center">
              <ActivityIndicator />
            </View>
          ) : (skills.data?.length ?? 0) === 0 ? (
            <View className="px-4 py-10 items-center">
              <UiIcon
                as={Sparkles}
                className="text-muted-foreground"
                size={36}
              />
              <Text className="text-muted-foreground text-sm mt-3">
                {t("settings.skills.none")}
              </Text>
            </View>
          ) : (
            skills.data?.map((skill) => (
              <Pressable
                key={skill.id}
                onPress={() =>
                  router.push({
                    pathname: "/workspace/file",
                    params: { path: skill.path },
                  })
                }
                className="flex-row items-start px-4 py-3 border-b border-border/60 active:bg-muted/20"
              >
                <UiIcon
                  as={FileText}
                  className="text-muted-foreground mt-0.5"
                  size={18}
                />
                <View className="flex-1 ml-3 min-w-0">
                  <View className="flex-row items-center">
                    <Text
                      className="text-foreground text-base font-medium flex-1"
                      numberOfLines={1}
                    >
                      {skill.name}
                    </Text>
                    <View className="ml-2 rounded-full border border-border px-2 py-0.5">
                      <Text className="text-muted-foreground text-[11px]">
                        {t("settings.skills.installed")}
                      </Text>
                    </View>
                  </View>
                  <Text
                    className="text-muted-foreground text-sm mt-1"
                    numberOfLines={2}
                  >
                    {skill.description}
                  </Text>
                  <Text
                    className="text-muted-foreground text-[11px] mt-2"
                    numberOfLines={1}
                    style={{ fontFamily: "Menlo, Courier New, monospace" }}
                  >
                    {skill.path}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </View>
      </ScrollView>
      <UpgradeSheet
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        description={t("billing.limit.featureNotInPlan")}
      />
    </SafeAreaView>
  );
}
