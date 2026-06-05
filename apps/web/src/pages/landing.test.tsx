import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppThemeProvider } from "@/components/theme-provider";
import { THEME_STORAGE_KEY } from "@/lib/themes";
import LandingPage from "./landing";

const authState = vi.hoisted(() => ({
  value: {
    data: null as null | { user: { id: string; name?: string } },
    isPending: false,
  },
}));

const setLocale = vi.hoisted(() => vi.fn());

const translations: Record<string, string> = {
  "common.language": "语言",
  "brand.displayName": "了然",
  "login.logoAlt": "了然标志",
  "landing.nav.features": "功能",
  "landing.nav.howItWorks": "如何工作",
  "landing.nav.compare": "对比",
  "landing.nav.signIn": "登录",
  "landing.cta.signedOut": "开始使用了然",
  "landing.cta.signedIn": "打开了然",
  "landing.hero.kicker": "以任务系统为上下文的 AI 生活秘书",
  "landing.hero.title": "了然，让生活更简单",
  "landing.hero.subtitle":
    "了然理解你的任务、项目和上下文，帮你看清现状、规划下一步，并逐步连接外部系统完成行动。",
  "landing.hero.secondaryCta": "看看它如何工作",
  "landing.mock.today": "今天",
  "landing.mock.task1": "起草合作提案",
  "landing.mock.task2": "跟进等待中的回复",
  "landing.mock.task3": "复核装修预算",
  "landing.mock.task4": "准备明天的规划会议",
  "landing.mock.planTitle": "了然的计划",
  "landing.mock.planIntro": "基于逾期事项、项目顺序和日历压力：",
  "landing.mock.planStep1": "上午先保护提案写作时间。",
  "landing.mock.planStep2": "把等待回复的事项集中处理。",
  "landing.mock.planStep3": "用搜索拉取最近的会议记录。",
  "landing.mock.toolStatus": "MCP action 就绪 · 可搜索上下文",
  "landing.flow.capture.title": "Capture",
  "landing.flow.capture.body":
    "任务、想法、承诺和杂事先进入一个可信入口，不急着分类。",
  "landing.flow.understand.title": "Understand",
  "landing.flow.understand.body":
    "了然读取状态、项目、日期、上下文、历史和相关笔记，让系统真的理解你的处境。",
  "landing.flow.plan.title": "Plan",
  "landing.flow.plan.body":
    "了然从你已有的工作负荷里提出下一步计划，而不是从空白提示词开始。",
  "landing.flow.act.title": "Act",
  "landing.flow.act.body":
    "MCP、搜索和外部 action 会把其他系统接入同一个规划循环。",
  "landing.features.kicker": "功能",
  "landing.features.title": "从你的真实承诺出发的生活秘书",
  "landing.features.subtitle":
    "了然不是放在任务系统旁边的第二大脑。任务系统本身就是它工作的上下文。",
  "landing.features.context.title": "任务上下文就是记忆",
  "landing.features.context.body":
    "任务、项目、截止日期、上下文和历史记录，都会成为了然可以推理的工作上下文。",
  "landing.features.planning.title": "从现实里制定计划",
  "landing.features.planning.body":
    "问下一步做什么，得到的是结合优先级、搁置事项、阻塞和今天安排的计划。",
  "landing.features.tools.title": "连接外部工具",
  "landing.features.tools.body":
    "搜索和 MCP 连接让了然可以触达应用之外，同时继续以任务列表作为事实来源。",
  "landing.features.control.title": "决定权在你手里",
  "landing.features.control.body":
    "了然可以建议、规划和准备行动，但接受什么、运行什么，都由你决定。",
  "landing.compare.kicker": "对比",
  "landing.compare.title": "不是又一个清单，也不是又一个笔记工具",
  "landing.compare.body":
    "优秀的效率工具已经很多。了然补的是缺失的那一层：一个理解任务上下文，并帮助你决定下一步的生活秘书。",
  "landing.compare.listApps": "Todoist 和 Things 是优秀的清单与任务工具。",
  "landing.compare.gtdApps": "OmniFocus 和 Nirvana 是结构化的 GTD 工具。",
  "landing.compare.notesApps":
    "Amplenote、Notion 和 Obsidian 是强大的笔记与知识系统。",
  "landing.compare.liaoran":
    "了然从你的真实承诺出发，制定计划，并通过工具连接外部系统。",
  "landing.finalCta.title": "从那些正在占用你注意力的事开始。",
  "landing.finalCta.body":
    "先捕获脑子里的事，让了然理解整个系统，再进入一个可信的下一步计划。",
};

vi.mock("@/lib/auth", () => ({
  useSession: () => authState.value,
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    locale: "zh-CN",
    locales: ["en", "zh-CN"],
    localeLabels: { en: "English", "zh-CN": "简体中文" },
    setLocale,
    t: (key: string) => translations[key] ?? key,
  }),
}));

function renderLanding() {
  return render(
    <AppThemeProvider>
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    </AppThemeProvider>,
  );
}

describe("LandingPage", () => {
  beforeEach(() => {
    authState.value = { data: null, isPending: false };
    setLocale.mockClear();
    window.localStorage.clear();
  });

  it("renders the public homepage for signed-out visitors", () => {
    const { container } = renderLanding();

    expect(
      screen.getByRole("heading", { name: "了然，让生活更简单" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("landing-page")).toHaveClass(
      "h-screen",
      "overflow-y-auto",
    );
    expect(container.firstChild).toBe(screen.getByTestId("landing-page"));
    expect(screen.getByRole("img", { name: "了然标志" })).toHaveAttribute(
      "src",
      "/logo.svg",
    );
    expect(screen.getByText("Capture")).toBeInTheDocument();
    expect(screen.getByText("Understand")).toBeInTheDocument();
    expect(screen.getByText("Plan")).toBeInTheDocument();
    expect(screen.getByText("Act")).toBeInTheDocument();

    const ctas = screen.getAllByRole("link", { name: /开始使用了然/ });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const cta of ctas) {
      expect(cta).toHaveAttribute("href", "/login");
    }
    expect(screen.getByRole("link", { name: "登录" })).toHaveAttribute(
      "href",
      "/login",
    );
  });

  it("points homepage CTAs to Today for signed-in users", () => {
    authState.value = {
      data: { user: { id: "user-1", name: "Z" } },
      isPending: false,
    };

    renderLanding();

    const ctas = screen.getAllByRole("link", { name: /打开了然/ });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const cta of ctas) {
      expect(cta).toHaveAttribute("href", "/today");
    }
  });

  it("names requested competitors without mentioning Mind Like Water", () => {
    renderLanding();

    for (const name of [
      "Todoist",
      "Things",
      "OmniFocus",
      "Nirvana",
      "Amplenote",
      "Notion",
      "Obsidian",
    ]) {
      expect(screen.getByText(new RegExp(name))).toBeInTheDocument();
    }

    expect(screen.queryByText(/Mind Like Water/)).toBeNull();
  });

  it("lets visitors switch language from the landing header", async () => {
    renderLanding();

    fireEvent.click(screen.getByRole("button", { name: "语言: 简体中文" }));
    fireEvent.click(await screen.findByText("English"));

    expect(setLocale).toHaveBeenCalledWith("en");
  });

  it("lets visitors switch theme from the landing header", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "midnight");

    renderLanding();

    fireEvent.click(screen.getByRole("button", { name: "Theme: Midnight" }));
    fireEvent.click(await screen.findByText("Sepia"));

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("sepia");
  });
});
