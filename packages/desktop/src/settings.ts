import {
  renameSync,
  lstatSync,
  unlinkSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, isAbsolute } from 'node:path';
import { interlockConfigDir } from '@interlock/core/dataPaths';

export interface DesktopSettings {
  workdir?: string;
  dataDirectory?: string;
  libraryIdentity?: string;
  committedSwitch?: string;
}

export function desktopSettingsPath(configDir?: string): string {
  return join(configDir ?? interlockConfigDir(), 'desktop-settings.json');
}

export function readDesktopSettings(configDir?: string): DesktopSettings {
  const filePath = desktopSettingsPath(configDir);
  try {
    if (!lstatSync(filePath).isFile())
      throw new Error('Expected a regular settings file.');
    const value: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid desktop preferences.');
    const settings = value as DesktopSettings;
    for (const path of [settings.workdir, settings.dataDirectory]) {
      if (
        path !== undefined &&
        (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0'))
      )
        throw new Error('Expected an absolute folder path.');
    }
    if (
      settings.libraryIdentity !== undefined &&
      (typeof settings.libraryIdentity !== 'string' ||
        !settings.libraryIdentity)
    )
      throw new Error('Invalid library identity.');
    if (
      settings.committedSwitch !== undefined &&
      (!settings.libraryIdentity ||
        typeof settings.committedSwitch !== 'string' ||
        !settings.committedSwitch)
    )
      throw new Error('Invalid library preference.');
    return settings;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(
      `Cannot read ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

export function atomicWrite(filePath: string, value: unknown) {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = filePath + '.' + crypto.randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2), {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  });
  try {
    renameSync(temp, filePath);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

export function writeDesktopSettings(
  settings: DesktopSettings,
  configDir?: string,
): DesktopSettings {
  const filePath = desktopSettingsPath(configDir);
  atomicWrite(filePath, settings);
  return settings;
}

function isExistingDirectory(path?: string): boolean {
  if (!path || !path.trim()) return false;
  try {
    return statSync(path.trim()).isDirectory();
  } catch {
    return false;
  }
}

export function resolveDesktopWorkdir(options?: {
  envWorkdir?: string;
  configDir?: string;
  home?: string;
  cwd?: string;
}): string {
  const envWorkdir = options?.envWorkdir ?? process.env.INTERLOCK_WORKDIR;
  if (isExistingDirectory(envWorkdir)) {
    return envWorkdir!.trim();
  }

  const savedWorkdir = readDesktopSettings(options?.configDir).workdir;
  if (isExistingDirectory(savedWorkdir)) {
    return savedWorkdir!.trim();
  }

  return options?.home ?? homedir();
}
