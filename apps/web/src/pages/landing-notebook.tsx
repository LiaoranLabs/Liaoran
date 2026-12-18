import { demoTasks } from "@liaoran/shared/locales/landing";
import { ArrowRight, Check, Undo2 } from "lucide-react";
import { useState } from "react";
import { LogoMark } from "@/components/logo-mark";
import { useI18n } from "@/lib/i18n";
import "./landing-notebook.css";

const today = Object.values(demoTasks);
const followUps = [
  { label: "landing.demo.prototype", time: null },
  { label: "landing.demo.feedback", time: null },
  { label: "landing.demo.review", time: null },
] as const;

const starOutline =
  "M603.11 0 559.12 256.52 745.49 438.19 487.93 475.61 372.74 709 257.56 475.61 0 438.19 186.37 256.52 142.38 0 372.74 121.11Z";

function AssistantStar() {
  return (
    <span className="notebook-star" aria-hidden="true">
      <LogoMark />
      <svg
        viewBox="0 0 745.49 709"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={starOutline}
          pathLength="1"
          stroke="#ffb813"
          strokeWidth="34"
        />
        <circle r="48" fill="#ffbc18">
          <animateMotion path={starOutline} dur="1.6s" fill="freeze" />
        </circle>
      </svg>
    </span>
  );
}

function Sketch({ meeting }: { meeting: boolean }) {
  return (
    <div className="notebook-sketch" aria-hidden="true">
      <svg
        viewBox="0 0 120 112"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {meeting ? (
          <>
            <g transform="rotate(-14 60 56)">
              <path fill="#8ec9ff" d="M31 25h57q6 0 6 7v61H31Z" />
              <path fill="#fffdf0" d="M25 19h63v69H25Z" />
              <path d="M38 12v13m18-13v13m18-13v13M53 42h23M53 58h21M53 74h14" />
              <path d="m34 40 4 5 8-9m-12 20 4 5 8-9" stroke="#08755f" />
              <circle cx="39" cy="74" r="4" />
            </g>
            <path
              d="M14 53v10m-5-5h10m80 19 5 5m-1-14 8 2M96 9q1 12 10 13-9 1-10 13-1-12-10-13 9-1 10-13Z"
              fill="#fffdf0"
            />
          </>
        ) : (
          <>
            <path
              d="M33 38c20-9 45-8 56-3 13 7-17 15-37 14-19-1-33-6-19-11Z"
              fill="#fff8db"
            />
            <path
              d="M30 45c4 26 7 40 31 39 23-1 28-20 31-45-3 8-49 16-64 3Z"
              fill="#fff9df"
            />
            <path d="M92 47c24-10 21 18-5 19M90 54c13-8 11 3-2 6" />
            <path
              d="M36 44c11-7 36-10 47-4-11 7-36 9-47 4Z"
              fill="currentColor"
            />
            <path d="M37 78c-38 9 5 21 38 14 12-2 30-10 9-16M47 29c7-8-10-11-2-20m16 17c8-6-9-11-1-21M74 25c5-6-6-9-2-14" />
            <path d="M48 61v2m18-3v2m-12 6q5 5 9-1" />
            <path d="M12 51v11m-5-6 10-1m82-37v9m-4-4 8-1" strokeWidth="2.8" />
          </>
        )}
      </svg>
    </div>
  );
}

export function LandingNotebook() {
  const { t } = useI18n();
  const [meeting, setMeeting] = useState(false);
  const [done, setDone] = useState<Record<string, boolean>>({
    [demoTasks.markets.label]: true,
  });
  const tasks = meeting ? followUps : today;
  const title = t(meeting ? "landing.demo.followUps" : "common.today");
  const count = tasks.filter(({ label }) => done[label]).length;
  const Action = meeting ? Undo2 : ArrowRight;

  function toggleTask(label: string) {
    setDone((items) => ({ ...items, [label]: !items[label] }));
  }

  function toggleMeeting() {
    if (!meeting) {
      setDone((items) => ({ ...items, [demoTasks.meeting.label]: true }));
    }
    setMeeting(!meeting);
  }

  return (
    <div
      className="landing-demo"
      role="group"
      aria-label={t("landing.demo.label")}
    >
      <div className="notebook">
        <div className="notebook-paper">
          <div className="notebook-rings" aria-hidden="true">
            {Array.from({ length: 9 }, (_, index) => (
              <i key={index} />
            ))}
          </div>
          <div className="notebook-title" aria-live="polite" aria-atomic="true">
            <span className="landing-display">{title}</span>
            <span
              className={
                count === tasks.length ? "notebook-complete" : undefined
              }
            >
              {count} / {tasks.length}
            </span>
          </div>
          <ul className="notebook-tasks" key={title}>
            {tasks.map(({ label, time }) => (
              <li key={label}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!!done[label]}
                  onClick={() => toggleTask(label)}
                >
                  <span className="notebook-check">
                    <Check strokeWidth={3} aria-hidden="true" />
                  </span>
                  <span className="notebook-label">{t(label)}</span>
                  {time && <time>{time}</time>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="notebook-pencil" aria-hidden="true">
        <i />
      </div>
      <Sketch meeting={meeting} />
      <button type="button" className="notebook-prompt" onClick={toggleMeeting}>
        <AssistantStar key={title} />
        <span>
          <span>{t("landing.demo.assistant")}</span>
          <strong>
            {t(meeting ? "landing.demo.back" : "landing.demo.prompt")}
          </strong>
        </span>
        <span className="notebook-send">
          <Action aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
