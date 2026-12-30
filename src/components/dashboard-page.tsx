"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { Dashboard, ItemRef } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import { explainDashboard, toDashboardDraft, type DashboardDraft } from "@/lib/dashboard-client";
import { shownInText } from "@/lib/dashboards";
import { plainText } from "@/lib/page";
import { NO_CONNECTION } from "@/lib/task-client";
import { useDashboard, useDashboardNames, useDashboards, useDeleteDashboard, usePinDashboard, useUpdateDashboard } from "@/lib/use-dashboards";
import { useTagNames } from "@/lib/use-tags";
import { DashboardContents } from "./dashboard-contents";
import { DashboardField, useHome } from "./dashboard-field";
import { Icon } from "./icon";
import { IconPicker } from "./icon-picker";
import { EditorForm, type Closer, type Kind } from "./item-editor";
import { LivePageProvider, type LivePage } from "./live-page";
import { OpenedItem, type OpenItem } from "./opened-item";
import { PageField } from "./page-field";
import { AddDialog, type Kind as Addable } from "./quick-add";
import { PageProblem } from "./screen";
import { SkeletonForm } from "./skeleton";
import { TagPicker } from "./tag-picker";
import { Field, GoalField, OwnerVisibility } from "./task-fields";

const LABELS: Record<keyof DashboardDraft, string> = {
  title: "Name",
  icon: "Icon",
  goal: "Goal",
  page: "Text",
  visibility: "Who can see it",
  tagIds: "Tags",
  parentId: "Inside",
};

