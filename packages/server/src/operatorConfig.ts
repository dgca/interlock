import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import type { StartupSettings } from '@interlock/core';
import type { DataPaths } from '@interlock/core/dataPaths';
import { logLevels, parseLogLevel } from '@interlock/runtime/log';
import { isLoopback, parseRequireToken } from './apiToken.js';
import {
  defaultHost,
  internalEngineUrl,
  isListenHost,
} from './listenAddress.js';

const absolutePath = z
  .string()
  .refine(
    (path) => isAbsolute(path) && !path.includes('\0'),
    'Expected a valid absolute path',
  );
const listenHost = z
  .string()
  .refine(isListenHost, 'Expected an IPv4 or IPv6 address or localhost');
const publicOrigin = z
  .string()
  .refine(
    (value) =>
      /^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value) && URL.canParse(value),
    'Expected an http or https URL with a host and optional port, without a path other than /, query, fragment, or credentials',
  )
  .transform((value) => new URL(value).origin);
const configSchema = z
  .object({
    host: listenHost.optional(),
    publicUrl: publicOrigin.optional(),
    allowInsecurePublicUrl: z.boolean().optional(),
    requireToken: z.boolean().optional(),
    // An empty list would replace saved shared roots and turn the check off.
    allowedRoots: z
      .array(absolutePath)
      .min(1, 'Expected at least one path. Omit the key to keep saved roots')
      .optional(),
    logLevel: z.enum(logLevels).optional(),
    syncDir: absolutePath.optional(),
    enforceMinimalScriptEnv: z.boolean().optional(),
    requireAgentScriptApproval: z.boolean().optional(),
    blockPrivateFetch: z.boolean().optional(),
  })
  .strict();

