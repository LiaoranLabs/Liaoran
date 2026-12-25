import { casual, zh, type ParsingResult, type Refiner } from "chrono-node";
import type { LabelKind, TaskPriority } from "../schemas/index";
import {
  endOfDay,
  formatLocalDate,
  formatLocalDateTime,
} from "../util/date.ts";
import { parseChronoDates } from "./resolve-schedule-text.ts";

export type ParsedTokenKind =
  "date" | "label" | "context" | "project" | "priority" | "recurrence";

export interface ParsedToken {
  kind: ParsedTokenKind;
  text: string;
  start: number;

  end: number;

  display: string;
}

export type RecurrenceRule = "daily" | "weekly" | "monthly" | "yearly";

export interface ParsedTaskInput {
  title: string;
  dueDate: Date | null;
  priority: TaskPriority | null;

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

const ZH_RECURRENCE_RE =
  /每\s*(工作日|[日天]|周[一二三四五六日天]?|星期[一二三四五六日天]?|礼拜[一二三四五六日天]?|月|年)/;

function classifyEnRecurrence(unit: string): RecurrenceRule {
  if (unit === "weekday" || unit.startsWith("day")) return "daily";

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
  const en = EN_RECURRENCE_RE.exec(input);
  const zh = HAN_RE.test(input) ? ZH_RECURRENCE_RE.exec(input) : null;
  const candidates: { m: RegExpExecArray; rule: RecurrenceRule }[] = [];
  if (en)
    candidates.push({ m: en, rule: classifyEnRecurrence(en[1].toLowerCase()) });
  if (zh) candidates.push({ m: zh, rule: classifyZhRecurrence(zh[1]) });
  if (candidates.length === 0) return null;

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

  return endOfDay(anchor);
}

function findPriority(input: string): Match | null {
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

const NAME_CLASS = "[\\w\\p{Script=Han}-]+";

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
    start: info.plusIndex,
    end: info.plusIndex + 1,
    token: {
      kind: "project",
      text: `+${info.name}`,
      start: info.plusIndex,
      end: info.nameEnd,
      display: info.name,
    },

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

  re: RegExp | null;
}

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

const DATE_LEAD_WORDS = "by|due|on|at";
const DATE_LEAD_RE = new RegExp(`(\\s+|^)(${DATE_LEAD_WORDS})\\s+$`, "i");
const DATE_PREFIX_RE = new RegExp(`^(?:${DATE_LEAD_WORDS}|from)\\s+`, "i");
const ZH_CALENDAR_RE =
  /[年月日天周週]|星期|[礼禮]拜|[今明昨前后後聽尋琴][早朝晚]/;
const ZH_DAY_MARKERS = new Set(["日", "号", "號"]);
const PROJECT_PLACEHOLDER = "\uFFFC";

function trimDateMatch(result: ParsingResult) {
  const text = result.text.replace(/^[\s,，]+|[\s,，]+$/g, "");
  result.index += result.text.indexOf(text);
  result.text = text;
}

const taskParsers = { en: casual.clone(), zh: zh.casual.clone() };
taskParsers.zh.refiners.unshift({
  refine(context, results) {
    for (const result of results) {
      if (!result.start.isOnlyDate()) continue;
      trimDateMatch(result);
      const next = context.text.charAt(result.index + result.text.length);
      if (
        ZH_DAY_MARKERS.has(next) &&
        result.start.isCertain("day") &&
        result.text.includes("月") &&
        !ZH_DAY_MARKERS.has(result.text.slice(-1))
      ) {
        result.text += next;
      }
    }
    return results.sort((a, b) => a.index - b.index);
  },
});

const selectTaskDates: Refiner = {
  refine(context, results) {
    for (const result of results) trimDateMatch(result);
    const dates = results.filter(
      ({ text, index }) => text && context.text.startsWith(text, index),
    );
    if (dates.length < 2) return dates;
    const calendarDates = dates.filter(({ text, start }) =>
      CJK_ONLY.test(text) ? ZH_CALENDAR_RE.test(text) : !start.isOnlyTime(),
    );
    if (calendarDates.length) return calendarDates;
    return [dates.find(({ start }) => start.isCertain("hour")) ?? dates[0]];
  },
};
taskParsers.en.refiners.push(selectTaskDates);
taskParsers.zh.refiners.push(selectTaskDates);

function parseTaskDates(input: string, refDate: Date) {
  const boundary = HAN_RE.test(input.charAt(0)) ? " " : "";
  const dates = parseChronoDates(boundary + input, refDate, taskParsers);
  return dates.map(({ index, text, start, end }) => ({
    index: index - boundary.length,
    text,
    start,
    end,
  }));
}

type ParsedDate = ReturnType<typeof parseTaskDates>[number];

function findDate(
  input: string,
  refDate: Date,
  dates: ParsedDate[],
): Match | null {
  const all = [...dates].sort((a, b) => b.text.length - a.text.length);

  let picked: { r: (typeof all)[number]; date: Date; hasTime: boolean } | null =
    null;
  for (const candidate of all) {
    const candidateHasTime = candidate.start.isCertain("hour");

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
      display: formatDateDisplay(date, hasExplicitTime),
    },
    apply: (out) => {
      out.dueDate = date;
    },
  };
}

function formatDateDisplay(d: Date, hasTime: boolean): string {
  return hasTime ? formatLocalDateTime(d) : formatLocalDate(d);
}

function formatDateTitle(result: ParsedDate): string {
  const prefix = DATE_PREFIX_RE.exec(result.text)?.[0] ?? "";
  const start = formatDateDisplay(
    result.start.date(),
    result.start.isCertain("hour"),
  );
  const end = result.end
    ? ` – ${formatDateDisplay(result.end.date(), result.end.isCertain("hour"))}`
    : "";
  return `${prefix}${start}${end}`;
}

function replaceSpans(
  input: string,
  spans: { start: number; end: number; replacement?: string }[],
): string {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  let out = "";
  let cursor = 0;
  for (const { start, end, replacement = "" } of sorted) {
    if (start < cursor || start >= end) continue;
    out += input.slice(cursor, start) + replacement;
    cursor = end;
  }
  return (out + input.slice(cursor)).replace(/\s+/g, " ").trim();
}

export interface ParseTaskInputOptions {
  refDate?: Date;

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

  if (projectMarkers.length === 0) {
    const fuzzy = findProjectFuzzy(input, knownProjects, matches);
    if (fuzzy) matches.push(fuzzy);
  }

  const inputForDate = matches.reduce((text, { token }) => {
    const { start, end, kind } = token;
    const mask = kind === "project" ? PROJECT_PLACEHOLDER : " ";
    return text.slice(0, start) + mask.repeat(end - start) + text.slice(end);
  }, input);
  const dates = parseTaskDates(inputForDate, refDate);
  const date = findDate(inputForDate, refDate, dates);
  if (date) matches.push(date);

  matches.sort((a, b) => a.start - b.start);
  for (const m of matches) {
    m.apply(out);
    out.tokens.push(m.token);
  }

  if (out.recurrence && !out.dueDate && recurrence) {
    out.dueDate = recurrenceAnchorDate(recurrence, refDate);
  }
  out.title = replaceSpans(input, [
    ...matches.filter((m) => m.token.kind !== "date"),
    ...dates.map((result) => ({
      start: result.index,
      end: result.index + result.text.length,
      replacement: formatDateTitle(result),
    })),
  ]);
  return out;
}
