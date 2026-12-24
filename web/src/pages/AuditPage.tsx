import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Search, X } from 'lucide-react';
import { ApiClient, AuditItem, AuditStats } from '../api/client';
import { RiskBadge } from '../components/RiskBadge';
import { JsonViewer } from '../components/JsonViewer';

interface Props {
  api: ApiClient;
  refreshSignal: number;
}

export const AuditPage: React.FC<Props> = ({ api, refreshSignal }) => {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<AuditStats | null>(null);
  const [selected, setSelected] = useState<AuditItem | null>(null);
  const [toolFilter, setToolFilter] = useState('');
  const [decisionFilter, setDecisionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, statsRes] = await Promise.all([
        api.listAudit({
          tool: toolFilter.trim() || undefined,
          decision: decisionFilter || undefined,
          status: statusFilter || undefined,
          limit: 100,
        }),
        api.getAuditStats(),
      ]);
      setItems(listRes.items);
      setTotal(listRes.total);
      setStats(statsRes);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [decisionFilter, statusFilter, refreshSignal]);

  const handleExport = async () => {
    try {
      await api.downloadAuditJsonl();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="p-6 max-w-7xl w-full mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900">Audit Replay</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Every MCP tool call is recorded with redacted arguments/results and exportable to JSONL for agent-trace-viewer.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSONL
          </button>
          <button
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 bg-white hover:bg-zinc-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white border border-zinc-200 rounded-lg p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">Total Calls</div>
            <div className="text-2xl font-semibold text-zinc-900 mt-1 font-mono">{stats.total}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-lg p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">Blocked / Denied</div>
            <div className="text-2xl font-semibold text-rose-600 mt-1 font-mono">{stats.blocked}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-lg p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">Pending Approvals</div>
            <div className="text-2xl font-semibold text-amber-600 mt-1 font-mono">{stats.pendingApprovals}</div>
          </div>
          <div className="bg-white border border-zinc-200 rounded-lg p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">P95 Latency</div>
            <div className="text-2xl font-semibold text-zinc-900 mt-1 font-mono">{stats.p95DurationMs} ms</div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 bg-white border border-zinc-200 rounded-lg p-3">
        <div className="relative flex-1 min-w-52">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={toolFilter}
            onChange={(e) => setToolFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void load()}
            placeholder="Filter by tool name (press Enter)..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-zinc-200 rounded-md focus:outline-none focus:border-zinc-400"
          />
        </div>
        <select
          value={decisionFilter}
          onChange={(e) => setDecisionFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-zinc-200 rounded-md bg-white"
        >
          <option value="">All Decisions</option>
          <option value="allow">allow</option>
          <option value="approval">approval</option>
          <option value="deny">deny</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-zinc-200 rounded-md bg-white"
        >
          <option value="">All Statuses</option>
          <option value="ok">ok</option>
          <option value="blocked">blocked</option>
          <option value="error">error</option>
          <option value="timeout">timeout</option>
          <option value="rate_limited">rate_limited</option>
        </select>
        <span className="text-xs text-zinc-500 ml-auto">{total} records</span>
      </div>

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className={`${selected ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white border border-zinc-200 rounded-lg overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Caller</th>
                  <th className="py-2.5 px-3 font-medium">Tool</th>
                  <th className="py-2.5 px-3 font-medium">Decision</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-zinc-400">
                      No audit logs match the current filter.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelected(item)}
                      className={`cursor-pointer transition-colors ${
                        selected?.id === item.id ? 'bg-zinc-100' : 'hover:bg-zinc-50'
                      }`}
                    >
                      <td className="py-2 px-3 font-mono text-zinc-500 whitespace-nowrap">
                        {new Date(item.ts).toLocaleTimeString()}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="font-medium text-zinc-800">{item.caller_name}</span>
                        <span className="text-zinc-400 ml-1">({item.role})</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-zinc-900">{item.tool_name}</td>
                      <td className="py-2 px-3">
                        <RiskBadge value={item.decision} />
                      </td>
                      <td className="py-2 px-3">
                        <RiskBadge value={item.status} />
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-zinc-600">{item.duration_ms} ms</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {selected && (
          <div className="bg-white border border-zinc-200 rounded-lg p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <div className="font-mono text-xs font-semibold text-zinc-900 truncate">{selected.tool_name}</div>
              <button onClick={() => setSelected(null)} className="text-zinc-400 hover:text-zinc-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-zinc-400 block">Audit ID</span>
                <span className="font-mono">{selected.id}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">Trace ID</span>
                <span className="font-mono">{selected.trace_id}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">Rule</span>
                <span className="font-mono">{selected.rule_id ?? '—'}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">Redactions</span>
                <span className="font-mono">{selected.redaction_hits}</span>
              </div>
            </div>
            {selected.error_msg && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {selected.error_msg}
              </div>
            )}
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 mb-1">
                Arguments (Redacted)
              </div>
              <JsonViewer raw={selected.args_redacted_json} />
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 mb-1">
                Result (Redacted)
              </div>
              <JsonViewer raw={selected.result_redacted_json} emptyLabel="No result payload" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
