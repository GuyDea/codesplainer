/** Manage local profiles: create, rename, delete. Profiles have no password. */
import { useState, type FormEvent } from 'react';
import { Plus, Trash2, UserRound } from 'lucide-react';
import { PROFILE_NAME_CHARS, PROFILES_NOTICE } from '@codesplainer/shared';
import { api } from '../lib/api';
import {
  confirmAction,
  createProfile,
  deleteProfile,
  renameProfile,
  switchProfile,
  useAppStore,
} from '../store';
import { Badge, Button, Dialog, IconButton, InlineEdit, Input } from '../ui';

export function ProfilesDialog({ onClose }: { onClose: () => void }) {
  const profiles = useAppStore((s) => s.profiles);
  const profileId = useAppStore((s) => s.profileId);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    const created = await createProfile(trimmed);
    setBusy(false);
    if (created) setName('');
  };

  const remove = async (id: string, label: string) => {
    let count: number | null;
    try {
      count = (await api.listStoriesOf(id)).stories.length;
    } catch {
      count = null;
    }
    const stories =
      count === null ? 'its stories' : count === 1 ? 'its 1 story' : `its ${count} stories`;
    const ok = await confirmAction({
      title: `Delete profile “${label}”?`,
      message: `This deletes ${stories} and all learning progress of this profile. This cannot be undone.`,
      confirmLabel: 'Delete profile',
      danger: true,
    });
    if (ok) await deleteProfile(id);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Profiles"
      description={PROFILES_NOTICE}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <ul className="flex flex-col gap-1" aria-label="Profiles">
        {profiles.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5"
          >
            <UserRound size={14} aria-hidden className="shrink-0 text-subtle" />
            <InlineEdit
              value={p.name}
              label={`Rename ${p.name}`}
              maxLength={PROFILE_NAME_CHARS}
              onSubmit={(next) => void renameProfile(p.id, next)}
              className="min-w-0 flex-1"
            />
            {p.id === profileId ? (
              <Badge tone="accent">Active</Badge>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => void switchProfile(p.id)}>
                Switch
              </Button>
            )}
            <IconButton
              icon={Trash2}
              label={`Delete ${p.name}`}
              size="xs"
              disabled={profiles.length <= 1}
              onClick={() => void remove(p.id, p.name)}
            />
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void add(e)} className="mt-3 flex items-center gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New profile name"
          aria-label="New profile name"
          maxLength={PROFILE_NAME_CHARS}
          className="flex-1"
        />
        <Button type="submit" icon={Plus} loading={busy} disabled={!name.trim()}>
          Add
        </Button>
      </form>
    </Dialog>
  );
}
