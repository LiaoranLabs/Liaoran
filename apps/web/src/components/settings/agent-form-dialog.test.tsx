import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentFormDialog } from "./agent-form-dialog";

const createMutate = vi.fn();
const updateMutate = vi.fn();

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/components/agent/provider-model-selector", () => ({
  ProviderModelSelector: () => <div data-testid="provider-model-selector" />,
}));

vi.mock("@/hooks/use-personas", () => ({
  usePersonas: () => ({
    data: [
      {
        key: "liaoran",
        persona: "Liaoran",
        systemPrompt: "system default prompt",
        tools: ["tasks_list"],
      },
    ],
  }),
}));

vi.mock("@/hooks/use-providers", () => ({
  useAiProviderDefault: () => ({ data: null }),
}));

vi.mock("@/hooks/use-agents", () => ({
  useAvailableTools: () => ({
    data: [
      {
        name: "tasks_list",
        description: "List tasks",
        category: "gtd",
        isReadOnly: true,
      },
      {
        name: "write",
        description: "Write files",
        category: "files",
        isReadOnly: false,
      },
    ],
  }),
  useCreateAgent: () => ({ mutate: createMutate, isPending: false }),
  useUpdateAgent: () => ({ mutate: updateMutate, isPending: false }),
}));

function renderDialog(props: Partial<ComponentProps<typeof AgentFormDialog>> = {}) {
  return render(
    <AgentFormDialog
      open
      onOpenChange={vi.fn()}
      mode="create"
      {...props}
    />,
  );
}

describe("AgentFormDialog default persona ownership", () => {
  beforeEach(() => {
    createMutate.mockReset();
    updateMutate.mockReset();
  });

  it("folds prompt and exposes tools through a single expandable selector", () => {
    renderDialog({
      mode: "edit",
      agent: {
        id: "agent-1",
        name: "Researcher",
        botConfig: {
          persona: "custom-researcher",
          systemPrompt: "custom prompt",
          tools: ["write"],
        },
      },
    });

    expect(
      screen.queryByLabelText("settings.agent.systemPrompt"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Write files")).not.toBeInTheDocument();

    const toolsSelector = screen.getByRole("button", {
      name: /toolSelect.toolsSelected/,
    });
    expect(toolsSelector).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByText("toolSelect.tools"),
    ).toBeInTheDocument();

    const promptSection = screen.getByRole("button", {
      name: "settings.agent.systemPrompt",
    });
    expect(promptSection).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(promptSection);
    fireEvent.click(toolsSelector);

    expect(
      screen.getByLabelText("settings.agent.systemPrompt"),
    ).toBeInTheDocument();
    expect(screen.getByText("Write files")).toBeInTheDocument();
    expect(promptSection).toHaveAttribute("aria-expanded", "true");
    expect(toolsSelector).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(promptSection);
    fireEvent.click(toolsSelector);

    expect(
      screen.queryByLabelText("settings.agent.systemPrompt"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Write files")).not.toBeInTheDocument();
  });

  it("keeps default persona prompt and tools read-only and omits them from create payload", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Liaoran" }));
    fireEvent.click(
      screen.getByRole("button", { name: "settings.agent.systemPrompt" }),
    );
    const toolsSelector = screen.getByRole("button", {
      name: /toolSelect.toolsSelected/,
    });

    expect(screen.getByLabelText("settings.agent.systemPrompt")).toBeDisabled();
    expect(
      screen.getByText("settings.agent.defaultPersonaManaged"),
    ).toBeInTheDocument();
    expect(toolsSelector).not.toBeDisabled();

    fireEvent.click(toolsSelector);

    expect(screen.getByText("List tasks")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Write files/ }));
    expect(
      screen.getByRole("button", { name: /1 toolSelect.toolsSelected/ }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "settings.agent.create" }),
    );

    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Liaoran",
        persona: "liaoran",
      }),
      expect.any(Object),
    );
    expect(createMutate.mock.calls[0]?.[0]).not.toHaveProperty("systemPrompt");
    expect(createMutate.mock.calls[0]?.[0]).not.toHaveProperty("tools");
  });

  it("keeps custom persona prompt and tools editable and submits them on update", () => {
    renderDialog({
      mode: "edit",
      agent: {
        id: "agent-1",
        name: "Researcher",
        botConfig: {
          persona: "custom-researcher",
          systemPrompt: "custom prompt",
          tools: ["write"],
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "settings.agent.systemPrompt" }),
    );

    const prompt = screen.getByLabelText("settings.agent.systemPrompt");
    expect(prompt).not.toBeDisabled();
    fireEvent.change(prompt, { target: { value: "edited custom prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    expect(updateMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        persona: "custom-researcher",
        systemPrompt: "edited custom prompt",
        tools: ["write"],
      }),
      expect.any(Object),
    );
  });
});
