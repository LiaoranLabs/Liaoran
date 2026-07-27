import * as chrono from "chrono-node";
import type { LabelKind, TaskPriority } from "../schemas/index";
import { endOfDay, formatLocalDate, formatLocalDateTime } from "../util/date.ts";

/**
 * Todoist-style natural-language quick-add parser.
 *
 * Convention:
 *   #name  → label
 *   @name  → context (a GTD-style "@home", "@phone")
 *   p1..p4 → priority (1 = urgent)
 *   every <unit>|<weekday> → recurrence
 *   plus a date phrase parsed by chrono (en + zh).
 *
 * Tokens carry the matched span so the input UI can render them as
 * chips. Order of tokens is positional; the title is the input with
 * every matched span removed and whitespace collapsed.
 */

export type ParsedTokenKind =
  | "date"
  | "label"
  | "context"
  | "project"
  | "priority"
  | "recurrence";

export interface ParsedToken {
  kind: ParsedTokenKind;
  text: string;
  start: number;
  /** Exclusive end offset. */
  end: number;
  /** Human label for the chip, e.g. "2026-05-20 15:00" or "Urgent". */
  display: string;
}

export type RecurrenceRule = "daily" | "weekly" | "monthly" | "yearly";

export interface ParsedTaskInput {
  title: string;
  dueDate: Date | null;
  priority: TaskPriority | null;
  /** Raw name after `+` — caller resolves to a project id. */
  projectName: string | null;
  labelNames: string[];
  contextNames: string[];
  recurrence: RecurrenceRule | null;
  tokens: ParsedToken[];
}

interface Match {
  start: number;
  end: number;
  token: ParsedToken;
  apply: (out: ParsedTaskInput) => void;
}

