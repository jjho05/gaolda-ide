import type {
  ActiveLocalModelStatus,
  ComposerFileChange,
  ComposerPlan,
  InlineEditProposal,
  ModelRoutingConfig,
  Project,
  ProjectFilesResult,
} from "@gaolda/contracts";
import { useEffect, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import { type DaemonClient, callTypedRpc } from "../services/daemonClient.js";
import { localizeShortcutText } from "../utils/shortcuts.js";

export type CursorOverlayTab = "inline" | "composer";

export interface CursorOverlayProps {
  open: boolean;
  activeTab: CursorOverlayTab;
  onSelectTab: (tab: CursorOverlayTab) => void;
  onClose: () => void;
  client: DaemonClient;
  activeProject: Project | null;
  offlineMode: boolean;
  messages: Messages;
}

const CONTEXT_CHIPS = [
  "@file:",
  "@folder:",
  "@symbol:",
  "@git",
  "@terminal",
  "@docs:",
  "@web:",
] as const;

export function CursorOverlay({
  open,
  activeTab,
  onSelectTab,
  onClose,
  client,
  activeProject,
  offlineMode,
  messages,
}: CursorOverlayProps) {
  const t = messages.m3.cursor;
  const [filePath, setFilePath] = useState("");
  const [startLine, setStartLine] = useState("1");
  const [endLine, setEndLine] = useState("20");
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<InlineEditProposal | null>(null);
  const [acceptedHunks, setAcceptedHunks] = useState<Record<string, boolean>>({});

  const [composerPrompt, setComposerPrompt] = useState("");
  const [composerPlan, setComposerPlan] = useState<ComposerPlan | null>(null);
  const [appliedFiles, setAppliedFiles] = useState<Record<string, boolean>>({});

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [repoFiles, setRepoFiles] = useState<string[]>([]);
  const [activeModelLabel, setActiveModelLabel] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;

    const hydrateOverlayMeta = async () => {
      const [filesRes, localRes, routerRes, editorCtxRes, extProvidersRes] =
        await Promise.allSettled([
          activeProject
            ? callTypedRpc(client, "projects.listFiles", {
                projectId: activeProject.id,
                limit: 250,
              })
            : Promise.resolve(null),
          callTypedRpc(client, "models.activeStatus", {}),
          callTypedRpc(client, "router.getConfig", {}),
          callTypedRpc(client, "cursor.getEditorContext", {}),
          callTypedRpc(client, "providers.discover", { timeoutMs: 1200 }),
        ]);

      if (!alive) return;

      let bridgedFile: string | null = null;
      if (editorCtxRes.status === "fulfilled" && editorCtxRes.value) {
        const ctx = editorCtxRes.value;
        if (typeof ctx.filePath === "string" && ctx.filePath.trim().length > 0) {
          bridgedFile = ctx.filePath.trim();
          setFilePath(bridgedFile);
        }
        if (typeof ctx.startLine === "number" && ctx.startLine >= 1) {
          setStartLine(String(ctx.startLine));
        }
        if (typeof ctx.endLine === "number" && ctx.endLine >= 1) {
          setEndLine(String(ctx.endLine));
        }
      }

      if (
        filesRes.status === "fulfilled" &&
        filesRes.value &&
        Array.isArray((filesRes.value as ProjectFilesResult).files)
      ) {
        const files = (filesRes.value as ProjectFilesResult).files;
        setRepoFiles(files);
        if (!bridgedFile) {
          setFilePath((prev) => (prev.trim().length > 0 ? prev : (files[0] ?? "")));
        }
      } else {
        setRepoFiles([]);
      }

      let modelText: string | null = null;
      if (localRes.status === "fulfilled") {
        const local = localRes.value as ActiveLocalModelStatus | null;
        if (local && local.state === "ready" && local.modelName) {
          modelText = `Local · ${local.modelName}`;
        }
      }
      if (!modelText && routerRes.status === "fulfilled") {
        const route = routerRes.value as ModelRoutingConfig | null;
        const chosen = route?.agentModel || route?.chatModel || null;
        if (chosen) {
          modelText = chosen;
        }
      }
      if (
        !modelText &&
        extProvidersRes.status === "fulfilled" &&
        Array.isArray(extProvidersRes.value)
      ) {
        const reachable = extProvidersRes.value.find(
          (p) =>
            p &&
            typeof p === "object" &&
            p.reachable &&
            Array.isArray(p.models) &&
            p.models.length > 0,
        );
        if (reachable?.models[0]) {
          modelText = `${reachable.kind === "ollama" ? "Ollama" : "LM Studio"} · ${reachable.models[0]}`;
        }
      }
      setActiveModelLabel(modelText);
    };

    void hydrateOverlayMeta();
    return () => {
      alive = false;
    };
  }, [activeProject, client, open]);

  if (!open) return null;

  function handleCancelPending() {
    requestSeqRef.current += 1;
    setBusy(false);
    setNotice(messages.ide.cancelButton);
  }

  async function handleGenerateInline() {
    if (!activeProject || !filePath.trim() || !instruction.trim()) return;
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      const res = await callTypedRpc(client, "cursor.inlineEdit", {
        projectId: activeProject.id,
        filePath: filePath.trim(),
        startLine: Math.max(1, Number.parseInt(startLine, 10) || 1),
        endLine: Math.max(1, Number.parseInt(endLine, 10) || 1),
        instruction: instruction.trim(),
      });
      if (requestSeqRef.current !== seq) return;
      setProposal(res);
      const initialAccept: Record<string, boolean> = {};
      for (const h of res.hunks) {
        initialAccept[h.id] = true;
      }
      setAcceptedHunks(initialAccept);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      if (requestSeqRef.current === seq) {
        setBusy(false);
      }
    }
  }

  async function handleApplyInline() {
    if (!activeProject || !proposal) return;
    const acceptedHunkIds = proposal.hunks.filter((h) => acceptedHunks[h.id]).map((h) => h.id);
    if (acceptedHunkIds.length === 0) return;

    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await callTypedRpc(client, "cursor.applyInlineEdit", {
        projectId: activeProject.id,
        proposal,
        acceptedHunkIds,
      });
      setNotice(`${t.appliedHunksPrefix} ${res.appliedCount}`);
      setProposal(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunComposer() {
    if (!activeProject || !composerPrompt.trim()) return;
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      const plan = await callTypedRpc(client, "cursor.composer", {
        projectId: activeProject.id,
        prompt: composerPrompt.trim(),
      });
      if (requestSeqRef.current !== seq) return;
      setComposerPlan(plan);
      setAppliedFiles({});
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      if (requestSeqRef.current === seq) {
        setBusy(false);
      }
    }
  }

  async function handleApplyAllComposerChanges() {
    if (!activeProject || !composerPlan) return;
    const pending = composerPlan.changes.filter((c) => !appliedFiles[c.filePath]);
    if (pending.length === 0) return;
    setBusy(true);
    setErrorMessage(null);
    let appliedCount = 0;
    try {
      for (const change of pending) {
        await client.call("cursor.applyComposerChange", {
          projectId: activeProject.id,
          change,
        });
        appliedCount += 1;
        setAppliedFiles((prev) => ({ ...prev, [change.filePath]: true }));
      }
      setNotice(`${t.appliedFilePrefix} ${appliedCount}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyComposerChange(change: ComposerFileChange) {
    if (!activeProject) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      await client.call("cursor.applyComposerChange", {
        projectId: activeProject.id,
        change,
      });
      setAppliedFiles((prev) => ({ ...prev, [change.filePath]: true }));
      setNotice(`${t.appliedFilePrefix} ${change.filePath}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog open className="gaolda-modal-backdrop" aria-label={t.dialogLabel}>
      <div className="gaolda-modal-card">
        <div className="gaolda-section-header-row">
          <div className="gaolda-tablist" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "inline"}
              className="gaolda-tab"
              onClick={() => onSelectTab("inline")}
            >
              {localizeShortcutText(t.inlineTab)}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "composer"}
              className="gaolda-tab"
              onClick={() => onSelectTab("composer")}
            >
              {localizeShortcutText(t.composerTab)}
            </button>
          </div>
          <div className="gaolda-actions">
            {activeModelLabel && (
              <span className="gaolda-badge gaolda-badge--ready" data-testid="cursor-active-model">
                {activeModelLabel}
              </span>
            )}
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              aria-label={t.closeBtn}
              onClick={onClose}
            >
              {t.closeBtn}
            </button>
          </div>
        </div>

        {activeModelLabel ? (
          <p className="gaolda-setting-desc" style={{ margin: 0 }}>
            {busy ? `${t.generateBtn}…` : ""}
          </p>
        ) : (
          <output className="gaolda-banner gaolda-banner--info">
            {t.closeBtn === "Close"
              ? "No local or cloud model loaded yet. Configure a model in Settings → Models (Model Hub) to generate AI edits."
              : "Aún no hay un modelo local ni cloud cargado. Activa un modelo en Ajustes → Modelos (Model Hub) para generar ediciones IA."}
          </output>
        )}
        {!activeProject && <p className="gaolda-setting-desc">{t.noActiveProject}</p>}
        {errorMessage && (
          <div className="gaolda-banner gaolda-banner--error" role="alert">
            {errorMessage}
          </div>
        )}
        {notice && <div className="gaolda-banner gaolda-banner--info">{notice}</div>}

        {activeTab === "inline" ? (
          <div className="gaolda-modal-body">
            <div className="gaolda-inline-form">
              <div className="gaolda-cursor-field">
                <label className="gaolda-cursor-field-label" htmlFor="gaolda-cursor-file">
                  {t.filePathLabel}
                </label>
                <input
                  id="gaolda-cursor-file"
                  type="text"
                  list="gaolda-repo-files-list"
                  className="gaolda-input"
                  aria-label={t.filePathLabel}
                  placeholder="src/index.ts"
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                />
              </div>
              <datalist id="gaolda-repo-files-list">
                {repoFiles.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <div className="gaolda-cursor-field gaolda-cursor-field--narrow">
                <label className="gaolda-cursor-field-label" htmlFor="gaolda-cursor-start">
                  {t.startLineLabel}
                </label>
                <input
                  id="gaolda-cursor-start"
                  type="number"
                  className="gaolda-input gaolda-input--narrow"
                  aria-label={t.startLineLabel}
                  value={startLine}
                  onChange={(e) => setStartLine(e.target.value)}
                />
              </div>
              <div className="gaolda-cursor-field gaolda-cursor-field--narrow">
                <label className="gaolda-cursor-field-label" htmlFor="gaolda-cursor-end">
                  {t.endLineLabel}
                </label>
                <input
                  id="gaolda-cursor-end"
                  type="number"
                  className="gaolda-input gaolda-input--narrow"
                  aria-label={t.endLineLabel}
                  value={endLine}
                  onChange={(e) => setEndLine(e.target.value)}
                />
              </div>
            </div>
            <div className="gaolda-inline-form">
              <input
                type="text"
                className="gaolda-input"
                aria-label={t.instructionLabel}
                placeholder={t.instructionPlaceholder}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
              <button
                type="button"
                className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                disabled={busy || !activeProject || !filePath.trim() || !instruction.trim()}
                onClick={() => void handleGenerateInline()}
              >
                {t.generateBtn}
              </button>
              {busy && (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--compact"
                  onClick={handleCancelPending}
                >
                  {messages.ide.cancelButton}
                </button>
              )}
            </div>

            {proposal && (
              <div className="gaolda-diff-box">
                {proposal.hunks.map((hunk) => (
                  <div key={hunk.id} className="gaolda-diff-file">
                    <label className="gaolda-checkbox-row">
                      <input
                        type="checkbox"
                        checked={Boolean(acceptedHunks[hunk.id])}
                        onChange={(e) =>
                          setAcceptedHunks((prev) => ({ ...prev, [hunk.id]: e.target.checked }))
                        }
                      />
                      <span>
                        {hunk.id} (L{hunk.startLine}–L{hunk.endLine})
                      </span>
                    </label>
                    <pre className="gaolda-diff-pre">
                      {hunk.originalLines.map((l) => `- ${l}`).join("\n")}
                      {"\n"}
                      {hunk.proposedLines.map((l) => `+ ${l}`).join("\n")}
                    </pre>
                  </div>
                ))}
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                    disabled={busy}
                    onClick={() => void handleApplyInline()}
                  >
                    {t.applyAcceptedBtn}
                  </button>
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    disabled={busy}
                    onClick={() => setProposal(null)}
                  >
                    {t.rejectAllBtn}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="gaolda-modal-body">
            <div className="gaolda-actions">
              {CONTEXT_CHIPS.map((chip) => {
                const blockedOffline = offlineMode && chip === "@web:";
                return (
                  <button
                    key={chip}
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    disabled={blockedOffline}
                    onClick={() => setComposerPrompt((prev) => `${prev}${prev ? " " : ""}${chip}`)}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
            {repoFiles.length > 0 && (
              <div className="gaolda-inline-form">
                <select
                  aria-label="@file quick insert"
                  className="gaolda-select"
                  value=""
                  onChange={(e) => {
                    const picked = e.target.value;
                    if (!picked) return;
                    setComposerPrompt((prev) => `${prev}${prev ? " " : ""}@file:${picked}`);
                  }}
                >
                  <option value="">+ @file: ({repoFiles.length})</option>
                  {repoFiles.slice(0, 60).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <textarea
              className="gaolda-textarea"
              rows={3}
              aria-label={t.composerPromptLabel}
              placeholder={t.composerPromptPlaceholder}
              value={composerPrompt}
              onChange={(e) => setComposerPrompt(e.target.value)}
            />
            <div className="gaolda-actions">
              <button
                type="button"
                className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                disabled={busy || !activeProject || !composerPrompt.trim()}
                onClick={() => void handleRunComposer()}
              >
                {t.runComposerBtn}
              </button>
              {busy && (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--compact"
                  onClick={handleCancelPending}
                >
                  {messages.ide.cancelButton}
                </button>
              )}
              {composerPlan?.changes.some((change) => !appliedFiles[change.filePath]) && (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--compact"
                  disabled={busy}
                  onClick={() => void handleApplyAllComposerChanges()}
                >
                  {t.applyAcceptedBtn}
                </button>
              )}
            </div>

            {composerPlan && (
              <div className="gaolda-diff-box">
                <p className="gaolda-setting-label">{composerPlan.summary}</p>
                {composerPlan.contextItems.length > 0 && (
                  <p className="gaolda-setting-desc">
                    {t.contextResolvedPrefix}{" "}
                    {composerPlan.contextItems
                      .map((item) => `${item.label} (~${item.estimatedTokens} tok)`)
                      .join(" · ")}
                  </p>
                )}
                {composerPlan.changes.map((change) => (
                  <div key={change.filePath} className="gaolda-diff-file">
                    <div className="gaolda-section-header-row">
                      <span className="gaolda-mono-inline">
                        {change.filePath} ({change.action})
                      </span>
                      <button
                        type="button"
                        className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                        disabled={busy || Boolean(appliedFiles[change.filePath])}
                        onClick={() => void handleApplyComposerChange(change)}
                      >
                        {appliedFiles[change.filePath] ? t.appliedBadge : t.applyFileBtn}
                      </button>
                    </div>
                    <pre className="gaolda-diff-pre">{change.diffPreview}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
