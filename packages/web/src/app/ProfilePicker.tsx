/**
 * The active-profile picker in the top bar. Profiles keep learning progress apart; they have no
 * password, which the menu says plainly.
 */
import { UserRound, Users } from 'lucide-react';
import { PROFILES_NOTICE } from '@codesplainer/shared';
import { openDialog, switchProfile, useAppStore } from '../store';
import { Menu, type MenuItem } from '../ui';

export function ProfilePicker() {
  const profiles = useAppStore((s) => s.profiles);
  const profileId = useAppStore((s) => s.profileId);
  const active = profiles.find((p) => p.id === profileId);
  if (!active) return null;
  const items: MenuItem[] = [
    { type: 'label', id: 'title', label: 'Profiles' },
    ...profiles.map<MenuItem>((p) => ({
      id: p.id,
      label: p.name,
      icon: UserRound,
      checked: p.id === profileId,
      onSelect: () => void switchProfile(p.id),
    })),
    { type: 'separator', id: 'sep' },
    {
      id: 'manage',
      label: 'Manage profiles…',
      icon: Users,
      onSelect: () => openDialog({ type: 'profiles' }),
    },
    { type: 'label', id: 'notice', label: PROFILES_NOTICE },
  ];
  return (
    <Menu items={items} align="end" minWidth={260}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={`Profile: ${active.name}`}
        title={PROFILES_NOTICE}
        className="inline-flex h-7 max-w-[16ch] items-center gap-1.5 rounded-full border border-border pr-2.5 pl-1 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
      >
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[0.6875rem] font-semibold text-accent"
        >
          {active.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="truncate">{active.name}</span>
      </button>
    </Menu>
  );
}
