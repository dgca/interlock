import type { DiagnosticCheck, StartupSettings } from '@interlock/core';
import type { Store } from '@interlock/storage';

export function configuredAllowedRoots(
  store: Store,
  options: { startupSettings?: StartupSettings; allowedRoots?: string[] },
): string[] {
  const startup = options.startupSettings?.allowedRoots;
  if (startup?.controlledByConfig) return [...startup.value];
  const stored = store.get<{ id: string; allowedRoots?: string[] }>(
    'executorSettings',
    'shared',
  );
  return [
    ...(startup?.value ?? options.allowedRoots ?? []),
    ...(stored?.allowedRoots ?? []),
  ];
}

export function operatorConfigChecks(
  settings?: StartupSettings,
  effectiveRoots?: string[],
): DiagnosticCheck[] {
  if (!settings) return [];
  const {
    configFile,
    mode,
    host,
    publicUrl,
    allowInsecurePublicUrl,
    requireToken,
    allowedRoots,
    logLevel,
    syncDir,
  } = settings;
  const { forcedBy, ...tokenDetails } = requireToken;
  const { warning: insecureWarning, ...allowInsecureDetails } =
    allowInsecurePublicUrl;
  const suffix =
    forcedBy === 'public URL'
      ? '. Required when the public URL has a non-loopback hostname.'
      : forcedBy === 'non-loopback listener'
        ? '. Required on non-loopback listeners.'
        : '';
  // Saved shared roots add to the startup list unless the config file declares the key.
  const effective = effectiveRoots ?? allowedRoots.value;
  const saved = effective.length > allowedRoots.value.length;
  const roots = JSON.stringify(effective);
  const rows: Omit<DiagnosticCheck, 'category'>[] = [
    {
      name: 'Config file',
      status: 'ok',
      message: `${configFile.found ? 'Found' : 'Not found'} · ${configFile.path}`,
      details: configFile,
    },
    {
      name: 'mode',
      status: 'ok',
      message:
        mode.value === 'hosted' ? `${mode.value} (${mode.reason})` : mode.value,
      details: { ...mode },
    },
    {
      name: 'requireToken',
      status: 'ok',
      message: `${requireToken.value} (${requireToken.source})${suffix}`,
      details: tokenDetails,
    },
    {
      name: 'host',
      status: 'ok',
      message: `${host.value} (${host.source})`,
      details: { ...host },
    },
    {
      name: 'publicUrl',
      status: 'ok',
      message: `${publicUrl.value ?? 'Not set'} (${publicUrl.source})`,
      details: { ...publicUrl },
    },
    {
      name: 'allowInsecurePublicUrl',
      status: insecureWarning ? 'warn' : 'ok',
      message: insecureWarning
        ? `${allowInsecurePublicUrl.value} (${allowInsecurePublicUrl.source}). The advertised URL is not HTTPS; the API token crosses the network unencrypted.`
        : `${allowInsecurePublicUrl.value} (${allowInsecurePublicUrl.source})`,
      details: allowInsecureDetails,
      ...(insecureWarning
        ? {
            remediation:
              'Set an https publicUrl behind a TLS-terminating reverse proxy, or ensure the network provides transport encryption (such as a VPN).',
          }
        : {}),
    },
    {
      name: 'allowedRoots',
      status: 'ok',
      message: `${roots} (${allowedRoots.source}${saved ? ' and saved shared roots' : ''})${
        allowedRoots.controlledByConfig
          ? '. Saved shared roots are ignored while the config file declares allowedRoots.'
          : ''
      }`,
      details: {
        ...allowedRoots,
        value: [...allowedRoots.value],
        effective: [...effective],
      },
    },
    {
      name: 'logLevel',
      status: 'ok',
      message: `${logLevel.value} (${logLevel.source})`,
      details: { ...logLevel },
    },
    {
      name: 'syncDir',
      status: 'ok',
      message: `${syncDir.value ?? 'Off'} (${syncDir.source})`,
      details: { ...syncDir },
    },
  ];
  return rows.map((row) => ({ ...row, category: 'system' }));
}
