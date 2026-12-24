import React, { useEffect, useState } from 'react';
import { CheckCircle2, GitCompare, History, Play, RefreshCw, RotateCcw, Save, Server } from 'lucide-react';
import {
  ApiClient,
  PolicyDryRunResult,
  PolicyRevisionItem,
  PolicySimulationResult,
  UpstreamStatus,
} from '../api/client';
import { RiskBadge } from '../components/RiskBadge';

interface Props {
  api: ApiClient;
  refreshSignal: number;
}

export const PoliciesPage: React.FC<Props> = ({ api, refreshSignal }) => {
  const [yaml, setYaml] = useState('');
  const [activeVersion, setActiveVersion] = useState<number>(1);
  const [revisions, setRevisions] = useState<PolicyRevisionItem[]>([]);
  const [upstreams, setUpstreams] = useState<UpstreamStatus[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [simRole, setSimRole] = useState('operator');
  const [simTool, setSimTool] = useState('demo__delete_record');
  const [simArgs, setSimArgs] = useState('{"table": "orders", "id": 42}');
  const [simResult, setSimResult] = useState<PolicySimulationResult | null>(null);
  const [dryRunResult, setDryRunResult] = useState<PolicyDryRunResult | null>(null);

  const load = async () => {
    try {
      const [pol, revs, ups] = await Promise.all([
        api.getPolicy(),
        api.listPolicyRevisions(10),
        api.listUpstreams(),
      ]);
      setYaml(pol.yaml);
      setActiveVersion(pol.version);
      setRevisions(revs.items);
      setUpstreams(ups.items);
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  useEffect(() => {
    void load();
  }, [refreshSignal]);

  const handleValidate = async () => {
    setStatusMsg(null);
    try {
      const res = await api.validatePolicy(yaml);
      if (res.valid) {
        setStatusMsg({ kind: 'ok', text: `YAML is valid (${res.rulesCount ?? 0} rules).` });
      } else {
        setStatusMsg({ kind: 'err', text: res.error ?? 'Invalid YAML' });
      }
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleSave = async () => {
    setStatusMsg(null);
    try {
      const res = await api.savePolicy(yaml);
      setStatusMsg({
        kind: 'ok',
        text: `Policy v${res.version ?? '?'} saved, persisted to SQLite, and hot-reloaded (${res.rulesCount ?? 0} rules).`,
      });
      await load();
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleSimulate = async () => {
    setStatusMsg(null);
    try {
      const parsedArgs = simArgs.trim() ? (JSON.parse(simArgs) as Record<string, unknown>) : {};
      const res = await api.simulatePolicy(simRole, simTool, parsedArgs, yaml);
      setSimResult(res);
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleDryRun = async () => {
    setStatusMsg(null);
    try {
      const res = await api.dryRunPolicy(yaml, 500);
      setDryRunResult(res);
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleRollback = async (revisionId: number) => {
    setStatusMsg(null);
    try {
      const res = await api.rollbackPolicy(revisionId);
      setStatusMsg({
        kind: 'ok',
        text: `Rolled back to revision v${res.rolledBackFrom} (now active as v${res.activeVersion}).`,
      });
      await load();
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleReconnect = async (id: string) => {
    try {
      await api.reconnectUpstream(id);
      await load();
    } catch (e) {
      setStatusMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="p-6 max-w-7xl w-full mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900">Policies & Playground</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Active policy <span className="font-mono font-semibold text-zinc-700">v{activeVersion}</span> — edit YAML, inspect rule-by-rule evaluation, replay historical audit logs before rollout, or rollback revisions.
          </p>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-md border text-xs ${
            statusMsg.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-800">Policy YAML (v{activeVersion})</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleValidate()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 hover:bg-zinc-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Validate
                </button>
                <button
                  onClick={() => void handleDryRun()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  Impact Dry Run
                </button>
                <button
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save & Hot Reload
                </button>
              </div>
            </div>
            <textarea
              value={yaml}
              onChange={(e) => setYaml(e.target.value)}
              rows={20}
              spellCheck={false}
              className="w-full font-mono text-xs bg-zinc-950 text-zinc-100 p-3 rounded-md border border-zinc-800 focus:outline-none focus:border-zinc-500"
            />
          </div>

          {dryRunResult && (
            <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-800">
                  Policy Change Impact Analysis ({dryRunResult.totalReplayed} historical requests)
                </h2>
                <span className="text-xs font-mono text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                  {dryRunResult.changedDecisions} changed decisions
                </span>
              </div>
              {dryRunResult.unreplayableRedacted > 0 && (
                <div className="text-xs text-zinc-500">
                  Note: {dryRunResult.unreplayableRedacted} historical request(s) contained redacted arguments; regex argument rules may evaluate differently on unredacted payloads.
                </div>
              )}
              <div className="grid grid-cols-3 gap-3 text-xs">
                {(['allow', 'approval', 'deny'] as const).map((k) => (
                  <div key={k} className="p-2.5 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-between">
                    <RiskBadge value={k} />
                    <span className="font-mono text-zinc-700">
                      {dryRunResult.before[k]} → <strong>{dryRunResult.after[k]}</strong>
                    </span>
                  </div>
                ))}
              </div>
              {dryRunResult.sampleChanges.length > 0 && (
                <div className="space-y-1 max-h-48 overflow-auto border-t border-zinc-100 pt-2">
                  {dryRunResult.sampleChanges.map((ch) => (
                    <div key={ch.auditId} className="flex items-center justify-between text-xs font-mono py-1 border-b border-zinc-100 last:border-b-0">
                      <span className="text-zinc-700">{ch.role} · {ch.toolName}</span>
                      <span className="flex items-center gap-1.5">
                        <RiskBadge value={ch.beforeAction} />
                        <span className="text-zinc-400">→</span>
                        <RiskBadge value={ch.afterAction} />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
              <History className="w-4 h-4 text-zinc-500" />
              Policy Revisions ({revisions.length})
            </h2>
            <div className="space-y-1.5">
              {revisions.map((rev) => (
                <div key={rev.id} className="flex items-center justify-between text-xs p-2 rounded border border-zinc-200">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-zinc-900">v{rev.id}</span>
                    {rev.id === activeVersion && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        active
                      </span>
                    )}
                    <span className="text-zinc-500">by {rev.updated_by}</span>
                    <span className="text-zinc-400">{new Date(rev.created_at).toLocaleString()}</span>
                  </div>
                  {rev.id !== activeVersion && (
                    <button
                      onClick={() => void handleRollback(rev.id)}
                      className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-900 underline"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rollback
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-800">Policy Playground</h2>
            <div className="space-y-2 text-xs">
              <div>
                <label className="text-zinc-500 block mb-1">Role</label>
                <input
                  value={simRole}
                  onChange={(e) => setSimRole(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="text-zinc-500 block mb-1">Namespaced Tool</label>
                <input
                  value={simTool}
                  onChange={(e) => setSimTool(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="text-zinc-500 block mb-1">Arguments (JSON)</label>
                <textarea
                  rows={3}
                  value={simArgs}
                  onChange={(e) => setSimArgs(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-md font-mono"
                />
              </div>
              <button
                onClick={() => void handleSimulate()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800"
              >
                <Play className="w-3.5 h-3.5" />
                Run Simulation
              </button>
            </div>

            {simResult && (
              <div className="p-3 rounded-md bg-zinc-50 border border-zinc-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Decision</span>
                  <RiskBadge value={simResult.action} />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Matched Rule</span>
                  <span className="font-mono">{simResult.ruleId ?? 'default'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Visible in tools/list</span>
                  <span className="font-mono">{simResult.visibleInList ? 'yes' : 'no'}</span>
                </div>
                <div className="text-zinc-600 pt-1 border-t border-zinc-200">{simResult.reason}</div>
                {simResult.steps && simResult.steps.length > 0 && (
                  <div className="pt-2 border-t border-zinc-200 space-y-1">
                    <div className="text-[11px] font-semibold text-zinc-500 uppercase">Rule Trace</div>
                    {simResult.steps.map((st) => (
                      <div key={st.ruleId} className="text-[11px] font-mono flex flex-col gap-0.5 py-1 border-b border-zinc-100 last:border-b-0">
                        <div className="flex items-center justify-between">
                          <span className={st.matched ? 'text-emerald-700 font-semibold' : 'text-zinc-500'}>
                            {st.matched ? '✓' : '·'} {st.ruleId} (p={st.priority})
                          </span>
                          <RiskBadge value={st.action} />
                        </div>
                        {st.skipReason && <span className="text-zinc-400 pl-3">{st.skipReason}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
              <Server className="w-4 h-4 text-zinc-500" />
              Upstream MCP Servers ({upstreams.length})
            </h2>
            {upstreams.length === 0 ? (
              <div className="text-xs text-zinc-400">No upstreams configured.</div>
            ) : (
              <div className="space-y-2.5">
                {upstreams.map((u) => (
                  <div key={u.id} className="p-3 rounded-md border border-zinc-200 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-zinc-900">{u.id}</span>
                      <RiskBadge value={u.connected ? 'ok' : 'error'} />
                    </div>
                    <div className="text-zinc-500 flex items-center justify-between">
                      <span>{u.transport} · {u.toolCount} tools</span>
                      <button
                        onClick={() => void handleReconnect(u.id)}
                        className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-900 underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Reconnect
                      </button>
                    </div>
                    {u.lastError && <div className="text-rose-600 font-mono text-[11px]">{u.lastError}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
