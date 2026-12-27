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
  canOpenRunFolder?(): Promise<boolean>;
  openRunFolder?(id: string): Promise<void>;
  cliStatus?(): Promise<CliStatus>;
  choose(): Promise<FolderChoice | null>;
  apply(mode: LibraryMode, request: string): Promise<DesktopStatus>;
  action(
    name: 'workdir' | 'updates' | 'cli' | 'dismiss' | 'cleanup' | 'reveal',
  ): Promise<DesktopStatus>;
}

export type CliAction = 'install' | 'repair' | 'remove';
export interface CliStatus {
  state: 'absent' | 'installed' | 'broken' | 'conflict';
  target: string;
  launcher: string;
  destination?: string;
  entry?: string;
  unavailable?: string;
  recovery?: string;
}
export interface CliReview extends CliStatus {
  id: string;
  path?: { missing: boolean; first?: string; predicted?: string };
}
export interface CliBridge {
  inspect(refresh: boolean): Promise<CliReview>;
  apply(id: string, action: CliAction): Promise<string>;
  close(): void;
}
