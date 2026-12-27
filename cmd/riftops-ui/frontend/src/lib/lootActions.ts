import { asRecord, readText } from './errors.ts';

export function recipeActionLabel(recipe: unknown): string {
  const record = asRecord(recipe);
  const value = `${readText(record.type)} ${readText(record.recipeName)} ${readText(record.name)}`.toLowerCase();
  if (value.includes('reroll') || value.includes('re-roll')) return 'Reroll';
  if (value.includes('disenchant')) return 'Disenchant';
  if (value.includes('open') || value.includes('unlock')) return 'Open';
  if (value.includes('upgrade')) return 'Upgrade';
  return 'Craft';
}
