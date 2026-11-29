"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { LearningCategory, LearningTrack } from "@/lib/admin/learningCatalog";

type CatalogResponse = { categories: LearningCategory[]; verticals: LearningTrack[] };
type ApiResponse<T> = {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string };
};
type Notice = { kind: "success" | "error"; text: string } | null;

const EMPTY_CATEGORY = { key: "", label: "", sortOrder: 100, active: false };
const EMPTY_TRACK = { key: "", label: "", category: "", sortOrder: 100 };
const STABLE_KEY = /^[a-z][a-z0-9_]{2,39}$/;

function categorySort(a: LearningCategory, b: LearningCategory) {
  return a.sortOrder - b.sortOrder || a.label.localeCompare(b.label);
}

function trackSort(a: LearningTrack, b: LearningTrack) {
  return a.category.localeCompare(b.category) || a.sortOrder - b.sortOrder || a.label.localeCompare(b.label);
}

export default function LearningCatalogConsole() {
  const [categories, setCategories] = useState<LearningCategory[]>([]);
  const [verticals, setVerticals] = useState<LearningTrack[]>([]);
  const [category, setCategory] = useState(EMPTY_CATEGORY);
  const [track, setTrack] = useState(EMPTY_TRACK);
  const [editingCategoryKey, setEditingCategoryKey] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"category" | "track" | "trackReach" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const activeCategories = useMemo(
    () => [...categories].filter((item) => item.active).sort(categorySort),
    [categories],
  );
  const chosenCategoryIsActive = activeCategories.some((item) => item.key === track.category);
  const canSave = reason.trim().length >= 3;
  const categoryKeyIsValid = STABLE_KEY.test(category.key);
  const trackKeyIsValid = STABLE_KEY.test(track.key);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/learning-catalog", { cache: "no-store" });
      const json = await response.json() as ApiResponse<CatalogResponse>;
      if (!json.ok || !json.data) {
        setNotice({ kind: "error", text: json.error?.message ?? "Could not load the learning catalog." });
        return;
      }
      setCategories(Array.isArray(json.data.categories) ? json.data.categories : []);
      setVerticals(Array.isArray(json.data.verticals) ? json.data.verticals : []);
    } catch {
      setNotice({ kind: "error", text: "Could not reach the learning catalog." });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  function resetCategory() {
    setCategory(EMPTY_CATEGORY);
    setEditingCategoryKey(null);
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    setBusy("category");
    setNotice(null);
    try {
      const response = await fetch("/api/admin/learning-catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "category", ...category, reason }),
      });
      const json = await response.json() as ApiResponse<{ category: LearningCategory }>;
      if (!json.ok) {
        setNotice({ kind: "error", text: json.error?.message ?? "Could not save the category." });
        return;
      }
      await load();
      const label = category.label;
      resetCategory();
      setNotice({
        kind: "success",
        text: `${label} is saved${category.active ? " and available for new tracks" : " as inactive"}.`,
      });
    } catch {
      setNotice({ kind: "error", text: "Could not save the category." });
    } finally {
      setBusy(null);
    }
  }

  async function saveTrack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !chosenCategoryIsActive) return;
    setBusy("track");
    setNotice(null);
    try {
      const response = await fetch("/api/admin/learning-catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "track", ...track, reason }),
      });
      const json = await response.json() as ApiResponse<{ track: LearningTrack }>;
      if (!json.ok) {
        setNotice({ kind: "error", text: json.error?.message ?? "Could not add the track." });
        return;
      }
      await load();
      const label = track.label;
      setTrack(EMPTY_TRACK);
      setNotice({
        kind: "success",
        text: `${label} is saved as a dormant track. Publish it from the existing release controls when it is ready.`,
      });
    } catch {
      setNotice({ kind: "error", text: "Could not add the track." });
    } finally {
      setBusy(null);
    }
  }

  async function toggleTrackReach(item: LearningTrack) {
    if (!canSave) return;
    setBusy("trackReach");
    setNotice(null);
    const eligible = !item.creatorReachEligible;
    try {
      const response = await fetch("/api/admin/learning-catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "trackReach", key: item.key, eligible, reason }),
      });
      const json = await response.json() as ApiResponse<{ reach: { key: string; creatorReachEligible: boolean } }>;
      if (!json.ok) {
        setNotice({ kind: "error", text: json.error?.message ?? "Could not update anonymous audience reach." });
        return;
      }
      await load();
      setNotice({
        kind: "success",
        text: eligible
          ? `${item.label} may now appear as an anonymous campaign-audience segment for future qualified opens.`
          : `${item.label} is now withheld from campaign-audience segments.`,
      });
    } catch {
      setNotice({ kind: "error", text: "Could not update anonymous audience reach." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-7 py-6">
      <header>
        <p className="eyebrow">Admin · discovery</p>
        <h1 className="mt-2 text-3xl font-bold">Learning catalog</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          Prepare the fields and tracks learners can eventually choose without a deployment. This screen only
          manages the taxonomy: new tracks are dormant, and existing release controls remain the only way to
          publish one.
        </p>
      </header>

      <div className="notice-info text-sm">
        <strong>Safe sequence:</strong> create a category inactive, review it, activate it, then add its track.
        A new track is still not public until you enable it from <a className="underline" href="/admin/flags">Release controls</a>.
      </div>

      <div className="notice-info text-sm">
        <strong>Campaign audience reach:</strong> new tracks start withheld. You may separately approve a reviewed
        track for anonymous, rounded campaign-reach segments; it classifies only future qualified opens and never
        reveals a viewer or reads free-text profile background.
      </div>

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border p-3 text-sm ${notice.kind === "error" ? "border-destructive/30 text-destructive" : "border-border text-foreground"}`}
        >
          {notice.text}
        </p>
      )}

      <section className="card p-5">
        <label className="label" htmlFor="learning-catalog-reason">Audit reason</label>
        <input
          id="learning-catalog-reason"
          className="input mt-1 max-w-2xl"
          value={reason}
          placeholder="Approved Science and research taxonomy for the next catalog review"
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
          Required for every change and recorded with the staff member who made it. A short reason helps the next
          operator understand why a category or track was introduced.
        </p>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">1. Categories</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Categories group tracks into a simple learner choice such as Government exams or Research. Their
              stable key cannot be renamed after creation; edit the label or activation state instead.
            </p>
          </div>
          {editingCategoryKey && (
            <button type="button" className="btn-ghost text-sm" onClick={resetCategory}>Add a new category</button>
          )}
        </div>

        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveCategory(event)}>
          <label>
            <span className="label">Stable key</span>
            <input
              className="input mt-1"
              value={category.key}
              disabled={editingCategoryKey !== null}
              placeholder="science"
              maxLength={40}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setCategory((value) => ({
                ...value,
                key: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""),
              }))}
            />
          </label>
          <label>
            <span className="label">Learner-facing label</span>
            <input
              className="input mt-1"
              value={category.label}
              placeholder="Science and research"
              maxLength={80}
              onChange={(event) => setCategory((value) => ({ ...value, label: event.target.value }))}
            />
          </label>
          <label>
            <span className="label">Display order</span>
            <input
              className="input mt-1"
              type="number"
              min={0}
              max={100000}
              value={category.sortOrder}
              onChange={(event) => setCategory((value) => ({ ...value, sortOrder: Number(event.target.value) }))}
            />
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={category.active}
              disabled={editingCategoryKey === null}
              onChange={(event) => setCategory((value) => ({ ...value, active: event.target.checked }))}
            />
            {editingCategoryKey ? "Active — can be selected for a new track" : "New categories begin inactive — save, review, then edit to activate"}
          </label>
          <div className="sm:col-span-2">
            <button
              className="btn-primary"
              data-learning-catalog-save="category"
              disabled={busy !== null || !categoryKeyIsValid || category.label.trim().length < 3 || !canSave}
            >
              {busy === "category" ? "Saving…" : editingCategoryKey ? "Save category" : "Add category"}
            </button>
          </div>
        </form>

        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-muted-foreground">
              <tr><th className="pb-2 pr-3">Category</th><th className="pb-2 pr-3">Key</th><th className="pb-2 pr-3">Order</th><th className="pb-2 pr-3">State</th><th className="pb-2" /></tr>
            </thead>
            <tbody>
              {[...categories].sort(categorySort).map((item) => (
                <tr key={item.key} className="border-t border-border">
                  <td className="py-3 pr-3 font-medium">{item.label}</td>
                  <td className="py-3 pr-3 font-mono text-xs">{item.key}</td>
                  <td className="py-3 pr-3">{item.sortOrder}</td>
                  <td className="py-3 pr-3">{item.active ? "Active" : "Inactive"}</td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      onClick={() => {
                        setCategory({ key: item.key, label: item.label, sortOrder: item.sortOrder, active: item.active });
                        setEditingCategoryKey(item.key);
                      }}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && categories.length === 0 && (
                <tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No categories have been added yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="text-lg font-bold">2. Tracks</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          A track is the actual learning area, for example Astronomy research. It must belong to an active
          category and always starts dormant so this step cannot unexpectedly change the public landing page.
        </p>

        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveTrack(event)}>
          <label>
            <span className="label">Stable key</span>
            <input
              className="input mt-1"
              value={track.key}
              placeholder="astronomy_research"
              maxLength={40}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setTrack((value) => ({
                ...value,
                key: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""),
              }))}
            />
          </label>
          <label>
            <span className="label">Learner-facing label</span>
            <input
              className="input mt-1"
              value={track.label}
              placeholder="Astronomy research"
              maxLength={80}
              onChange={(event) => setTrack((value) => ({ ...value, label: event.target.value }))}
            />
          </label>
          <label>
            <span className="label">Category</span>
            <select
              className="input mt-1"
              value={track.category}
              disabled={activeCategories.length === 0}
              onChange={(event) => setTrack((value) => ({ ...value, category: event.target.value }))}
            >
              <option value="">Choose an active category</option>
              {activeCategories.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </label>
          <label>
            <span className="label">Display order</span>
            <input
              className="input mt-1"
              type="number"
              min={0}
              max={100000}
              value={track.sortOrder}
              onChange={(event) => setTrack((value) => ({ ...value, sortOrder: Number(event.target.value) }))}
            />
          </label>
          <div className="sm:col-span-2">
            <button
              className="btn-primary"
              data-learning-catalog-save="track"
              disabled={busy !== null || !trackKeyIsValid || track.label.trim().length < 3 || !chosenCategoryIsActive || !canSave}
            >
              {busy === "track" ? "Saving…" : "Add dormant track"}
            </button>
            {!chosenCategoryIsActive && (
              <p className="mt-2 text-xs text-muted-foreground">
                {activeCategories.length === 0 ? "Activate a category before adding a track." : "Choose an active category before adding a track."}
              </p>
            )}
          </div>
        </form>

        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[49rem] text-left text-sm">
            <thead className="text-muted-foreground">
              <tr><th className="pb-2 pr-3">Track</th><th className="pb-2 pr-3">Category</th><th className="pb-2 pr-3">Key</th><th className="pb-2 pr-3">Order</th><th className="pb-2 pr-3">Track state</th><th className="pb-2 pr-3">Anonymous reach</th><th className="pb-2" /></tr>
            </thead>
            <tbody>
              {[...verticals].sort(trackSort).map((item) => (
                <tr key={item.key} className="border-t border-border">
                  <td className="py-3 pr-3 font-medium">{item.label}</td>
                  <td className="py-3 pr-3">{categories.find((categoryItem) => categoryItem.key === item.category)?.label ?? item.category}</td>
                  <td className="py-3 pr-3 font-mono text-xs">{item.key}</td>
                  <td className="py-3 pr-3">{item.sortOrder}</td>
                  <td className="py-3 pr-3">{item.enabled ? "Enabled" : "Dormant"}</td>
                  <td className="py-3 pr-3">{item.creatorReachEligible ? "Approved" : "Withheld"}</td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      disabled={busy !== null || !canSave}
                      onClick={() => void toggleTrackReach(item)}
                    >
                      {busy === "trackReach"
                        ? "Savingâ€¦"
                        : item.creatorReachEligible
                          ? "Withhold from reach"
                          : "Allow anonymous reach"}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && verticals.length === 0 && (
                <tr><td colSpan={7} className="py-5 text-center text-muted-foreground">No tracks have been added yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

    </div>
  );
}
