import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { router } from "expo-router";
import { ArrowLeft, Bot, ChevronRight, Plus, Trash2 } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon as UiIcon } from "../src/components/ui/icon";
import { UpgradeSheet } from "../src/components/upgrade-sheet";
import {
  useAgents,
  useDeleteAgent,
  type AgentSummary,
} from "../src/lib/use-agents";
import { useI18n } from "../src/lib/i18n";
import { useBillingUsage } from "../src/lib/use-billing";
import { safeBack } from "../src/lib/navigation";

export default function ManageAgents() {
  const { t } = useI18n();
  const { data: agents = [], isLoading } = useAgents();
  const del = useDeleteAgent();
  const billing = useBillingUsage();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // Custom agents are a paid feature — prompt free users to upgrade
  // instead of opening the create form.
  const customAgentsBlocked = billing.data?.features.customAgents === false;
  const handleNewAgent = () => {
    if (customAgentsBlocked) {
      setUpgradeOpen(true);
      return;
    }
    router.push("/agents/new");
  };

  function handleDelete(agent: AgentSummary) {
    const displayName = getAgentDisplayName(agent, t("brand.agentName"));
    Alert.alert(
      "Delete agent?",
      `"${displayName}" will be removed. Running agent tasks will continue to completion.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => del.mutate(agent.id),
        },
      ],
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="relative px-4 pb-2 items-center justify-center border-b border-border">
        <View className="absolute left-2 top-0 bottom-2 justify-center">
          <Pressable
            onPress={() => safeBack("/(tabs)/settings")}
            hitSlop={8}
            className="p-2"
          >
            <UiIcon as={ArrowLeft} className="text-foreground" size={22} />
          </Pressable>
        </View>
        <Text
          className="text-foreground text-2xl font-semibold text-center"
          numberOfLines={1}
        >
          Agents
        </Text>
        <View className="absolute right-2 top-0 bottom-2 justify-center items-end">
          <Pressable
            onPress={handleNewAgent}
            hitSlop={8}
            className="p-2 flex-row items-center"
          >
            <UiIcon as={Plus} className="text-primary" size={20} />
          </Pressable>
        </View>
      </View>

      <ScrollView className="flex-1">
        {isLoading ? (
          <View className="px-4 py-6 items-center">
            <ActivityIndicator />
          </View>
        ) : agents.length === 0 ? (
          <View className="px-4 py-10 items-center">
            <UiIcon as={Bot} className="text-muted-foreground" size={40} />
            <Text className="text-foreground text-base font-medium mt-3">
              No agents yet
            </Text>
            <Text className="text-muted-foreground text-sm mt-1 text-center">
              Tap + to create your first agent.
            </Text>
          </View>
        ) : (
          agents.map((agent) => {
            const cfg = agent.botConfig;
            const displayName = getAgentDisplayName(agent, t("brand.agentName"));
            return (
              <View
                key={agent.id}
                className="flex-row items-center px-4 py-3 border-b border-border"
              >
                <Pressable
                  onPress={() => router.push(`/agents/${agent.id}`)}
                  className="flex-1 flex-row items-center active:opacity-70"
                >
                  <UiIcon as={Bot} className="text-muted-foreground" size={18} />
                  <View className="flex-1 ml-3 min-w-0">
                    <View className="flex-row items-center gap-2">
                      <Text
                        className="text-foreground text-base font-medium"
                        numberOfLines={1}
                      >
                        {displayName}
                      </Text>
                      {cfg?.persona && (
                        <Text className="rounded bg-muted/30 px-1.5 py-0.5 text-xs text-muted-foreground">
                          {cfg.persona}
                        </Text>
                      )}
                    </View>
                  </View>
                  <UiIcon
                    as={ChevronRight}
                    className="text-muted-foreground"
                    size={18}
                  />
                </Pressable>
                <Pressable
                  onPress={() => handleDelete(agent)}
                  hitSlop={8}
                  className="ml-3 p-1"
                  disabled={del.isPending}
                >
                  <UiIcon
                    as={Trash2}
                    className="text-destructive"
                    size={16}
                    style={{ opacity: del.isPending ? 0.5 : 1 }}
                  />
                </Pressable>
              </View>
            );
          })
        )}
      </ScrollView>
      <UpgradeSheet
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        description={t("billing.limit.featureNotInPlan")}
      />
    </SafeAreaView>
  );
}
