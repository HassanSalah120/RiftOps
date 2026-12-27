import type { ReactNode } from 'react';

export type LeagueIconKind =
  | 'invite'
  | 'mastery'
  | 'spectate'
  | 'mute'
  | 'unmute'
  | 'profile'
  | 'poro'
  | 'inbox'
  | 'inspector'
  | 'remove'
  | 'accept'
  | 'friends';

/**
 * Crisp Hextech UI vector glyphs styled after the League Client's UIKit
 * metallurgy (used for action buttons instead of gameplay spell/rune sprites).
 */
export default function LeagueGameIcon({
  kind,
  size = 16,
  tone = 'gold',
  className = '',
}: {
  kind: LeagueIconKind;
  size?: number;
  tone?: 'gold' | 'cyan' | 'crimson' | 'steel';
  className?: string;
}) {
  const colorClass =
    tone === 'cyan'
      ? 'text-cyan-300'
      : tone === 'crimson'
        ? 'text-[#fda4af]'
        : tone === 'steel'
          ? 'text-[#cbd5e1]'
          : 'text-[#e5c787]';

  let glyph: ReactNode;
  switch (kind) {
    case 'invite':
      glyph = (
        <>
          <path d="M9.5 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" stroke="currentColor" strokeWidth="1.65" />
          <path d="M3 19.5c.4-3.3 3.1-5.3 6.5-5.3 1.4 0 2.7.3 3.8 1" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          <path d="M17.5 11v6M14.5 14h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
      break;
    case 'mastery':
      glyph = (
        <>
          <path d="M12 3 14.4 7.2 12 10 9.6 7.2 12 3Z" fill="currentColor" />
          <path d="M4.5 9.5 12 15.5l7.5-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6.5 14.5 12 19.2l5.5-4.7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
      break;
    case 'spectate':
      glyph = (
        <>
          <path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
          <polygon points="12,9.2 14.8,12 12,14.8 9.2,12" fill="currentColor" />
        </>
      );
      break;
    case 'mute':
      glyph = (
        <>
          <path d="M11 5.5 6.8 9H4v6h2.8L11 18.5V5.5Z" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" />
          <path d="m15.5 9.5 4.5 5M20 9.5l-4.5 5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </>
      );
      break;
    case 'unmute':
      glyph = (
        <>
          <path d="M11 5.5 6.8 9H4v6h2.8L11 18.5V5.5Z" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" />
          <path d="M15 9.5a4 4 0 0 1 0 5M17.8 7a7.5 7.5 0 0 1 0 10" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        </>
      );
      break;
    case 'profile':
    case 'poro':
      glyph = (
        <>
          <path d="M14 4.5h5.5V10" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19.5 4.5 11.5 12.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M10.5 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        </>
      );
      break;
    case 'inbox':
      glyph = (
        <>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" stroke="currentColor" strokeWidth="1.65" />
          <path d="m4 7 8 5.8L20 7" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" />
        </>
      );
      break;
    case 'inspector':
      glyph = (
        <>
          <polygon points="12,3 19,7 19,17 12,21 5,17 5,7" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="12" cy="10" r="2.5" stroke="currentColor" strokeWidth="1.55" />
          <path d="M8.5 16.5c.8-1.9 2-2.7 3.5-2.7s2.7.8 3.5 2.7" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
        </>
      );
      break;
    case 'remove':
      glyph = (
        <>
          <path d="M4.5 7h15M9.5 7V4.8h5V7" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M7 7v11.2a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V7" stroke="currentColor" strokeWidth="1.65" />
          <path d="M10.2 10.5v5.5M13.8 10.5v5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </>
      );
      break;
    case 'accept':
      glyph = (
        <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      );
      break;
    default:
      glyph = (
        <polygon points="12,3.5 19.5,12 12,20.5 4.5,12" stroke="currentColor" strokeWidth="1.7" />
      );
      break;
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`shrink-0 ${colorClass} ${className}`.trim()}
      aria-hidden="true"
    >
      {glyph}
    </svg>
  );
}
