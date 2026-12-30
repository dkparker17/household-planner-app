"use client";

import { countTasks, describePlan, type HeldPlan, type PlanLine } from "@/lib/plan-words";
import { useTags } from "@/lib/use-tags";
import { firstName } from "./avatar";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";

/** Everything a draft of a dashboard would add. The main one is open, and the rest a press away. */
export function PlanPreview({ held, today }: { held: HeldPlan; today: string }) {
  const { members } = useMembers();
  const { visibility, newTags, dashboards } = describePlan(held.plan, { members, tags: useTags(), today });
  const other = members.find((member) => !member.isViewer);
  return (
    <div className="grid gap-3">
      <p className="text-muted">
        {visibility === "shared" ? "Everything in it is shared." : "Everything in it is private to you."}
        {newTags.length > 0 &&
          ` Creates the ${newTags.length > 1 ? "tags" : "tag"} ${newTags.map((name) => `“${name}”`).join(", ")}. ${other ? firstName(other) : "The other person"} can see every tag’s name.`}
      </p>
      {dashboards.map(({ title, icon, goal, inside, tags, text, tasks, events }, i) => (
        <section key={i} aria-label={title} className={i > 0 ? "border-t border-line pt-3" : ""}>
          <div className="flex items-start gap-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-control bg-accent-soft text-accent">
              <Icon name={icon} className="size-4" />
            </span>
            <div className="min-w-0 flex-1 wrap-anywhere">
              <h4 className="font-semibold">{title}</h4>
              {i > 0 && <p className="text-muted">Inside “{inside ?? dashboards[0].title}”</p>}
              {goal && <p className="text-muted">{goal}</p>}
              {tags.length > 0 && <p className="text-muted">Tags: {tags.join(", ")}</p>}
            </div>
          </div>
          {text.length > 0 && (
            <Fold label="Text" open={false}>
              <div className="grid gap-1 whitespace-pre-wrap wrap-anywhere text-muted">
                {text.map((line, n) => (
                  <p key={n}>{line}</p>
                ))}
              </div>
            </Fold>
          )}
          {tasks.length > 0 && (
            <Fold label={countTasks(held.plan, i, today)} open={i === 0}>
              <Lines lines={tasks} />
            </Fold>
          )}
          {events.length > 0 && (
            <Fold label={events.length === 1 ? "1 event" : `${events.length} events`} open={i === 0}>
              <Lines lines={events} />
            </Fold>
          )}
        </section>
      ))}
    </div>
  );
}

function Fold({ label, open, children }: { label: string; open: boolean; children: React.ReactNode }) {
  return (
    <details open={open}>
      <summary className="min-h-target cursor-pointer content-center font-medium">{label}</summary>
      {children}
    </details>
  );
}

function Lines({ lines }: { lines: PlanLine[] }) {
  return (
    <ul className="grid gap-2 pb-1">
      {lines.map(({ title, details }, i) => (
        <li key={i} className="wrap-anywhere">
          {title}
          {details.length > 0 && <span className="block text-muted">{details.join(" · ")}</span>}
        </li>
      ))}
    </ul>
  );
}
