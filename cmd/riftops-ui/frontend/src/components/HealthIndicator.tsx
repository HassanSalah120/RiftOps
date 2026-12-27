import { useCallback, useEffect, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import { RefreshCw, Server, Wifi, WifiOff } from 'lucide-react';
import { fetchServerStatus, type ServerStatusItem } from '../api';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { formatUptime, latencyColor, performanceLabel, statusColor } from '../lib/clientTelemetry';

export default function HealthIndicator() {
  const [serverStatus, setServerStatus] = useState<ServerStatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [latencyHistory, setLatencyHistory] = useState<number[]>([]);
  const { health, refresh: refreshConnection, pageVisible, performanceMode } = useLCUConnection();
  const performance = performanceLabel(health);

  useEffect(() => {
    if (!health?.connected || health.latencyMs <= 0) return;
    setLatencyHistory((current) => [...current, health.latencyMs].slice(-18));
  }, [health?.connected, health?.latencyMs]);

  const refresh = useCallback(async (includeClient = false) => {
    if (!pageVisible) return;
    setLoading(true);
    try {
      const [, s] = await Promise.all([
        includeClient ? refreshConnection() : Promise.resolve(),
        fetchServerStatus('NA').catch(() => []),
      ]);
      setServerStatus(Array.isArray(s) ? s : []);
    } finally {
      setLoading(false);
    }
  }, [pageVisible, refreshConnection]);

  const healthInterval = performanceMode === 'fast' ? 45000 : performanceMode === 'quiet' ? 120000 : 90000;
  useEffect(() => { void refresh(false); }, [refresh]);
  usePolling(() => refresh(false), healthInterval, pageVisible);

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 border ${
              health?.connected
                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-400'
                : 'bg-white/[0.04] border-white/[0.08] text-[#9ba6b8]'
            }`}
          >
            {health?.connected ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </span>
          <div className="min-w-0">
            <div className="font-bold text-slate-50 truncate">
              {health?.connected ? 'League Client Connected' : 'League Client Offline'}
            </div>
            <div className="text-[11px] text-[#9ba6b8]">
              {health?.connected ? 'Local LCU telemetry link' : 'Launch League to connect'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/[0.05] border border-white/[0.08]"
            style={{ color: performance.color }}
          >
            {performance.label}
          </span>
          <button
            type="button"
            onClick={() => void refresh(true)}
            disabled={loading}
            className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#9ba6b8] hover:text-slate-50 cursor-pointer disabled:opacity-45"
            aria-label="Refresh League connection"
            title="Refresh League connection"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {health?.connected && (
        <div className="grid grid-cols-4 gap-1.5 text-center tabular-nums">
          <div className="ro-subtile rounded-xl px-2 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[#9ba6b8]">Latency</div>
            <div className="font-bold mt-0.5" style={{ color: latencyColor(health.latencyMs) }}>
              {health.latencyMs > 0 ? `${health.latencyMs}ms` : '—'}
            </div>
          </div>
          <div className="ro-subtile rounded-xl px-2 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[#9ba6b8]">Uptime</div>
            <div className="font-bold text-slate-50 mt-0.5">{health.uptime > 0 ? formatUptime(health.uptime) : '—'}</div>
          </div>
          <div className="ro-subtile rounded-xl px-2 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[#9ba6b8]">CPU</div>
            <div className="font-bold text-slate-50 mt-0.5">{health.cpuPercent > 0 ? `${health.cpuPercent.toFixed(1)}%` : '—'}</div>
          </div>
          <div className="ro-subtile rounded-xl px-2 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[#9ba6b8]">Memory</div>
            <div className="font-bold text-slate-50 mt-0.5">{health.memoryMB > 0 ? `${health.memoryMB}MB` : '—'}</div>
          </div>
        </div>
      )}

      {latencyHistory.length > 1 && (
        <div className="ro-subtile rounded-xl p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ba6b8]">LCU latency history</span>
            <strong className="font-mono tabular-nums" style={{ color: latencyColor(latencyHistory[latencyHistory.length - 1]) }}>
              {latencyHistory[latencyHistory.length - 1]}ms
            </strong>
          </div>
          <div className="flex items-end gap-1 h-5" aria-label="LCU latency history">
            {latencyHistory.map((value, index) => (
              <span
                key={`${value}-${index}`}
                className="flex-1 min-w-[2px] rounded-sm"
                style={{
                  height: `${Math.max(18, Math.min(100, value / 2))}%`,
                  background: latencyColor(value),
                  opacity: index === latencyHistory.length - 1 ? 1 : 0.55,
                }}
              />
            ))}
          </div>
        </div>
      )}

      {serverStatus.length > 0 && (
        <div className="ro-subtile rounded-xl p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9ba6b8]">
            <Server className="w-3.5 h-3.5" />
            <span>Riot Server Status</span>
          </div>
          <div className="space-y-1">
            {serverStatus.slice(0, 4).map((s, i) => (
              <div key={i} className="flex items-center justify-between text-[11px]">
                <span className="text-[#cbd5e1]">{s.server_name || `Server ${i + 1}`}</span>
                <span className="flex items-center gap-1.5 font-medium" style={{ color: statusColor(s.status) }}>
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: statusColor(s.status) }} />
                  <span>{s.status}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
