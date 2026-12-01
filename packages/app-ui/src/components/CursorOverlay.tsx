import type {
  ComposerFileChange,
  ComposerPlan,
  InlineEditProposal,
  Project,
} from "@gaolda/contracts";
import { useState } from "react";
import type { Messages } from "../i18n/messages.js";
import { type DaemonClient, callTypedRpc } from "../services/daemonClient.js";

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

  if (!open) return null;

  async function handleGenerateInline() {
    if (!activeProject || !filePath.trim() || !instruction.trim()) return;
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
      setProposal(res);
      const initialAccept: Record<string, boolean> = {};
      for (const h of res.hunks) {
        initialAccept[h.id] = true;
      }
      setAcceptedHunks(initialAccept);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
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
    setBusy(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      const plan = await callTypedRpc(client, "cursor.composer", {
        projectId: activeProject.id,
        prompt: composerPrompt.trim(),
      });
      setComposerPlan(plan);
      setAppliedFiles({});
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
              {t.inlineTab}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "composer"}
              className="gaolda-tab"
              onClick={() => onSelectTab("composer")}
            >
              {t.composerTab}
            </button>
          </div>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact"
            aria-label={t.closeBtn}
            onClick={onClose}
          >
            {t.closeBtn}
          </button>
        </div>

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
              <input
                type="text"
                className="gaolda-input"
                aria-label={t.filePathLabel}
                placeholder="src/index.ts"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
              />
              <input
                type="number"
                className="gaolda-input gaolda-input--narrow"
                aria-label={t.startLineLabel}
                value={startLine}
                onChange={(e) => setStartLine(e.target.value)}
              />
              <input
                type="number"
                className="gaolda-input gaolda-input--narrow"
                aria-label={t.endLineLabel}
                value={endLine}
                onChange={(e) => setEndLine(e.target.value)}
              />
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
