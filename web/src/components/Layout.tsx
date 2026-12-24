import React from 'react';
import { ShieldCheck, ListChecks, FileCode2, KeyRound, Radio } from 'lucide-react';

export type NavTab = 'approvals' | 'audit' | 'policies' | 'keys';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingCount: number;
  sseConnected: boolean;
  onLogout: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onSelectTab,
  pendingCount,
  sseConnected,
  onLogout,
  children,
}) => {
  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'approvals', label: 'Approval Queue', icon: <ShieldCheck className="w-4 h-4" />, badge: pendingCount },
    { id: 'audit', label: 'Audit Replay', icon: <ListChecks className="w-4 h-4" /> },
    { id: 'policies', label: 'Policies & Upstreams', icon: <FileCode2 className="w-4 h-4" /> },
    { id: 'keys', label: 'API Keys', icon: <KeyRound className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex bg-zinc-50 text-zinc-900">
      <aside className="w-60 bg-white border-r border-zinc-200 flex flex-col">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-zinc-200">
          <div className="w-7 h-7 rounded-md bg-zinc-900 text-white flex items-center justify-center font-mono text-xs font-bold">
            MG
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">mcp-gate</div>
            <div className="text-[11px] text-zinc-500">MCP Governance Proxy</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-sm transition-colors ${
                  active
                    ? 'bg-zinc-900 text-white font-medium'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded-full font-semibold ${
                      active ? 'bg-amber-400 text-zinc-950' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-zinc-200 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="flex items-center gap-1.5">
              <Radio className={`w-3.5 h-3.5 ${sseConnected ? 'text-emerald-500' : 'text-zinc-400'}`} />
              {sseConnected ? 'Live SSE Connected' : 'SSE Disconnected'}
            </span>
          </div>
          <button
            onClick={onLogout}
            className="w-full text-left text-xs text-zinc-500 hover:text-zinc-900 underline"
          >
            Switch Admin Token
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 flex flex-col">
        {children}
      </main>
    </div>
  );
};
