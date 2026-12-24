import React, { useEffect, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { ApiClient, ApiKeyItem } from '../api/client';
import { RiskBadge } from '../components/RiskBadge';

interface Props {
  api: ApiClient;
}

export const KeysPage: React.FC<Props> = ({ api }) => {
  const [items, setItems] = useState<ApiKeyItem[]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('operator');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const res = await api.listKeys();
      setItems(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    try {
      const res = await api.createKey(name.trim(), role);
      setNewKey(res.rawKey);
      setName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    try {
      await api.revokeKey(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="p-6 max-w-5xl w-full mx-auto space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-zinc-900">Caller API Keys</h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Issue role-bound caller keys for MCP clients (Claude Desktop, Cursor, CI agents). Raw keys are shown once and stored only as SHA-256 hashes.
        </p>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="bg-white border border-zinc-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-48">
          <label className="text-xs text-zinc-500 block mb-1">Key Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. cursor-dev"
            className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-md focus:outline-none focus:border-zinc-400"
          />
        </div>
        <div className="w-40">
          <label className="text-xs text-zinc-500 block mb-1">RBAC Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded-md bg-white"
          >
            <option value="analyst">analyst</option>
            <option value="operator">operator</option>
            <option value="admin">admin</option>
          </select>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800"
        >
          <Plus className="w-3.5 h-3.5" />
          Issue Key
        </button>
      </form>

      {newKey && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
          <div className="text-xs font-semibold text-amber-900">
            Copy this key now — it will not be shown again:
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 font-mono text-xs bg-white px-3 py-2 rounded border border-amber-200 break-all">
              {newKey}
            </code>
            <button
              onClick={() => void navigator.clipboard.writeText(newKey)}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded bg-amber-900 text-white hover:bg-amber-800"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>
      )}

      <div className="bg-white border border-zinc-200 rounded-lg overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
            <tr>
              <th className="py-2.5 px-3 font-medium">Name</th>
              <th className="py-2.5 px-3 font-medium">Prefix</th>
              <th className="py-2.5 px-3 font-medium">Role</th>
              <th className="py-2.5 px-3 font-medium">Status</th>
              <th className="py-2.5 px-3 font-medium">Last Used</th>
              <th className="py-2.5 px-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-zinc-400">
                  No caller API keys created yet.
                </td>
              </tr>
            ) : (
              items.map((k) => (
                <tr key={k.id}>
                  <td className="py-2.5 px-3 font-medium text-zinc-900">{k.name}</td>
                  <td className="py-2.5 px-3 font-mono text-zinc-600">{k.key_prefix}…</td>
                  <td className="py-2.5 px-3 font-mono text-zinc-700">{k.role}</td>
                  <td className="py-2.5 px-3">
                    <RiskBadge value={k.enabled ? 'ok' : 'blocked'} />
                  </td>
                  <td className="py-2.5 px-3 text-zinc-500">
                    {k.last_used_at ? new Date(k.last_used_at).toLocaleString() : 'Never'}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {k.enabled ? (
                      <button
                        onClick={() => void handleRevoke(k.id)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Revoke
                      </button>
                    ) : (
                      <span className="text-zinc-400">Revoked</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
