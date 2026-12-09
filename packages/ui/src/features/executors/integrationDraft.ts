import type { ExecutorProfile } from '@interlock/core';

/** The editable fields of a custom integration. */
export function profileDraft(profile: ExecutorProfile | null, hosted = false) {
  return {
    name: profile?.name ?? '',
    mode: profile?.mode ?? (hosted ? 'launcher' : 'direct'),
    transport: profile?.transport ?? (hosted ? 'pull' : 'subprocess'),
    concurrency: profile?.concurrency ?? ('' as const),
    timeoutSeconds: profile?.timeoutSeconds ?? ('' as const),
    clientTimeoutSeconds: profile?.clientTimeoutSeconds ?? ('' as const),
    permissions: profile?.permissions,
    env: profile?.env ?? {},
    headers: profile?.headers ?? {},
    turnCommand: profile?.turnCommand ?? profile?.command ?? '',
    turnUrl: profile?.turnUrl ?? '',
    launchCommand: profile?.launchCommand ?? '',
    launchUrl: profile?.launchUrl ?? '',
    statusCommand: profile?.statusCommand ?? '',
    statusUrl: profile?.statusUrl ?? '',
    messageCommand: profile?.messageCommand ?? '',
    messageUrl: profile?.messageUrl ?? '',
    stopCommand: profile?.stopCommand ?? '',
    stopUrl: profile?.stopUrl ?? '',
    archiveCommand: profile?.archiveCommand ?? '',
    archiveUrl: profile?.archiveUrl ?? '',
    cwd: profile?.cwd ?? '',
    allowedRoots: profile?.allowedRoots ?? [],
    sessionNameTemplate: profile?.sessionNameTemplate ?? '',
    resumeCommandTemplate: profile?.resumeCommandTemplate ?? '',
    deepLinkTemplate: profile?.deepLinkTemplate ?? '',
  };
}

/**
 * Saved fields the form does not edit, such as recovery policies or settings
 * added by newer versions, so saving the form keeps them.
 */
export function preservedFields(profile: ExecutorProfile | undefined) {
  const owned = new Set([
    ...Object.keys(profileDraft(null)),
    'command',
    'revision',
    'detection',
  ]);
  return Object.fromEntries(
    Object.entries(profile ?? {}).filter(([key]) => !owned.has(key)),
  );
}

type ProfileDraft = ReturnType<typeof profileDraft>;

/** Transport options available for the current integration form state. */
export function transportOptions({
  direct,
  hosted,
  isNew,
  transport,
}: {
  direct: boolean;
  hosted: boolean;
  isNew: boolean;
  transport: ProfileDraft['transport'];
}) {
  return [
    ...(hosted && isNew && transport !== 'subprocess'
      ? []
      : [{ label: 'Subprocess', value: 'subprocess' }]),
    { label: 'HTTP', value: 'http' },
    ...(direct ? [] : [{ label: 'Pull', value: 'pull' }]),
  ];
}

/** Update execution mode, adjusting pull transport when switching to direct turn. */
export function withExecutionMode(
  draft: ProfileDraft,
  mode: ProfileDraft['mode'],
  hosted: boolean,
): ProfileDraft {
  return {
    ...draft,
    mode,
    ...(mode === 'direct' && draft.transport === 'pull'
      ? {
          transport: hosted ? 'http' : 'subprocess',
        }
      : {}),
  };
}
