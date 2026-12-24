import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiClient } from './api/client';
import { Layout, NavTab } from './components/Layout';
import { useSSE } from './hooks/useSSE';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AuditPage } from './pages/AuditPage';
import { PoliciesPage } from './pages/PoliciesPage';
import { KeysPage } from './pages/KeysPage';

const TOKEN_STORAGE_KEY = 'mcp_gate_admin_token';

export const App: React.FC = () => {
  const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_STORAGE_KEY) ?? '');
  const [tokenInput, setTokenInput] = useState('');
  const [activeTab, setActiveTab] = useState<NavTab>('approvals');
  const [pendingCount, setPendingCount] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const api = useMemo(() => new ApiClient(token), [token]);

  const refreshPendingCount = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listApprovals('pending');
      setPendingCount(res.items.length);
    } catch {
      // Ignore transient errors
    }
  }, [api, token]);

  useEffect(() => {
    void refreshPendingCount();
  }, [refreshPendingCount, refreshSignal]);

  const handleSSE = useCallback(() => {
    setRefreshSignal((n) => n + 1);
  }, []);

  const sseConnected = useSSE(token, handleSSE);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    localStorage.setItem(TOKEN_STORAGE_KEY, cleaned);
    setToken(cleaned);
  };

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken('');
    setTokenInput('');
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm bg-white border border-zinc-200 rounded-lg p-6 space-y-4 shadow-xs"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-zinc-900 text-white flex items-center justify-center font-mono text-xs font-bold">
              MG
            </div>
            <div>
              <h1 className="text-sm font-semibold text-zinc-900">mcp-gate Console</h1>
              <p className="text-xs text-zinc-500">Enter your MCP_GATE_ADMIN_TOKEN to continue</p>
            </div>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Admin Token</label>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="dev-admin-token"
              className="w-full px-3 py-2 text-xs font-mono border border-zinc-200 rounded-md focus:outline-none focus:border-zinc-500"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      pendingCount={pendingCount}
      sseConnected={sseConnected}
      onLogout={handleLogout}
    >
      {activeTab === 'approvals' && (
        <ApprovalsPage
          api={api}
          refreshSignal={refreshSignal}
          onChanged={() => setRefreshSignal((n) => n + 1)}
        />
      )}
      {activeTab === 'audit' && <AuditPage api={api} refreshSignal={refreshSignal} />}
      {activeTab === 'policies' && <PoliciesPage api={api} refreshSignal={refreshSignal} />}
      {activeTab === 'keys' && <KeysPage api={api} />}
    </Layout>
  );
};