const PRIORITY_BY_DIGIT: Record<string, TaskPriority> = {
  "1": "urgent",
  "2": "high",
  "3": "medium",
  "4": "low",
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const RECURRENCE_LABELS: Record<RecurrenceRule, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

const HAN_RE = /\p{Script=Han}/u;

const EN_RECURRENCE_RE =
  /\bevery\s+(day|daily|weekday|week|weekly|month|monthly|year|yearly|annually|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

// Matches:
//   每天 / 每日 → daily
//   每周 / 每星期 / 每周X / 每星期X → weekly
//   每月 → monthly
//   每年 → yearly
// where X ∈ 一二三四五六日天.
// `每 工作日|日|天|周X|星期X|礼拜X|月|年` — capture group exposes the
// unit so `classifyZhRecurrence` can switch on it directly.
const ZH_RECURRENCE_RE =
  /每\s*(工作日|[日天]|周[一二三四五六日天]?|星期[一二三四五六日天]?|礼拜[一二三四五六日天]?|月|年)/;

function classifyEnRecurrence(unit: string): RecurrenceRule {
  if (unit === "weekday" || unit.startsWith("day")) return "daily";
  // Month / year first — otherwise "month" matches the "mon" weekday prefix.
  if (unit.startsWith("month")) return "monthly";
  if (unit.startsWith("year") || unit.startsWith("annual")) return "yearly";
  return "weekly";
}

function classifyZhRecurrence(unit: string): RecurrenceRule {
  if (unit === "工作日" || unit === "日" || unit === "天") return "daily";
  if (unit === "月") return "monthly";
  if (unit === "年") return "yearly";
  return "weekly";
}

function findRecurrence(input: string): Match | null {
  // Skip the ZH regex when there's no Han at all — it can never match.
  const en = EN_RECURRENCE_RE.exec(input);
  const zh = HAN_RE.test(input) ? ZH_RECURRENCE_RE.exec(input) : null;
  const candidates: { m: RegExpExecArray; rule: RecurrenceRule }[] = [];
  if (en) candidates.push({ m: en, rule: classifyEnRecurrence(en[1].toLowerCase()) });
  if (zh) candidates.push({ m: zh, rule: classifyZhRecurrence(zh[1]) });
  if (candidates.length === 0) return null;
  // Earlier match wins so the title strips correctly.
  candidates.sort((a, b) => a.m.index - b.m.index);
  const { m, rule } = candidates[0];
  return {
    start: m.index,
    end: m.index + m[0].length,
    token: {
      kind: "recurrence",
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      display: RECURRENCE_LABELS[rule],
    },
    apply: (out) => {
      out.recurrence = rule;
    },
  };
}

const EN_WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const ZH_WEEKDAY_INDEX: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

function recurrenceAnchorDate(match: Match, refDate: Date): Date {
  const text = match.token.text.toLowerCase();
  const enWeekday = Object.entries(EN_WEEKDAY_INDEX).find(([name]) =>
    text.includes(name),
  )?.[1];
  const zhWeekday = /(?:周|星期|礼拜)([一二三四五六日天])/.exec(text)?.[1];
  const targetDay =
    enWeekday ?? (zhWeekday ? ZH_WEEKDAY_INDEX[zhWeekday] : undefined);

  const anchor = new Date(refDate);
  if (targetDay !== undefined) {
    anchor.setDate(anchor.getDate() + ((targetDay - anchor.getDay() + 7) % 7));
  }
  // End-of-day is the app's canonical date-only sentinel. Date pickers and
  // task metadata render it as a calendar date without a visible time.
  return endOfDay(anchor);
}

function findPriority(input: string): Match | null {
  // p1..p4, word-delimited. Whitespace OR start-of-string OR a CJK
  // boundary character so "购买牛奶p1" works the same as "buy milk p1".
  const re = /(^|[\s\p{Script=Han}])p([1-4])\b/iu;
  const m = re.exec(input);
  if (!m) return null;
  const prefix = m[1] ?? "";
  const start = m.index + prefix.length;
  const end = start + 2;
  const value = PRIORITY_BY_DIGIT[m[2]];
  return {
    start,
    end,
    token: {
      kind: "priority",
      text: input.slice(start, end),
      start,
      end,
      display: PRIORITY_LABELS[value],
    },
    apply: (out) => {
      out.priority = value;
    },
  };
}

// #label / @context — names may contain ASCII word chars, hyphens,
// and CJK. Anchored on a non-name boundary so "abc#foo" doesn't trip.
const NAME_CLASS = "[\\w\\p{Script=Han}-]+";

// Hoisted regex literals so the parser doesn't recompile per keystroke.
const LABEL_RE = /(^|[^\w\p{Script=Han}-])#([\w\p{Script=Han}-]+)/gu;
const CONTEXT_RE = /(^|[^\w\p{Script=Han}-])@([\w\p{Script=Han}-]+)/gu;

function findTagged(
  input: string,
  prefix: "#" | "@",
  kind: LabelKind,
  field: "labelNames" | "contextNames",
): Match[] {
  const re = prefix === "#" ? LABEL_RE : CONTEXT_RE;
  re.lastIndex = 0;
  const matches: Match[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const lead = m[1] ?? "";
    const name = m[2];
    const start = m.index + lead.length;
    const end = start + 1 + name.length;
    matches.push({
      start,
      end,
      token: {
        kind,
        text: `${prefix}${name}`,
        start,
        end,
        display: name,
      },
      apply: (out) => {
        const target = out[field];
        if (!target.includes(name)) target.push(name);
      },
    });
  }
  return matches;
}

// +ProjectName — last match wins (Todoist convention). Every `+` is
// stripped from the title; the names themselves stay so the prose
// reads naturally, but only the final `+name` sets the project.
const PROJECT_RE = new RegExp(
  `(^|[^\\w\\p{Script=Han}-])\\+(${NAME_CLASS})`,
  "gu",
);

function findProjects(input: string): Match[] {
  const matches: {
    plusIndex: number;
    nameEnd: number;
    name: string;
  }[] = [];
  let m: RegExpExecArray | null;
  PROJECT_RE.lastIndex = 0;
  while ((m = PROJECT_RE.exec(input)) !== null) {
    const lead = m[1] ?? "";
    const plusIndex = m.index + lead.length;
    matches.push({
      plusIndex,
      nameEnd: plusIndex + 1 + m[2].length,
      name: m[2],
    });
  }
  if (matches.length === 0) return [];
  const lastIdx = matches.length - 1;
  return matches.map((info, i) => ({
    // Strip span covers only the `+` so the name remains in the title.
    start: info.plusIndex,
    end: info.plusIndex + 1,
    token: {
      kind: "project",
      text: `+${info.name}`,
      start: info.plusIndex,
      end: info.nameEnd,
      display: info.name,
    },
    // Only the final marker sets the project name (Todoist convention).
    apply:
      i === lastIdx
        ? (out) => {
            out.projectName = info.name;
          }
        : () => {},
  }));
}

const REGEX_META = /[.*+?^${}()|[\]\\]/g;
const CJK_ONLY = /^[\p{Script=Han}]+$/u;

interface PreparedFuzzyName {
  name: string;
  cjkOnly: boolean;
  /** Pre-compiled regex for ASCII names. `null` for CJK-only (substring path). */
  re: RegExp | null;
}

// Sorting + regex compilation is the dominant per-keystroke cost when
// the workspace has many projects; cache by the names-array reference
// so we only pay it on actual workspace changes.
const fuzzyCache = new WeakMap<readonly string[], PreparedFuzzyName[]>();

function prepareFuzzyNames(knownNames: readonly string[]): PreparedFuzzyName[] {
  const cached = fuzzyCache.get(knownNames);
  if (cached) return cached;
  const prepared = [...knownNames]
    .filter((n) => n.length > 0)
    .sort((a, b) => b.length - a.length)
    .map<PreparedFuzzyName>((name) => {
      const cjkOnly = CJK_ONLY.test(name);
      return {
        name,
        cjkOnly,
        re: cjkOnly
          ? null
          : new RegExp(
              `(?<![\\w\\p{Script=Han}-])${name.replace(REGEX_META, "\\$&")}(?![\\w\\p{Script=Han}-])`,
              "iu",
            ),
      };
    });
  fuzzyCache.set(knownNames, prepared);
  return prepared;
}

/** Scan for any known project name; longest match wins. ASCII matches
 *  require word boundaries; CJK-only names match as substrings (Chinese
 *  has no word separators). Empty strip span — title stays intact. */
function findProjectFuzzy(
  input: string,
  knownNames: readonly string[],
  excludeSpans: { start: number; end: number }[],
): Match | null {
  if (knownNames.length === 0) return null;
  for (const { name, cjkOnly, re } of prepareFuzzyNames(knownNames)) {
    let idx = -1;
    if (cjkOnly) {
      idx = input.indexOf(name);
    } else if (re) {
      const m = re.exec(input);
      if (m) idx = m.index;
      re.lastIndex = 0;
    }
    if (idx < 0) continue;
    const end = idx + name.length;
    // Skip the match if it overlaps a `+marker` span we already claimed.
    const conflicts = excludeSpans.some(
      (s) => !(end <= s.start || idx >= s.end),
    );
    if (conflicts) continue;
    return {
      start: idx,
      end: idx,
      token: {
        kind: "project",
        text: input.slice(idx, end),
        start: idx,
        end,
        display: name,
      },
      apply: (out) => {
        out.projectName = name;
      },
    };
  }
  return null;
}

// Prepositions that often precede a date phrase. Extending the span
// over them keeps "by", "due", "on", "at" out of the title.
const DATE_LEAD_RE = /(\s+|^)(by|due|on|at)\s+$/i;

function findDate(input: string, refDate: Date): Match | null {
  // chrono.parse rebuilds an internal NFA on each call; skipping the
  // offscreen locale saves work on every keystroke. Fall back to the
  // other locale if the primary returns nothing, so mixed inputs
  // still match (e.g. "Meet 明天" or "买牛奶 friday").
  const hasHan = HAN_RE.test(input);
  const opts = { forwardDate: true };
  const primary = hasHan
    ? chrono.zh.parse(input, refDate, opts)
    : chrono.parse(input, refDate, opts);
  const fallback =
    primary.length === 0
      ? hasHan
        ? chrono.parse(input, refDate, opts)
        : chrono.zh.parse(input, refDate, opts)
      : [];
  const all = [...primary, ...fallback];
  if (all.length === 0) return null;
  all.sort((a, b) => b.text.length - a.text.length);
  // Resolve each candidate and drop the ones already in the past
  // (forwardDate only nudges AMBIGUOUS phrases forward — explicit past
  // references like "yesterday"/"上周五" still resolve behind refDate).
  // A past due auto-attached to a new task is never what the user
  // meant; leave the phrase as plain title text instead. Date-only
  // phrases resolve to end-of-day first, so "today" stays valid all day.
  let picked: { r: (typeof all)[number]; date: Date; hasTime: boolean } | null =
    null;
  for (const candidate of all) {
    const candidateHasTime = candidate.start.isCertain("hour");
    // Date-only canonical shape: the shared end-of-day sentinel (matches
    // the picker chips). A local-midnight shape is indistinguishable from
    // a deliberately picked 00:00 — and on the server the UTC-midnight
    // check ate every 08:00 UTC+8 reminder.
    const candidateDate = candidateHasTime
      ? candidate.start.date()
      : endOfDay(candidate.start.date());
    if (candidateDate.getTime() <= refDate.getTime()) continue;
    picked = { r: candidate, date: candidateDate, hasTime: candidateHasTime };
    break;
  }
  if (!picked) return null;
  const { r, date, hasTime: hasExplicitTime } = picked;
  let start = r.index;
  const end = r.index + r.text.length;
  const lead = DATE_LEAD_RE.exec(input.slice(0, start));
  if (lead) start = lead.index + lead[1].length;
  return {
    start,
    end,
    token: {
      kind: "date",
      text: input.slice(start, end),
      start,
      end,
      display: formatDateDisplay(date, refDate, hasExplicitTime),
    },
    apply: (out) => {
      out.dueDate = date;
    },
  };
}

function formatDateDisplay(d: Date, ref: Date, hasTime: boolean): string {
  void ref;
  return hasTime ? formatLocalDateTime(d) : formatLocalDate(d);
}

function stripSpans(
  input: string,
  spans: { start: number; end: number }[],
): string {
  const sorted = [...spans].sort((a, b) => b.start - a.start);
  let out = input;
  for (const s of sorted) {
    out = `${out.slice(0, s.start)}${out.slice(s.end)}`;
  }
  return out.replace(/\s+/g, " ").trim();
}

export interface ParseTaskInputOptions {
  /** Reference date for chrono (defaults to `new Date()`). */
  refDate?: Date;
  /** Project names available in the current workspace. When provided,
   *  the parser scans the title for any of these names (longest match
   *  wins) and sets `projectName` even without an explicit `+marker`.
   *  Explicit markers always take precedence. */
  knownProjects?: readonly string[];
}

export function parseTaskInput(
  input: string,
  options: ParseTaskInputOptions = {},
): ParsedTaskInput {
  const refDate = options.refDate ?? new Date();
  const knownProjects = options.knownProjects ?? [];

  const out: ParsedTaskInput = {
    title: "",
    dueDate: null,
    priority: null,
    projectName: null,
    labelNames: [],
    contextNames: [],
    recurrence: null,
    tokens: [],
  };

  const matches: Match[] = [];
  const recurrence = findRecurrence(input);
  if (recurrence) matches.push(recurrence);
  const priority = findPriority(input);
  if (priority) matches.push(priority);
  const projectMarkers = findProjects(input);
  matches.push(...projectMarkers);
  matches.push(...findTagged(input, "#", "label", "labelNames"));
  matches.push(...findTagged(input, "@", "context", "contextNames"));
  // Fuzzy fallback — only when no explicit +marker claimed the project, and
  // skipping any name that sits inside a span already claimed by
  // recurrence/priority/#label/@context so e.g. "review #work item" can't
  // fuzzy-pick the "Work" project out of the label text.
  if (projectMarkers.length === 0) {
    const fuzzy = findProjectFuzzy(input, knownProjects, matches);
    if (fuzzy) matches.push(fuzzy);
  }
  // Mask the recurrence span before running chrono so "every monday"
  // or "每周一" doesn't double-claim as a date.
  const inputForDate = recurrence
    ? `${input.slice(0, recurrence.start)}${" ".repeat(
        recurrence.end - recurrence.start,
      )}${input.slice(recurrence.end)}`
    : input;
  const date = findDate(inputForDate, refDate);
  if (date) matches.push(date);

  matches.sort((a, b) => a.start - b.start);
  for (const m of matches) {
    m.apply(out);
    out.tokens.push(m.token);
  }
  // A recurrence needs an initial due date to anchor the series. Natural
  // language such as "每天吃饭" / "eat every day" only contains a repeat
  // phrase, so chrono intentionally finds no separate date after the
  // recurrence span is masked. Use today (date-only) as the first occurrence
  // unless the input also supplied an explicit date.
  if (out.recurrence && !out.dueDate && recurrence) {
    out.dueDate = recurrenceAnchorDate(recurrence, refDate);
  }
  out.title = stripSpans(
    input,
    matches.filter((m) => m.token.kind !== "date"),
  );
  return out;
}
