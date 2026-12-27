/** Order scoreboard teams with the signed-in team first. Every other team id is kept. */
export function orderedTeamIDs(participants: Array<{ teamId?: unknown }>, localTeamId: number): number[] {
  const ids: number[] = [];
  const add = (value: unknown) => {
    const id = Number(value);
    if (!Number.isFinite(id) || ids.includes(id)) return;
    ids.push(id);
  };
  add(localTeamId);
  participants.forEach((entry) => add(entry?.teamId));
  return ids.filter((id) => participants.some((entry) => Number(entry?.teamId) === id));
}
