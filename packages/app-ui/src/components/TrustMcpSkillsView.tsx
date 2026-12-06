import type {
  InstalledVsix,
  McpServerConfig,
  McpToolInfo,
  Project,
  SkillEntry,
  TrustGrantState,
} from "@gaolda/contracts";
import { useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n/messages.js";
import {
  type DaemonClient,
  type PickNativeFileOptions,
  callTypedRpc,
} from "../services/daemonClient.js";

export interface TrustMcpSkillsViewProps {
  client: DaemonClient;
  projects: Project[];
  activeProjectId: string | null;
  pickFile?: ((opts?: PickNativeFileOptions) => Promise<string | null>) | undefined;
  messages: Messages;
}

export function TrustMcpSkillsView({
  client,
  projects,
  activeProjectId,
  pickFile,
  messages,
}: TrustMcpSkillsViewProps) {
  const t = messages.m3.extensionsTrust;
  const targetProjectId = activeProjectId ?? projects[0]?.id ?? null;

  const [trustState, setTrustState] = useState<TrustGrantState | null>(null);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [mcpToolsById, setMcpToolsById] = useState<Record<string, McpToolInfo[]>>({});
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [vsixList, setVsixList] = useState<InstalledVsix[]>([]);
  const [vsixPathInput, setVsixPathInput] = useState("");
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http" | "sse">("stdio");
  const [mcpTarget, setMcpTarget] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpEnvKeys, setMcpEnvKeys] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshAll = useCallback(async () => {
    try {
      const [trustRes, mcpRes, skillRes, vsixRes] = await Promise.all([
        targetProjectId
          ? callTypedRpc(client, "trust.status", { projectId: targetProjectId })
          : Promise.resolve(null),
        callTypedRpc(client, "mcp.list", targetProjectId ? { projectId: targetProjectId } : {}),
        callTypedRpc(client, "skills.list", targetProjectId ? { projectId: targetProjectId } : {}),
        callTypedRpc(client, "extensions.listVsix", {}),
      ]);
      setTrustState(trustRes);
      setMcpServers(Array.isArray(mcpRes) ? mcpRes : []);
      setSkills(Array.isArray(skillRes) ? skillRes : []);
      setVsixList(Array.isArray(vsixRes) ? vsixRes : []);
    } catch {
      // ignore when mock client omits M3 handlers
    }
  }, [client, targetProjectId]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  async function handleGrantTrust() {
    if (!targetProjectId) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const next = await callTypedRpc(client, "trust.grant", {
        projectId: targetProjectId,
      });
      setTrustState(next);
      setNotice(t.trustGrantedNotice);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeTrust() {
    if (!targetProjectId) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const next = await callTypedRpc(client, "trust.revoke", {
        projectId: targetProjectId,
      });
      setTrustState(next);
      setNotice(t.trustRevokedNotice);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportMcp() {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await callTypedRpc(
        client,
        "mcp.importConfigs",
        targetProjectId ? { projectId: targetProjectId } : {},
      );
      setNotice(`${t.importedMcpPrefix} ${res.imported.length}`);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMcp() {
    if (!mcpName.trim() || !mcpTarget.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const parsedArgs = mcpArgs
        .trim()
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedEnvKeys = mcpEnvKeys
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload =
        mcpTransport === "stdio"
          ? {
              projectId: targetProjectId,
              name: mcpName.trim(),
              transport: "stdio",
              command: mcpTarget.trim(),
              args: parsedArgs,
              envKeys: parsedEnvKeys,
              enabled: true,
              source: "gaolda",
            }
          : {
              projectId: targetProjectId,
              name: mcpName.trim(),
              transport: mcpTransport,
              url: mcpTarget.trim(),
              envKeys: parsedEnvKeys,
              enabled: true,
              source: "gaolda",
            };
      await client.call("mcp.save", payload);
      setMcpName("");
      setMcpTarget("");
      setMcpArgs("");
      setMcpEnvKeys("");
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleProbeTools(id: string) {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await callTypedRpc(client, "mcp.listTools", { id });
      setMcpToolsById((prev) => ({ ...prev, [id]: res.tools ?? [] }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMcp(id: string) {
    setBusy(true);
    try {
      await client.call("mcp.remove", { id });
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleBrowseVsix() {
    if (!pickFile) return;
    const picked = await pickFile({
      title: t.installVsixBtn,
      filters: [{ name: "VSIX", extensions: ["vsix"] }],
    });
    if (picked) setVsixPathInput(picked);
  }

  async function handleInstallVsix() {
    if (!vsixPathInput.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const ext = await callTypedRpc(client, "extensions.installVsix", {
        vsixPath: vsixPathInput.trim(),
      });
      setVsixPathInput("");
      setNotice(`${t.vsixInstalledPrefix} ${ext.displayName} (${ext.version})`);
      await refreshAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveVsix(id: string) {
    setBusy(true);
    try {
      await client.call("extensions.removeVsix", { id });
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gaolda-settings-panel">
      <header className="gaolda-settings-header">
        <div>
          <h1 className="gaolda-settings-title">{t.title}</h1>
          <p className="gaolda-settings-subtitle">{t.subtitle}</p>
        </div>
      </header>

      {errorMessage && (
        <div className="gaolda-banner gaolda-banner--error" role="alert">
          {errorMessage}
        </div>
      )}
      {notice && <div className="gaolda-banner gaolda-banner--info">{notice}</div>}

      {/* 1. Repository Trust Grant */}
      <div className="gaolda-settings-section">
        <h2 className="gaolda-section-heading">{t.trustHeading}</h2>
        <p className="gaolda-setting-desc">{t.trustDesc}</p>
        {!targetProjectId ? (
          <p className="gaolda-setting-desc">{t.noProjectHint}</p>
        ) : trustState ? (
          <div className="gaolda-setting-row">
            <div className="gaolda-setting-meta">
              <span className="gaolda-setting-label">
                {t.trustStates[trustState.status]}{" "}
                <span className="gaolda-mono-inline">{trustState.currentHash.slice(0, 12)}</span>
              </span>
              <p className="gaolda-setting-desc">
                {t.trustArtifactsLabel}: {trustState.artifacts.length}
              </p>
            </div>
            <div className="gaolda-actions">
              {trustState.status !== "trusted" ? (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
                  disabled={busy}
                  onClick={() => void handleGrantTrust()}
                >
                  {t.grantTrustBtn}
                </button>
              ) : (
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--danger gaolda-btn--compact"
                  disabled={busy}
                  onClick={() => void handleRevokeTrust()}
                >
                  {t.revokeTrustBtn}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* 2. MCP Servers & Importer */}
      <div className="gaolda-settings-section">
        <div className="gaolda-section-header-row">
          <div>
            <h2 className="gaolda-section-heading">{t.mcpHeading}</h2>
            <p className="gaolda-setting-desc">{t.mcpDesc}</p>
          </div>
          <button
            type="button"
            className="gaolda-btn gaolda-btn--compact"
            disabled={busy}
            onClick={() => void handleImportMcp()}
          >
            {t.importMcpBtn}
          </button>
        </div>

        <div className="gaolda-inline-form">
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.mcpNameLabel}
            placeholder={t.mcpNamePlaceholder}
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
          />
          <select
            aria-label={t.mcpTransportLabel}
            className="gaolda-select"
            value={mcpTransport}
            onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http" | "sse")}
          >
            <option value="stdio">stdio</option>
            <option value="http">http</option>
            <option value="sse">sse</option>
          </select>
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.mcpTargetLabel}
            placeholder={mcpTransport === "stdio" ? "npx" : "http://127.0.0.1:9000/mcp"}
            value={mcpTarget}
            onChange={(e) => setMcpTarget(e.target.value)}
          />
          {mcpTransport === "stdio" && (
            <input
              type="text"
              className="gaolda-input"
              aria-label={t.mcpArgsLabel}
              placeholder={t.mcpArgsPlaceholder}
              value={mcpArgs}
              onChange={(e) => setMcpArgs(e.target.value)}
            />
          )}
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.mcpEnvKeysLabel}
            placeholder={t.mcpEnvKeysPlaceholder}
            value={mcpEnvKeys}
            onChange={(e) => setMcpEnvKeys(e.target.value)}
          />
          <button
            type="button"
            className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
            disabled={busy || !mcpName.trim() || !mcpTarget.trim()}
            onClick={() => void handleSaveMcp()}
          >
            {t.addMcpBtn}
          </button>
        </div>

        {mcpServers.length === 0 ? (
          <p className="gaolda-setting-desc">{t.emptyMcp}</p>
        ) : (
          <div className="gaolda-settings-rows">
            {mcpServers.map((srv) => (
              <div key={srv.id} className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">
                    {srv.name} ({srv.transport} · {srv.source})
                  </span>
                  <p className="gaolda-setting-desc gaolda-mono-inline">
                    {srv.transport === "stdio"
                      ? `${srv.command ?? ""} ${srv.args.join(" ")}`
                      : (srv.url ?? "")}
                  </p>
                  {mcpToolsById[srv.id] && (
                    <p className="gaolda-setting-desc">
                      Tools: {mcpToolsById[srv.id]?.map((tool) => tool.name).join(", ") || "—"}
                    </p>
                  )}
                </div>
                <div className="gaolda-actions">
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--compact"
                    disabled={busy}
                    onClick={() => void handleProbeTools(srv.id)}
                  >
                    {t.probeToolsBtn}
                  </button>
                  <button
                    type="button"
                    className="gaolda-btn gaolda-btn--danger gaolda-btn--compact"
                    disabled={busy}
                    onClick={() => void handleRemoveMcp(srv.id)}
                  >
                    {t.removeBtn}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Portable SKILL.md Catalog */}
      <div className="gaolda-settings-section">
        <h2 className="gaolda-section-heading">
          {t.skillsHeading} ({skills.length})
        </h2>
        <p className="gaolda-setting-desc">{t.skillsDesc}</p>
        {skills.length === 0 ? (
          <p className="gaolda-setting-desc">{t.emptySkills}</p>
        ) : (
          <div className="gaolda-settings-rows">
            {skills.map((skill) => (
              <div key={skill.id} className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">
                    {skill.name}{" "}
                    <span className="gaolda-pill-badge">
                      {skill.scope} ·{" "}
                      {skill.trusted ? t.trustStates.trusted : t.trustStates.untrusted}
                    </span>
                  </span>
                  <p className="gaolda-setting-desc">{skill.description}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Offline .vsix Extensions */}
      <div className="gaolda-settings-section">
        <h2 className="gaolda-section-heading">{t.vsixHeading}</h2>
        <p className="gaolda-setting-desc">{t.vsixDesc}</p>
        <div className="gaolda-inline-form">
          <input
            type="text"
            className="gaolda-input"
            aria-label={t.vsixPathLabel}
            placeholder="/Volumes/USB/extension.vsix"
            value={vsixPathInput}
            onChange={(e) => setVsixPathInput(e.target.value)}
          />
          {pickFile && (
            <button
              type="button"
              className="gaolda-btn gaolda-btn--compact"
              onClick={() => void handleBrowseVsix()}
            >
              {t.browseVsixBtn}
            </button>
          )}
          <button
            type="button"
            className="gaolda-btn gaolda-btn--primary gaolda-btn--compact"
            disabled={busy || !vsixPathInput.trim()}
            onClick={() => void handleInstallVsix()}
          >
            {t.installVsixBtn}
          </button>
        </div>

        {vsixList.length === 0 ? (
          <p className="gaolda-setting-desc">{t.emptyVsix}</p>
        ) : (
          <div className="gaolda-settings-rows">
            {vsixList.map((ext) => (
              <div key={ext.id} className="gaolda-setting-row">
                <div className="gaolda-setting-meta">
                  <span className="gaolda-setting-label">
                    {ext.displayName} ({ext.version})
                  </span>
                  <p className="gaolda-setting-desc gaolda-mono-inline">{ext.id}</p>
                </div>
                <button
                  type="button"
                  className="gaolda-btn gaolda-btn--danger gaolda-btn--compact"
                  disabled={busy}
                  onClick={() => void handleRemoveVsix(ext.id)}
                >
                  {t.removeBtn}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