function readConfig({ path, source }: DataPaths['configFile']) {
  if (source === 'INTERLOCK_CONFIG' && !isAbsolute(path))
    throw new Error(
      `INTERLOCK_CONFIG must be an absolute path. Received ${JSON.stringify(path)}.`,
    );

  const fail = (message: string) =>
    new Error(`Config file ${JSON.stringify(path)}: ${message}`);
  let content: string;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error('Expected a regular file.');
      content = readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' && source !== 'INTERLOCK_CONFIG') return;
    throw fail(
      `Cannot read the file selected by ${source}. ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw fail('Expected valid JSON.');
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    throw fail('Expected a JSON object.');
  for (const key of Object.keys(json)) {
    if (!Object.hasOwn(configSchema.shape, key))
      throw fail(`Unknown key ${JSON.stringify(key)}.`);
  }
  const parsed = configSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw fail(`${issue.path.join('.')}: ${issue.message}.`);
  }
  return parsed.data;
}

function parseAllowedRoots(value?: string): string[] | undefined {
  if (!value || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed))
        return parsed
          .map(String)
          .map((path) => path.trim())
          .filter(Boolean);
    } catch {
      // Fall through to delimiter splitting.
    }
  }
  return trimmed
    .split(/[,:]/)
    .map((path) => path.trim())
    .filter(Boolean);
}

function checkConfigLocation(path: string, paths: DataPaths) {
  const database = paths.database.path;
  const log = join(paths.logRoot, 'interlock.log');
  const outputs = [
    ...(database === ':memory:'
      ? []
      : [
          database,
          `${database}.lock`,
          `${database}-wal`,
          `${database}-shm`,
          `${database}-journal`,
        ]),
    paths.token.path,
    paths.keyFile?.path,
    log,
    `${log}.1`,
    `${log}.2`,
    `${log}.3`,
  ];
  const stat = (file: string) => {
    try {
      return statSync(file);
    } catch {
      return undefined;
    }
  };
  const config = stat(path);
  const selected = resolve(path);
  for (const output of outputs) {
    if (!output) continue;
    const existing = config && stat(output);
    if (
      selected === resolve(output) ||
      (config &&
        existing &&
        config.dev === existing.dev &&
        config.ino === existing.ino)
    )
      throw new Error(
        `Config file ${JSON.stringify(path)} also points to engine state at ${JSON.stringify(output)}. Choose a separate config file.`,
      );
  }
}

function sameFolder(a: string, b: string) {
  const real = (folder: string) => {
    try {
      return realpathSync(folder);
    } catch {
      return folder;
    }
  };
  return a === b || real(a) === real(b);
}

function parseStrictBoolean(value: string, source: string, key: string) {
  const normalized = value.trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  throw new Error(`${source}: ${key}: Expected true or false (1 or 0).`);
}

export interface StartupOptions {
  hostname?: string;
  publicUrl?: string | null;
  allowInsecurePublicUrl?: boolean;
  allowedRoots?: string[];
  logLevel?: StartupSettings['logLevel']['value'];
  requireToken?: boolean;
  syncDir?: string;
  enforceMinimalScriptEnv?: boolean;
  requireAgentScriptApproval?: boolean;
  blockPrivateFetch?: boolean;
}

function setting<T>(
  option: T | undefined,
  envName: string,
  envValue: () => T | undefined,
  fileValue: T | undefined,
  fallback: T,
) {
  if (option !== undefined) return { value: option, source: 'flag' };
  const value = envValue();
  if (value !== undefined) return { value, source: envName };
  if (fileValue !== undefined)
    return { value: fileValue, source: 'config file' };
  return { value: fallback, source: 'default' };
}

export function loadOperatorConfig(
  paths: DataPaths,
  options: StartupOptions,
  env = process.env,
  hostFlag?: string,
): StartupSettings {
  const selected = paths.configFile;
  const file = readConfig(selected);
  checkConfigLocation(selected.path, paths);
  const host = setting(
    hostFlag ?? options.hostname,
    'INTERLOCK_HOST',
    () => env.INTERLOCK_HOST,
    file?.host,
    defaultHost,
  );
  if (host.source === 'flag')
    host.source = hostFlag === undefined ? 'startup option' : '--host';
  const publicUrl = setting(
    options.publicUrl,
    'INTERLOCK_PUBLIC_URL',
    () => env.INTERLOCK_PUBLIC_URL,
    file?.publicUrl,
    null,
  );
  if (publicUrl.source === 'flag') publicUrl.source = 'startup option';
  const validate = (
    schema: z.ZodType<string>,
    key: string,
    source: string,
    value: string,
  ) => {
    const result = schema.safeParse(value);
    if (!result.success)
      throw new Error(`${source}: ${key}: ${result.error.issues[0].message}.`);
    return result.data;
  };
  host.value = validate(listenHost, 'host', host.source, host.value);
  if (publicUrl.value !== null)
    publicUrl.value = validate(
      publicOrigin,
      'publicUrl',
      publicUrl.source,
      publicUrl.value,
    );
  const allowInsecurePublicUrl = setting(
    options.allowInsecurePublicUrl,
    'INTERLOCK_ALLOW_INSECURE_PUBLIC_URL',
    () =>
      env.INTERLOCK_ALLOW_INSECURE_PUBLIC_URL === undefined
        ? undefined
        : parseStrictBoolean(
            env.INTERLOCK_ALLOW_INSECURE_PUBLIC_URL,
            'INTERLOCK_ALLOW_INSECURE_PUBLIC_URL',
            'allowInsecurePublicUrl',
          ),
    file?.allowInsecurePublicUrl,
    false,
  );
  if (allowInsecurePublicUrl.source === 'flag')
    allowInsecurePublicUrl.source = 'startup option';
  const requireToken = setting(
    options.requireToken,
    'INTERLOCK_REQUIRE_TOKEN',
    () => {
      const value = env.INTERLOCK_REQUIRE_TOKEN;
      return value?.trim() ? parseRequireToken(value) : undefined;
    },
    file?.requireToken,
    false,
  );
  const hostedReason = !isLoopback(host.value)
    ? ('non-loopback listener' as const)
    : publicUrl.value && !isLoopback(new URL(publicUrl.value).hostname)
      ? ('public URL' as const)
      : undefined;
  const mode: StartupSettings['mode'] = hostedReason
    ? { value: 'hosted', reason: hostedReason }
    : { value: 'local' };
  const advertised =
    publicUrl.value !== null
      ? {
          url: new URL(publicUrl.value),
          display: publicUrl.value,
          setting: 'publicUrl',
          source: publicUrl.source,
        }
      : (() => {
          const url = new URL(internalEngineUrl(host.value, 0));
          return {
            url,
            display: `http://${url.hostname}`,
            setting: 'host',
            source: host.source,
          };
        })();
  const insecurePublicUrl =
    !isLoopback(advertised.url.hostname) &&
    advertised.url.protocol !== 'https:';
  if (insecurePublicUrl && !allowInsecurePublicUrl.value)
    throw new Error(
      `${advertised.setting} (${advertised.source}) advertises ${advertised.display} without HTTPS; the API token would be sent unencrypted. Set an https publicUrl (behind a TLS-terminating reverse proxy), or set allowInsecurePublicUrl (INTERLOCK_ALLOW_INSECURE_PUBLIC_URL=true) for a private encrypted network.`,
    );
  const allowedRoots = setting(
    options.allowedRoots,
    'INTERLOCK_ALLOWED_ROOTS',
    () => parseAllowedRoots(env.INTERLOCK_ALLOWED_ROOTS),
    file?.allowedRoots,
    [],
  );
  const logLevel = setting(
    options.logLevel,
    'INTERLOCK_LOG_LEVEL',
    () =>
      env.INTERLOCK_LOG_LEVEL
        ? parseLogLevel(env.INTERLOCK_LOG_LEVEL)
        : undefined,
    file?.logLevel,
    'info',
  );
  const syncDir = setting(
    options.syncDir,
    'INTERLOCK_SYNC_DIR',
    () => env.INTERLOCK_SYNC_DIR?.trim() || undefined,
    file?.syncDir,
    null,
  );
  const safetySetting = (
    key:
      | 'enforceMinimalScriptEnv'
      | 'requireAgentScriptApproval'
      | 'blockPrivateFetch',
    envName: string,
  ) => {
    const resolved = setting(
      options[key],
      envName,
      () =>
        env[envName] === undefined
          ? undefined
          : parseStrictBoolean(env[envName], envName, key),
      file?.[key],
      hostedReason !== undefined,
    );
    if (resolved.source === 'flag') resolved.source = 'startup option';
    else if (resolved.source === 'default' && hostedReason !== undefined)
      resolved.source = 'hosted default';
    return resolved;
  };
  const enforceMinimalScriptEnv = safetySetting(
    'enforceMinimalScriptEnv',
    'INTERLOCK_ENFORCE_MINIMAL_SCRIPT_ENV',
  );
  const requireAgentScriptApproval = safetySetting(
    'requireAgentScriptApproval',
    'INTERLOCK_REQUIRE_AGENT_SCRIPT_APPROVAL',
  );
  const blockPrivateFetch = safetySetting(
    'blockPrivateFetch',
    'INTERLOCK_BLOCK_PRIVATE_FETCH',
  );
  const configPath = isAbsolute(selected.path)
    ? selected.path
    : resolve(selected.path);
  // Sync imports and writes JSON files in its folder, so a config file there is not safe.
  if (
    file !== undefined &&
    syncDir.value &&
    sameFolder(resolve(syncDir.value), dirname(configPath))
  )
    throw new Error(
      `Config file ${JSON.stringify(configPath)} is in the workflow sync folder (${syncDir.source}). Choose a separate folder for workflow sync, or move the config file.`,
    );
  return {
    configFile: {
      path: configPath,
      found: file !== undefined,
    },
    mode,
    host,
    publicUrl,
    allowInsecurePublicUrl: {
      ...allowInsecurePublicUrl,
      ...(insecurePublicUrl ? { warning: true } : {}),
    },
    requireToken: {
      ...requireToken,
      value: requireToken.value || hostedReason !== undefined,
      ...(hostedReason && !requireToken.value ? { source: hostedReason } : {}),
      forced: hostedReason !== undefined,
    },
    allowedRoots: {
      ...allowedRoots,
      value: [...allowedRoots.value],
      controlledByConfig: file?.allowedRoots !== undefined,
    },
    logLevel,
    syncDir: {
      ...syncDir,
      value: syncDir.value ? resolve(syncDir.value) : null,
    },
    enforceMinimalScriptEnv,
    requireAgentScriptApproval,
    blockPrivateFetch,
  };
}
