export function formatUptime(seconds: number): string {
  if (seconds <= 0) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function latencyColor(ms: number): string {
  if (ms <= 0) return '#9ba6b8';
  if (ms < 50) return '#10b981';
  if (ms < 150) return '#f59e0b';
  return '#f43f5e';
}

export function statusColor(status: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'online' || s === 'up' || s === 'normal') return '#10b981';
  if (s === 'degraded' || s === 'partial') return '#f59e0b';
  if (s === 'outage' || s === 'down' || s === 'major') return '#f43f5e';
  return '#9ba6b8';
}

export function performanceLabel(health: {
  connected: boolean;
  latencyMs: number;
  memoryMB: number;
  cpuPercent: number;
} | null): { label: string; color: string } {
  if (!health?.connected) return { label: 'Offline', color: '#9ba6b8' };
  const underPressure = health.latencyMs > 150 || health.cpuPercent > 85 || health.memoryMB > 1800;
  const watch = health.latencyMs > 50 || health.cpuPercent > 55 || health.memoryMB > 1200;
  if (underPressure) return { label: 'Needs attention', color: '#f43f5e' };
  if (watch) return { label: 'Watch', color: '#f59e0b' };
  return { label: 'Healthy', color: '#10b981' };
}
