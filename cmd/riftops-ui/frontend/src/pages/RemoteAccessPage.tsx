import { RadioTower, ShieldCheck } from 'lucide-react';
import { StatusBadge } from '../components/DesignPrimitives';
import PageHeader from '../components/PageHeader';
import RemoteAccessCard from '../components/RemoteAccessCard';

export default function RemoteAccessPage({ showToast, remoteClient = false }: { showToast: (message: string, type?: 'info' | 'success' | 'error') => void; remoteClient?: boolean }) {
  return (
    <div className="remote-page">
      <PageHeader
        variant="workspace"
        icon={RadioTower}
        eyebrow="PHONE CONTROL"
        title="Phone Companion"
        description="Pair, inspect, and revoke phone sessions from one controlled workspace."
        meta={<StatusBadge tone={remoteClient ? 'neutral' : 'gold'} icon={ShieldCheck}>{remoteClient ? 'Read-only phone session' : 'Desktop administration'}</StatusBadge>}
      />
      <RemoteAccessCard showToast={showToast} />
    </div>
  );
}
