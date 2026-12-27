import { Images, Layers3, UserRound } from 'lucide-react';
import { useState } from 'react';
import { WorkspaceSwitcher } from '../components/DesignPrimitives';
import { StateBanner } from '../components/StatePrimitives';
import ProfileStudio from './ProfileStudio';
import LeagueLoadoutsPanel from '../components/LeagueLoadoutsPanel';
import SkinShowcase from '../components/SkinShowcase';

type CollectionView = 'library' | 'profile' | 'loadouts';

const OPTIONS = [
  { value: 'library' as const, label: 'Skin library', description: 'Owned, missing, shards & wishlist', icon: Images },
  { value: 'profile' as const, label: 'Profile studio', description: 'Background & profile icon', icon: UserRound },
  { value: 'loadouts' as const, label: 'League loadouts', description: 'Inspect account cosmetics', icon: Layers3 },
];

export default function CollectionWorkspace({ remoteClient = false }: { remoteClient?: boolean }) {
  const [view, setView] = useState<CollectionView>('library');
  return (
    <div className="collection-workspace">
      {remoteClient ? (
        <div className="mb-3">
          <StateBanner
            kind="permission"
            compact
            message="Phone companion shows your Skin library read-only. Profile Studio and League Loadouts are available on the desktop app."
          />
        </div>
      ) : (
        <WorkspaceSwitcher value={view} options={OPTIONS} onChange={setView} label="Collection workspaces" />
      )}
      <div className="collection-workspace__body">{remoteClient || view === 'library' ? <SkinShowcase remoteReadOnly={remoteClient} /> : view === 'profile' ? <ProfileStudio /> : <LeagueLoadoutsPanel />}</div>
    </div>
  );
}
