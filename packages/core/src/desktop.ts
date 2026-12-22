export type LibraryMode = 'copy' | 'move' | 'empty' | 'open';
export interface FolderChoice {
  path: string;
  existing: boolean;
  notice?: string;
  emptyBlocked?: string;
}
export interface LocationOutcome {
  kind: 'success' | 'blocked' | 'failure' | 'cleanup';
  message: string;
  path: string;
  runs?: number;
  mode: LibraryMode;
}
export interface DesktopStatus {
  path: string;
  defaultLocation: boolean;
  override?: string;
  workdir: string;
  pending?: string;
  outcome?: LocationOutcome;
}
export interface DesktopSettingsBridge {
  status(): Promise<DesktopStatus | null>;
  choose(): Promise<FolderChoice | null>;
  apply(mode: LibraryMode, request: string): Promise<DesktopStatus>;
  action(
    name: 'workdir' | 'updates' | 'cli' | 'dismiss' | 'cleanup' | 'reveal',
  ): Promise<DesktopStatus>;
}