/** One dashboard: what is in it, then its own text and settings. Saving works as it does for a note. */
export function DashboardPage({ id }: { id: string }) {
  const router = useRouter();
  const today = useToday();
  const { data: answer, isError, isFetching, refetch } = useDashboard(id);
  const { data: list } = useDashboards();
  const update = useUpdateDashboard();
  const remove = useDeleteDashboard();
  const pin = usePinDashboard();
  const tagNames = useTagNames();
  const dashboardName = useDashboardNames();
  const form = useRef<Closer>(null); // The form may want to ask about unsaved changes first.
  // Outside the form, because each has a form of its own.
  const [opened, setOpened] = useState<{ item: OpenItem; from: Element | null } | null>(null);
  const [adding, setAdding] = useState<{ kind: Addable; from: Element; day?: string } | null>(null);

  // One level up, which may be another dashboard.
  const self = list?.find((each) => each.id === id);
  const parent = list?.find((each) => each.id === self?.parentId);
  const above = parent ? `/dashboards/${parent.id}` : "/dashboards";
  const goUp = () => router.push(above);

  // For what is in the dashboard, both in its list and in its text.
  const live: LivePage = {
    id,
    today: today ?? "",
    onOpen: (item, from) => setOpened({ item, from }),
    onAdd: (kind, from, day) => setAdding({ kind, from, day }),
    onVisit: (inside) => form.current?.leave(() => router.push(`/dashboards/${inside.id}`)),
    onFollow: (item) =>
      item.type === "note" || item.type === "dashboard" ? form.current?.leave(() => open(item)) : open(item),
  };

  const kind: Kind<Dashboard, DashboardDraft> = {
    noun: "dashboard",
    toDraft: toDashboardDraft,
    labels: LABELS,
    texts: ["title", "goal", "page"],
    describe: {
      title: (v) => v.title,
      icon: (v) => v.icon,
      goal: (v) => v.goal || "No goal",
      page: (v) => plainText(v.page, { nameLive: true }) || "No text",
      visibility: (v) => (v.visibility === "shared" ? "Shared" : "Private"),
      tagIds: (v) => tagNames(v.tagIds),
      parentId: (v) => dashboardName(v.parentId),
    },
    save: async ({ id, version }, changes, confirmed) => {
      const answer = await update.mutateAsync({ id, version, changes, takeOut: confirmed?.reset });
      return answer.ok ? { saved: answer.dashboard } : answer;
    },
    saving: update.isPending,
    warn: (count) => ({
      text: `Making this private takes ${count === 1 ? "1 shared item" : `${count} shared items`} out of it. Nothing is deleted.`,
      yes: "Make private",
    }),
    remove: async ({ id }) => {
      const answer = await remove.mutateAsync(id);
      return answer.ok ? undefined : answer;
    },
    removing: remove.isPending,
    holdToDelete: true,
    beforeLeaving: () => router.prefetch(above, { kind: "full" }),
    explain: (refusal) => explainDashboard(refusal as Parameters<typeof explainDashboard>[0]),
    top: (draft, set, dashboard) => (
      <>
        <div className="panel grid gap-4 p-panel">
          <NameField draft={draft} set={set} />
          <GoalField value={draft.goal} onChange={(goal) => set({ goal })} />
        </div>
        {today && (
          <DashboardContents
            dashboard={dashboard}
            today={today}
            shown={shownInText(draft.page)}
            onOpen={live.onOpen}
            onAdd={live.onAdd}
            onVisit={live.onVisit}
          />
        )}
      </>
    ),
    fields: (draft, set, dashboard) => <Fields draft={draft} set={set} dashboard={dashboard} />,
  };

  function open({ type, id }: ItemRef) {
    if (type === "note" || type === "dashboard") router.push(`/${type}s/${id}`);
    else setOpened({ item: { type, id }, from: null });
  }

  const unopened =
    answer && !answer.ok
      ? answer.reason === "signed_out"
        ? explainDashboard(answer)
        : "This dashboard is unavailable." // A malformed address gets the same answer as a missing one.
      : isError
        ? NO_CONNECTION
        : "";

  return (
    // The same room and toolbar place as a note's page.
    <div data-roomy className="max-lg:-mb-[calc(10rem-var(--spacing-tabs)-0.75rem)] [--toolbar-top:env(safe-area-inset-top)] lg:[--toolbar-top:-1.25rem]">
      <h1 className="sr-only">Dashboard</h1>
      <div className="mb-2 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => (form.current ? form.current.requestClose() : goUp())}
          className="-ml-2 flex min-h-target min-w-0 cursor-pointer items-center gap-1 pr-3 pl-1 text-left text-muted hover:text-ink"
        >
          <Icon name="back" className="size-5 shrink-0" />
          <span className="truncate">{parent ? parent.title : "All dashboards"}</span>
        </button>
        {self && (
          <button
            type="button"
            aria-pressed={self.pinned}
            title={self.pinned ? "Take it out of your pinned dashboards" : "Keep it with your tabs. Only you see this."}
            onClick={() => pin.mutate({ id, pinned: !self.pinned })}
            className="-mr-2 flex min-h-target shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2 text-sm font-medium text-muted hover:text-ink aria-pressed:text-ink"
          >
            <Icon name="pin" className={`size-5 ${self.pinned ? "fill-soft" : ""}`} />
            {self.pinned ? "Pinned" : "Pin"}
          </button>
        )}
      </div>
      {answer?.ok ? (
        <LivePageProvider value={today ? live : null}>
          <EditorForm ref={form} page item={answer.dashboard} kind={kind} onClose={goUp} today={today ?? ""} onOpen={open} />
        </LivePageProvider>
      ) : unopened ? (
        <PageProblem onRetry={isError ? () => void refetch() : undefined} retrying={isFetching}>
          {unopened}
        </PageProblem>
      ) : (
        <div className="panel p-panel">
          <SkeletonForm label="Opening…" />
        </div>
      )}
      {opened && today && <OpenedItem {...opened} today={today} onClose={() => setOpened(null)} />}
      {adding && answer?.ok && (
        <AddDialog
          from={adding.from}
          initialKind={adding.kind}
          day={adding.day}
          home={{ id, visibility: self?.visibility ?? answer.dashboard.visibility }}
          onClose={() => setAdding(null)}
        />
      )}
    </div>
  );
}

type NameProps = { draft: DashboardDraft; set: (values: Partial<DashboardDraft>) => void };

function NameField({ draft, set }: NameProps) {
  return (
    <Field label="Name">
      {(id) => (
        <IconPicker value={draft.icon} onChange={(icon) => set({ icon })}>
          <input
            id={id}
            required
            maxLength={200}
            autoComplete="off"
            className="field text-lg font-semibold"
            value={draft.title}
            onChange={(event) => set({ title: event.target.value })}
          />
        </IconPicker>
      )}
    </Field>
  );
}

function Fields({ draft, set, dashboard }: NameProps & { dashboard: Dashboard }) {
  const home = useHome("parentId", draft, set);
  return (
    <>
      <PageField label="Text" value={draft.page} onChange={(page) => set({ page })} item={dashboard} />
      <TagPicker value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
      <DashboardField
        label="Inside another dashboard"
        value={draft.parentId}
        onChange={(parentId) => home.set({ parentId })}
        visibility={draft.visibility}
        takenOutOf={dashboard.parentId ? home.takenOutOf : null} // Once saved, it is already out.
        self={dashboard.id}
      />
      <OwnerVisibility
        ownerId={dashboard.ownerId}
        value={draft.visibility}
        mustShare={false}
        onChange={(visibility) => home.set({ visibility })}
      />
    </>
  );
}
