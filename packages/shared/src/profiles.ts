import { z } from 'zod';

/**
 * Local user profiles. They keep learning progress (stories, raw outputs) apart for several people
 * using one app. They are a convenience, not a security boundary: there is no password, anyone at
 * the machine can switch to any profile.
 */

/** Ids used in file names and headers (profiles, stories, runs). */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Request header carrying the active profile id on every story request. */
export const PROFILE_HEADER = 'x-codesplainer-profile';

/** Created on the first start of a version with profiles. */
export const DEFAULT_PROFILE_ID = 'default';
export const DEFAULT_PROFILE_NAME = 'Default';

export const MAX_PROFILES = 20;
export const PROFILE_NAME_CHARS = 60;

/** Shown wherever profiles appear (picker, management dialog, README). */
export const PROFILES_NOTICE =
  'Profiles keep learning progress apart. They have no password: anyone using this computer can switch to any profile.';

export const profileNameSchema = z.string().trim().min(1).max(PROFILE_NAME_CHARS);

export const userProfileSchema = z.object({
  id: z.string().regex(SAFE_ID),
  name: profileNameSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const PROFILES_FORMAT = 'codesplainer/profiles';

export const profilesFileSchema = z
  .object({
    format: z.literal(PROFILES_FORMAT),
    version: z.literal(1),
    lastUsedId: z.string(),
    profiles: z.array(userProfileSchema).min(1).max(MAX_PROFILES),
  })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    for (const p of file.profiles) {
      if (ids.has(p.id))
        ctx.addIssue({ code: 'custom', path: ['profiles'], message: `Duplicate id ${p.id}.` });
      ids.add(p.id);
    }
  });
export type ProfilesFile = z.infer<typeof profilesFileSchema>;
