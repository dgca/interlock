import type { DiagnosticCheck, StartupSettings } from '@interlock/core';
import type { Store } from '@interlock/storage';

export function agentScriptApprovalPolicy(settings?: StartupSettings) {
  return {
    requireAgentApproval: Boolean(settings?.requireAgentScriptApproval.value),
    source: settings?.requireAgentScriptApproval.source ?? 'default',
  };
}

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
    enforceMinimalScriptEnv,
    requireAgentScriptApproval,
    blockPrivateFetch,
  } = settings;
  const { warning: insecureWarning, ...allowInsecureDetails } =
    allowInsecurePublicUrl;
  // Saved shared roots add to the startup list unless the config file declares the key.
  const effective = effectiveRoots ?? allowedRoots.value;
  const saved = effective.length > allowedRoots.value.length;
  const summary = [
    mode.value === 'hosted' ? `hosted (${mode.reason})` : 'local',
    `host ${host.value} (${host.source})`,
    ...(publicUrl.value
      ? [`publicUrl ${publicUrl.value} (${publicUrl.source})`]
      : []),
    ...(requireToken.value
      ? [`requireToken true (${requireToken.source})`]
      : []),
    ...(allowInsecurePublicUrl.value
      ? [`allowInsecurePublicUrl true (${allowInsecurePublicUrl.source})`]
      : []),
    ...(effective.length > 0 || allowedRoots.controlledByConfig
      ? [
          `allowedRoots ${JSON.stringify(effective)} (${allowedRoots.source}${saved ? ' and saved shared roots' : ''})`,
        ]
      : []),
    ...(logLevel.value !== 'info' || logLevel.source !== 'default'
      ? [`logLevel ${logLevel.value} (${logLevel.source})`]
      : []),
    ...(syncDir.value ? [`syncDir ${syncDir.value} (${syncDir.source})`] : []),
    ...(enforceMinimalScriptEnv.value ||
    enforceMinimalScriptEnv.source !== 'default'
      ? [
          `enforceMinimalScriptEnv ${enforceMinimalScriptEnv.value} (${enforceMinimalScriptEnv.source})`,
        ]
      : []),
    ...(requireAgentScriptApproval.value ||
    requireAgentScriptApproval.source !== 'default'
      ? [
          `requireAgentScriptApproval ${requireAgentScriptApproval.value} (${requireAgentScriptApproval.source})`,
        ]
      : []),
    ...(blockPrivateFetch.value || blockPrivateFetch.source !== 'default'
      ? [
          `blockPrivateFetch ${blockPrivateFetch.value} (${blockPrivateFetch.source})`,
        ]
      : []),
    `config ${configFile.found ? 'found' : 'not found'} (${configFile.path})`,
  ];
  const checks: DiagnosticCheck[] = [
    {
      category: 'system',
      name: 'Operator config',
      status: 'ok',
      message: summary.join(' · '),
      details: {
        configFile,
        mode: { ...mode },
        host: { ...host },
        publicUrl: { ...publicUrl },
        allowInsecurePublicUrl: allowInsecureDetails,
        requireToken: { ...requireToken },
        allowedRoots: {
          ...allowedRoots,
          value: [...allowedRoots.value],
          effective: [...effective],
        },
        logLevel: { ...logLevel },
        syncDir: { ...syncDir },
        enforceMinimalScriptEnv: { ...enforceMinimalScriptEnv },
        requireAgentScriptApproval: { ...requireAgentScriptApproval },
        blockPrivateFetch: { ...blockPrivateFetch },
      },
    },
  ];
  if (insecureWarning) {
    checks.push({
      category: 'system',
      name: 'Insecure public URL',
      status: 'warn',
      message: `allowInsecurePublicUrl is true (${allowInsecurePublicUrl.source}). The advertised URL is not HTTPS; the API token crosses the network unencrypted.`,
      details: allowInsecureDetails,
      remediation:
        'Set an https publicUrl behind a TLS-terminating reverse proxy, or ensure the network provides transport encryption (such as a VPN).',
    });
  }
  return checks;
}
