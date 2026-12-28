// Only builds stamped in a disposable development checkout use this suffix.
export const localSuffix = /-local\.g[0-9a-f]{12}$/;

export function macAppIcon(version: string) {
  return localSuffix.test(version) ? 'build/icon-local.svg' : 'build/icon.icns';
}
