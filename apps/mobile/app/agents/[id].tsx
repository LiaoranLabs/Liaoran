import type { BotConfig } from "@liaoran/shared";
import { useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Cpu,
  Server,
  Tag,
  Wrench,
} from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ModelPickerSheet } from "../../src/components/model-picker-sheet";
import { ProviderPickerSheet } from "../../src/components/provider-picker-sheet";
import { ToolsPickerSheet } from "../../src/components/tools-picker-sheet";
import {
  useAgents,
  useCreateAgent,
  useUpdateAgent,
  usePersonas,
  type Persona,
} from "../../src/lib/use-agents";
import { useAiProviderDefault } from "../../src/lib/use-providers";
import { goToUpgrade, useBillingUsage } from "../../src/lib/use-billing";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { safeBack } from "../../src/lib/navigation";

export default function AgentForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isCreate = id === "new";

  const { data: agents = [] } = useAgents();
  const agent = isCreate ? undefined : agents.find((a) => a.id === id);

  const { data: personas = [] } = usePersonas();
  const { data: aiDefault } = useAiProviderDefault();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const isPending = isCreate ? create.isPending : update.isPending;
  // Custom agents are a paid feature — bounce a free user who reaches the
  // create form (deep link, or before the manage-agents gate resolved).
  const billing = useBillingUsage();
  const customAgentsBlocked =
    isCreate && billing.data?.features.customAgents === false;
  useEffect(() => {
    if (customAgentsBlocked) goToUpgrade({ replace: true });
  }, [customAgentsBlocked]);

  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [provider, setProvider] = useState<string>("");
  const [model, setModel] = useState<string>("");
  // Same toggle web has — when the deploy has AI_PROVIDER, the agent
  // can either inherit it (provider/model = "") or override it.
  const [customizeProvider, setCustomizeProvider] = useState(false);
  const [presetKey, setPresetKey] = useState<string>("");
  const [promptOpen, setPromptOpen] = useState(false);

  const [providerSheetOpen, setProviderSheetOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Initial-hydrate from the loaded agent (edit mode) or a clean slate
  // (create). Wait for aiDefault before deciding the customize-toggle.
  useEffect(() => {
    const cfg = agent?.botConfig;
    setPresetKey("");
    setName(agent?.name ?? "");
    setPersona(cfg?.persona ?? "");
    setSystemPrompt(cfg?.systemPrompt ?? "");
    setTools(cfg?.tools ?? []);
    setProvider(cfg?.provider ?? "");
    setModel(cfg?.model ?? "");
    if (!aiDefault) {
      setCustomizeProvider(true);
    } else if (!cfg?.provider && !cfg?.model) {
      setCustomizeProvider(false);
    } else {
      const matchesDefault =
        cfg.provider === aiDefault.provider && cfg.model === aiDefault.model;
      setCustomizeProvider(!matchesDefault);
    }
    setError(null);
  }, [agent?.id, aiDefault?.provider, aiDefault?.model]);

  const personaLabel = useMemo(() => {
    if (!persona) return "—";
    const match = personas.find((p) => p.key === persona);
    return match?.persona ?? persona;
  }, [persona, personas]);
  const defaultPersonaKeys = useMemo(
    () =>
      new Set([
        "liaoran",
        "developer",
        "manager",
        ...personas.map((p) => p.key),
      ]),
    [personas],
  );
  const isSystemDefaultPersona = defaultPersonaKeys.has(persona);

  function applyPreset(p: Persona) {
    setPresetKey(p.key);
    setName(p.persona);
    setPersona(p.key);
    setSystemPrompt(p.systemPrompt);
    setTools(p.tools);
  }

  function submit() {
    setError(null);
    const trimmedName = name.trim();
    const trimmedPersona = persona.trim();
    if (!trimmedName || !trimmedPersona) {
      setError("Name and persona are required.");
      return;
    }

    // Same logic as web: when the user is on "use server default",
    // clear provider/model so the server's applyProviderFallback drives
    // the binding. Persisting the env defaults explicitly would freeze
    // them — future AI_PROVIDER changes wouldn't apply.
    const providerOut = customizeProvider
      ? (provider || undefined)
      : undefined;
    const modelOut = customizeProvider ? model || undefined : undefined;

    const onError = (err: unknown) =>
      setError(err instanceof Error ? err.message : String(err));
    const onSuccess = () => safeBack("/manage-agents");

    const body = {
      name: trimmedName,
      persona: trimmedPersona,
      provider: providerOut as BotConfig["provider"],
      model: modelOut,
      ...(isSystemDefaultPersona
        ? {}
        : {
            systemPrompt,
            tools,
          }),
    };

    if (isCreate) {
      create.mutate(body, { onSuccess, onError });
    } else if (agent) {
      update.mutate({ agentId: agent.id, ...body }, { onSuccess, onError });
    }
  }

  // Redirecting to upgrade (see the effect above) — render nothing.
  if (customAgentsBlocked) return null;

  if (!isCreate && !agent) {
    return (
      <SafeAreaView className="flex-1 bg-background items-center justify-center">
        <Text className="text-muted-foreground text-sm">Agent not found.</Text>
        <Pressable
          onPress={() => safeBack("/manage-agents")}
          className="mt-4 border border-border rounded-md px-4 py-2"
        >
          <Text className="text-muted-foreground text-sm">Close</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={() => safeBack("/manage-agents")} hitSlop={8}>
            <UiIcon as={ArrowLeft} className="text-muted-foreground" size={22}  />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            {isCreate ? "New agent" : "Edit agent"}
          </Text>
          <Pressable
            onPress={submit}
            disabled={isPending || !name.trim() || !persona.trim()}
            hitSlop={8}
          >
            <Text
              className={
                !isPending && name.trim() && persona.trim()
                  ? "text-primary text-base font-medium"
                  : "text-muted text-base"
              }
            >
              {isPending ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>

        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
          {error && (
            <View className="bg-destructive/10 border border-destructive/40 mx-4 mt-3 rounded-md px-3 py-2">
              <Text className="text-destructive text-sm">{error}</Text>
            </View>
          )}

          {isCreate && personas.length > 0 && (
            <View className="px-4 pt-3">
              <Text className="text-muted-foreground text-xs uppercase tracking-wide mb-2">
                Load preset
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {personas.map((p) => {
                  const active = presetKey === p.key;
                  return (
                    <Pressable
                      key={p.key}
                      onPress={() => applyPreset(p)}
                      className={
                        active
                          ? "rounded-full border border-primary bg-primary/15 px-3 py-1.5 active:opacity-80"
                          : "rounded-full border border-border bg-card px-3 py-1.5 active:bg-muted/20"
                      }
                    >
                      <Text
                        className={
                          active
                            ? "text-primary text-xs font-medium"
                            : "text-foreground text-xs"
                        }
                      >
                        {p.persona}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          <View className="px-4 pt-4">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide mb-1.5">
              Name
            </Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Agent name"
              autoCapitalize="words"
              className="text-foreground bg-muted/10 border border-border rounded-md px-3"
              style={{
                fontSize: 16,
                lineHeight: 20,
                padding: 10,
                textAlignVertical: "center",
                includeFontPadding: false,
              }}
            />
          </View>

          <View className="px-4 pt-4">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide mb-1.5">
              Persona
            </Text>
            <TextInput
              value={persona}
              onChangeText={setPersona}
              placeholder="liaoran"
              autoCapitalize="none"
              autoCorrect={false}
              className="text-foreground bg-muted/10 border border-border rounded-md"
              style={{
                fontSize: 16,
                lineHeight: 20,
                padding: 10,
                textAlignVertical: "center",
                includeFontPadding: false,
              }}
            />
            {personaLabel !== "—" && personaLabel !== persona && (
              <Text className="text-muted-foreground text-xs mt-1">
                Matches preset: {personaLabel}
              </Text>
            )}
          </View>

          {aiDefault && !customizeProvider ? (
            <View className="mx-4 mt-4 rounded-md border border-border bg-muted/10 px-3 py-2 flex-row items-center justify-between">
              <View className="flex-1 min-w-0">
                <Text className="text-foreground text-sm">
                  Using server default
                </Text>
                <Text
                  className="text-muted-foreground text-xs"
                  numberOfLines={1}
                >
                  {aiDefault.provider} · {aiDefault.model}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  setProvider(aiDefault.provider);
                  setModel(aiDefault.model);
                  setCustomizeProvider(true);
                }}
                hitSlop={8}
                className="ml-3 active:opacity-70"
              >
                <Text className="text-primary text-sm font-medium">
                  Customize
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              <Pressable
                onPress={() => setProviderSheetOpen(true)}
                className="flex-row items-center px-4 py-3 mt-2 border-t border-b border-border active:bg-muted/20"
              >
                <UiIcon as={Server} className="text-muted-foreground" size={18}  />
                <Text className="text-muted-foreground text-sm ml-3 w-20">
                  Provider
                </Text>
                <Text
                  className={
                    provider
                      ? "text-foreground text-base flex-1"
                      : "text-muted-foreground text-base flex-1"
                  }
                  numberOfLines={1}
                >
                  {provider || "—"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => provider && setModelSheetOpen(true)}
                disabled={!provider}
                className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
                style={{ opacity: provider ? 1 : 0.5 }}
              >
                <UiIcon as={Cpu} className="text-muted-foreground" size={18}  />
                <Text className="text-muted-foreground text-sm ml-3 w-20">
                  Model
                </Text>
                <Text
                  className={
                    model
                      ? "text-foreground text-base flex-1"
                      : "text-muted-foreground text-base flex-1"
                  }
                  numberOfLines={1}
                >
                  {model || "—"}
                </Text>
              </Pressable>
              {aiDefault && (
                <Pressable
                  onPress={() => {
                    setProvider("");
                    setModel("");
                    setCustomizeProvider(false);
                  }}
                  hitSlop={8}
                  className="px-4 py-2 self-start active:opacity-70"
                >
                  <Text className="text-primary text-xs font-medium">
                    Use server default
                  </Text>
                </Pressable>
              )}
            </>
          )}

          <View className="mx-4 mt-4 overflow-hidden rounded-md border border-border">
            <Pressable
              onPress={() => setPromptOpen((open) => !open)}
              className="flex-row items-center justify-between px-3 py-2 active:bg-muted/20"
            >
              <Text className="text-foreground text-sm font-medium">
                System prompt
              </Text>
              <UiIcon
                as={promptOpen ? ChevronDown : ChevronRight}
                className="text-muted-foreground"
                size={18}
              />
            </Pressable>
            {promptOpen && (
              <View className="border-t border-border p-3">
                <TextInput
                  value={systemPrompt}
                  onChangeText={setSystemPrompt}
                  placeholder="How should this agent behave?"
                  multiline
                  editable={!isSystemDefaultPersona}
                  className="text-foreground bg-muted/10 border border-border rounded-md"
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    padding: 10,
                    minHeight: 140,
                    textAlignVertical: "top",
                    includeFontPadding: false,
                    opacity: isSystemDefaultPersona ? 0.65 : 1,
                  }}
                />
                {isSystemDefaultPersona && (
                  <Text className="text-muted-foreground text-xs mt-2">
                    Prompt and tools for this default persona are managed by the
                    system release.
                  </Text>
                )}
              </View>
            )}
          </View>

          <Pressable
            onPress={() => setToolsSheetOpen(true)}
            className="flex-row items-center px-4 py-3 mt-4 border-t border-b border-border active:bg-muted/20"
          >
            <UiIcon as={Wrench} className="text-muted-foreground" size={18}  />
            <Text className="text-muted-foreground text-sm ml-3 w-20">
              Tools
            </Text>
            <Text
              className={
                tools.length > 0
                  ? "text-foreground text-base flex-1"
                  : "text-muted-foreground text-base flex-1"
              }
              numberOfLines={1}
            >
              {tools.length > 0 ? `${tools.length} selected` : "—"}
            </Text>
          </Pressable>
          {tools.length > 0 && (
            <View className="flex-row flex-wrap gap-1.5 px-4 mt-2">
              {tools.map((t) => (
                <View
                  key={t}
                  className="flex-row items-center gap-1 rounded-full bg-muted/20 px-2 py-0.5"
                >
                  <UiIcon as={Tag} className="text-muted-foreground" size={10}  />
                  <Text className="text-foreground text-xs">{t}</Text>
                </View>
              ))}
            </View>
          )}

          <View className="h-12" />
        </ScrollView>

        <ProviderPickerSheet
          open={providerSheetOpen}
          selectedProvider={provider || null}
          onSelect={(p) => {
            setProvider(p);
            setModel("");
          }}
          onClose={() => setProviderSheetOpen(false)}
        />

        <ModelPickerSheet
          open={modelSheetOpen}
          provider={provider || null}
          selectedModel={model || null}
          onSelect={setModel}
          onClose={() => setModelSheetOpen(false)}
        />

        <ToolsPickerSheet
          open={toolsSheetOpen}
          selectedTools={tools}
          onCommit={setTools}
          onClose={() => setToolsSheetOpen(false)}
          readOnly={isSystemDefaultPersona}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
