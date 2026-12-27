import { asRecord, asRecords, readNumber, readText } from './errors.ts';

export type BuildItem = { id: number; name: string; description?: string; iconPath?: string };
export type BuildPlan = { championId: number; role: string; itemIds: number[]; updatedAt: string };

export function normalizeBuildItems(raw: unknown): BuildItem[] {
  return asRecords(raw).map((entry) => {
    const image = asRecord(entry.image);
    return {
      id: readNumber(entry.id ?? entry.itemId),
      name: readText(entry.name ?? entry.displayName),
      description: typeof entry.description === 'string'
        ? entry.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        : undefined,
      iconPath: readText(entry.iconPath ?? image.full) || undefined,
    };
  }).filter((item) => item.id > 0 && item.name).sort((a, b) => a.name.localeCompare(b.name));
}
