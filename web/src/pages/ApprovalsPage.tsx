import React, { useEffect, useState } from 'react';
import { Check, X, Clock, RefreshCw } from 'lucide-react';
import { ApiClient, ApprovalItem } from '../api/client';
import { RiskBadge } from '../components/RiskBadge';
import { JsonViewer } from '../components/JsonViewer';

interface Props {
  api: ApiClient;
  refreshSignal: number;
  onChanged: () => void;
}

function formatRemaining(expiresAt: string, nowMs: number): string {
  const diffSec = Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return 'expired';
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const ApprovalsPage: React.FC<Props> = ({ api, refreshSignal, onChanged }) => {
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listApprovals(filter);
      setItems(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [filter, refreshSignal]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const decide = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    setError(null);
    try {
      await api.decideApproval(id, action, notes[id]?.trim() || undefined);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="p-6 max-w-6xl w-full mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900">Approval Queue</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Human-in-the-loop gate for high-risk MCP tool invocations. Pending requests suspend until approved, rejected, or expired.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-zinc-200 bg-white p-0.5 text-xs">
            <button
              onClick={() => setFilter('pending')}
              className={`px-3 py-1 rounded ${filter === 'pending' ? 'bg-zinc-900 text-white font-medium' : 'text-zinc-600 hover:text-zinc-900'}`}
            >
              Pending
            </button>
            <button
              onClick={() => setFilter('all')}
              className={`px-3 py-1 rounded ${filter === 'all' ? 'bg-zinc-900 text-white font-medium' : 'text-zinc-600 hover:text-zinc-900'}`}
            >
              All History
            </button>
          </div>
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 bg-white hover:bg-zinc-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-lg p-10 text-center">
          <div className="text-sm font-medium text-zinc-700">
            {filter === 'pending' ? 'No pending approval requests' : 'No approval records yet'}
          </div>
          <p className="text-xs text-zinc-500 mt-1">
            Tool calls matching a policy rule with <code className="font-mono">action: approval</code> will appear here in real time.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isPending = item.status === 'pending';
            return (
              <div key={item.id} className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <RiskBadge value={item.status} />
                    <span className="font-mono text-sm font-semibold text-zinc-900">{item.tool_name}</span>
                    <span className="text-xs text-zinc-500">
                      by <span className="font-medium text-zinc-700">{item.caller_name}</span> ({item.role})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-zinc-500">
                    {item.rule_id && (
                      <span className="font-mono bg-zinc-100 px-2 py-0.5 rounded text-zinc-700">
                        rule: {item.rule_id}
                      </span>
                    )}
                    {isPending ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                        <Clock className="w-3.5 h-3.5" />
                        Expires in {formatRemaining(item.expires_at, nowMs)}
                      </span>
                    ) : (
                      <span>{item.decided_at ? new Date(item.decided_at).toLocaleString() : new Date(item.created_at).toLocaleString()}</span>
                    )}
                  </div>
                </div>

                {item.summary && (
                  <div className="text-xs text-zinc-800 bg-amber-50/60 border border-amber-200/80 rounded px-3 py-2 font-medium">
                    {item.summary}
                  </div>
                )}

                {item.reason && !item.summary && (
                  <div className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded px-3 py-1.5">
                    {item.reason}
                  </div>
                )}

                {item.execution_error && (
                  <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-1.5 font-mono">
                    Execution error: {item.execution_error}
                  </div>
                )}

                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 mb-1">
                    Redacted Arguments
                  </div>
                  <JsonViewer raw={item.args_redacted_json} />
                </div>

                {isPending ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={notes[item.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="Optional reviewer note..."
                      className="flex-1 min-w-52 px-3 py-1.5 text-xs border border-zinc-200 rounded-md focus:outline-none focus:border-zinc-400"
                    />
                    <button
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500 flex items-center gap-3">
                    {item.decided_by && <span>Decided by: <strong className="text-zinc-700">{item.decided_by}</strong></span>}
                    {item.decision_note && <span>Note: {item.decision_note}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
