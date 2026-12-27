import { GAMES } from '../types';
import GlassSelect from './GlassSelect';

const games = GAMES.map(({ value, label }) => ({
  value,
  label,
  icon: <img src={`/games/${value}.jpg`} className="size-7 rounded-md object-cover" alt="" />,
}));

export default function GameSelector({ value, onChange, disabled }: { value: string; onChange: (game: string) => void; disabled: boolean }) {
  return (
    <GlassSelect
      className="launch-game"
      value={value}
      onChange={onChange}
      disabled={disabled}
      options={games}
      ariaLabel="Launch game"
      menuTitle="Choose a game"
      searchable={false}
      minMenuWidth={270}
    />
  );
}
