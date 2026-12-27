export interface BrowserShortcutInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  editable: boolean;
}

/**
 * Returns true when a keyboard event matches a core-browser shortcut that
 * should be suppressed inside the embedded desktop shell.
 */
export function shouldBlockBrowserShortcut(input: BrowserShortcutInput): boolean {
  const key = input.key.toLowerCase();
  const mod = input.ctrlKey || input.metaKey;

  if (input.key === 'F3' || input.key === 'F5' || input.key === 'F7' || input.key === 'F12') {
    return true;
  }
  if (input.altKey && (input.key === 'ArrowLeft' || input.key === 'ArrowRight')) {
    return true;
  }
  if (!mod) return false;

  if (key === 'k') return false;
  if (key === 'r' || key === 'p' || key === 's' || key === 'u' || key === 'f' || key === 'g') {
    return true;
  }
  if (key === '+' || key === '=' || key === '-' || key === '_') {
    return true;
  }
  if (!input.editable && key === '0') {
    return true;
  }
  if (input.shiftKey && (key === 'i' || key === 'j' || key === 'c')) {
    return true;
  }
  return false;
}

/**
 * Extracts an external HTTPS URL to open in the user's system browser instead
 * of spawning an in-app browser popup window.
 */
export function externalHttpsTarget(rawHref: string, baseURL: string): string {
  if (!rawHref.trim()) return '';
  try {
    const base = new URL(baseURL);
    const parsed = new URL(rawHref, base);
    if (parsed.protocol === 'https:' && parsed.origin !== base.origin) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}
