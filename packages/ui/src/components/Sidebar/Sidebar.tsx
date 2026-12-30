import {
  ActionIcon,
  Badge,
  Button,
  Modal,
  ModalBody,
  PageHeaderNavigation,
  Tooltip,
} from '../../design-system';
import { useMediaQuery } from '@mantine/hooks';

import {
  type LucideIcon,
  GitBranch,
  Activity,
  Menu,
  ChevronRight,
  ArrowUpRight,
  FileText,
  Settings2,
  KeyRound,
  Shield,
  BarChart2,
  Zap,
  Columns3,
  RefreshCw,
  LogOut,
} from 'lucide-react';
import { VERSION } from '@interlock/core/version';
import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router';
import type { SessionPrincipal } from '../../lib/auth';
import { paths } from '../../routes/paths';
import { DesktopUpdate, DesktopUpdateGuard } from './DesktopUpdate';
import styles from './Sidebar.module.css';
export type AttentionFailure = {
  source: 'requests' | 'automations';
  retrying: boolean;
  retry: () => void;
};

/** Detail headers can put Menu in their own action list. */
export const MobileNavigation = createContext<{
  register: (trigger: HTMLButtonElement | null) => void;
  open: () => void;
  shortcut: ReactNode;
} | null>(null);

export function Sidebar({
  children,
  restartGuard,
  page,
  attentionCount,
  attentionFailures,
  connected,
  connectionError,
  engineHost,
  hosted,
  showTokens,
  principal,
  onConnect,
  onSignOut,
  compactAt960,
}: {
  children?: ReactNode;
  restartGuard?: 'dirty' | 'saving';
  page:
    | 'workflows'
    | 'runs'
    | 'boards'
    | 'automations'
    | 'report'
    | 'prompts'
    | 'variables'
    | 'harnesses'
    | 'tokens'
    | 'diagnostics';
  attentionCount?: number;
  attentionFailures: AttentionFailure[];
  connected: boolean;
  connectionError: boolean;
  engineHost?: string;
  hosted?: boolean;
  showTokens?: boolean;
  principal?: SessionPrincipal;
  onConnect?: (returnFocusTo?: () => HTMLElement | null) => void;
  onSignOut?: () => void;
  compactAt960?: boolean;
}) {
  const mobile = useMediaQuery('(max-width: 600px)', undefined, {
    getInitialValueInEffect: false,
  });
  const location = useLocation();
  const headerButton = useRef<HTMLButtonElement>(null);
  const fallbackButton = useRef<HTMLButtonElement>(null);
  // A page can replace its loading header while a dialog is open.
  const menuButton = () => headerButton.current ?? fallbackButton.current;
  const [opened, setOpened] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [hasHeader, setHasHeader] = useState(false);
  const headerTrigger = useCallback((button: HTMLButtonElement | null) => {
    headerButton.current = button;
    setHasHeader(Boolean(button));
  }, []);
  useLayoutEffect(() => setOpened(false), [location.key, mobile]);
  const close = () => setOpened(false);
  const bridge =
    typeof window === 'undefined' ? undefined : window.interlockUpdates;
  const failed = attentionFailures.length > 0;
  const badge = failed
    ? attentionCount === undefined
      ? '?'
      : `~${attentionCount}`
    : attentionCount || undefined;
  const attentionLabel = failed
    ? attentionCount === undefined
      ? 'View needs attention, count unavailable'
      : `View needs attention, count ${attentionCount}, includes stale data`
    : `${attentionCount} ${attentionCount === 1 ? 'item needs' : 'items need'} attention`;
  const retryLabel = `Retry attention count for ${attentionFailures.map(({ source }) => source).join(' and ')}`;
  function attentionLink(placement: 'header' | 'navigation') {
    const shortcut = placement === 'header';
    if (badge === undefined) return null;
    return (
      <Link
        to={paths.runs('attention')}
        aria-label={attentionLabel}
        title={failed ? attentionLabel : 'View items needing attention'}
        className={shortcut ? styles.shortcut : undefined}
        onClick={close}
      >
        {shortcut && <Activity size={18} aria-hidden="true" />}
        {mobile && !shortcut && !failed ? (
          <>
            {attentionLabel}
            <ChevronRight size={14} />
          </>
        ) : (
          <Badge
            className={styles.attentionCount}
            color="yellow"
            variant="light"
            size="sm"
            aria-hidden="true"
          >
            {(attentionCount ?? 0) > 99 ? (
              <>
                <span className={styles.fullCount}>{badge}</span>
                <span className={styles.compactCount}>{failed && '~'}99+</span>
              </>
            ) : (
              badge
            )}
          </Badge>
        )}
      </Link>
    );
  }
  const items: {
    id: typeof page;
    label: string;
    Icon: LucideIcon;
    to: string;
    ariaLabel?: string;
    secondary?: ReactNode;
  }[] = [
    {
      id: 'workflows',
      label: 'Workflows',
      Icon: GitBranch,
      to: paths.workflows,
    },
    {
      id: 'runs',
      label: 'Runs',
      Icon: Activity,
      to: paths.runs(),
      ariaLabel:
        attentionCount === undefined && !failed
          ? 'Runs, loading attention count'
          : undefined,
      secondary: attentionLink('navigation'),
    },
    { id: 'boards', label: 'Boards', Icon: Columns3, to: paths.boards },
    {
      id: 'automations',
      label: 'Automations',
      Icon: Zap,
      to: paths.automations,
    },
    {
      id: 'report',
      label: 'Report',
      Icon: BarChart2,
      to: paths.report,
    },
    {
      id: 'prompts',
      label: 'Prompts',
      Icon: FileText,
      to: paths.prompts,
    },
    {
      id: 'variables',
      label: 'Variables',
      Icon: KeyRound,
      to: paths.variables,
    },
  ];
  const logo = <img src="/interlock-logo.svg" width={32} height={32} alt="" />;
  const version = `v${VERSION}`;
  const navigation = (
    <aside className={styles.sidebar} data-compact={compactAt960 || undefined}>
      {!mobile && (
        <div className={styles.brand}>
          {logo}
          <div className={styles.brandCopy}>
            <span>Interlock</span>
            <Tooltip
              label={version}
              openDelay={350}
              withinPortal
              multiline
              classNames={{ tooltip: styles.versionTooltip }}
            >
              <span className={`${styles.version} ${styles.brandVersion}`}>
                {version}
              </span>
            </Tooltip>
          </div>
        </div>
      )}
      <nav aria-label="Main navigation">
        {items.map(({ id, label, Icon, to, ariaLabel, secondary }) => (
          <div key={id} className={secondary ? styles.split : undefined}>
            <Link
              className={page === id ? styles.active : undefined}
              onClick={close}
              to={to}
              title={compactAt960 ? label : undefined}
              aria-current={page === id ? 'page' : undefined}
              aria-label={ariaLabel ?? label}
            >
              <Icon size={16} />
              <span className={styles.navLabel}>{label}</span>
            </Link>
            {secondary}
          </div>
        ))}
      </nav>
      {failed && (
        <Button
          variant="ghost"
          size="compact-sm"
          className={styles.retryAttention}
          aria-label={retryLabel}
          title={retryLabel}
          loading={attentionFailures.every(({ retrying }) => retrying)}
          onClick={() => {
            for (const failure of attentionFailures)
              if (!failure.retrying) failure.retry();
          }}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span className={styles.retryAttentionLabel}>
            Retry attention count
          </span>
        </Button>
      )}
      <div className={styles.utilities}>
        <nav aria-label="Utilities" className={styles.utilityNavigation}>
          {showTokens && (
            <Link
              onClick={close}
              to={paths.tokens}
              className={page === 'tokens' ? styles.active : ''}
              title={compactAt960 ? 'Tokens' : undefined}
              aria-current={page === 'tokens' ? 'page' : undefined}
              aria-label="Tokens"
            >
              <Shield size={16} />
              <span className={styles.navLabel}>Tokens</span>
            </Link>
          )}
          <Link
            onClick={close}
            to={paths.settings}
            className={
              page === 'diagnostics' || page === 'harnesses'
                ? styles.active
                : ''
            }
            title={compactAt960 ? 'Settings' : undefined}
            aria-current={
              page === 'diagnostics' || page === 'harnesses'
                ? 'page'
                : undefined
            }
            aria-label="Settings"
          >
            <Settings2 size={16} />
            <span className={styles.navLabel}>Settings</span>
          </Link>
        </nav>
        {(principal || onSignOut) && (
          <div className={styles.session}>
            {principal && (
              <div
                className={styles.principal}
                aria-label={`Signed in as ${principal.name} (${principal.scope})`}
                title={`${principal.name} (${principal.scope})`}
              >
                <span className={styles.principalName}>{principal.name}</span>
                <Badge
                  variant="light"
                  color="gray"
                  size="xs"
                  className={styles.principalScope}
                >
                  {principal.scope}
                </Badge>
              </div>
            )}
            {onSignOut && (
              <button
                type="button"
                className={styles.signOut}
                onClick={onSignOut}
                title={compactAt960 ? 'Sign out' : undefined}
                aria-label="Sign out"
              >
                <LogOut size={16} />
                <span className={styles.navLabel}>Sign out</span>
              </button>
            )}
          </div>
        )}
        {onConnect && (
          <button
            className={styles.connect}
            onClick={() => {
              close();
              onConnect(mobile ? menuButton : undefined);
            }}
          >
            Connect with MCP <ArrowUpRight size={12} />
          </button>
        )}
        {bridge && (
          <DesktopUpdate
            bridge={bridge}
            guard={restartGuard}
            onOpenChange={mobile ? setUpdateOpen : undefined}
          />
        )}
        <footer role="status">
          <i className={connected ? styles.online : styles.offline} />
          <div>
            {connected
              ? hosted
                ? 'Engine connected'
                : 'Local engine connected'
              : connectionError
                ? 'Engine unavailable'
                : 'Connecting to engine'}
            {engineHost && <small>{engineHost}</small>}
          </div>
          {mobile && <span className={styles.version}>{version}</span>}
        </footer>
      </div>
    </aside>
  );

  const trigger = {
    'aria-label': 'Menu',
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': opened,
    onClick: () => setOpened(true),
  };
  const shortcut = mobile ? attentionLink('header') : null;
  // Detail pages keep Back beside their title. Routes without a header
  // (including loading and error views) still need access to navigation.
  const workspace =
    items.some(({ to }) => to === location.pathname) ||
    location.pathname === paths.tokens ||
    location.pathname === paths.diagnostics ||
    location.pathname === paths.settings ||
    location.pathname === paths.harnesses;
  return (
    <>
      {bridge && <DesktopUpdateGuard bridge={bridge} guard={restartGuard} />}
      {!mobile && navigation}
      {mobile && connectionError && (
        <div className={styles.error} role="status">
          Engine unavailable
        </div>
      )}
      {mobile && !hasHeader && (
        <div className={styles.mobileBar}>
          <Button variant="ghost" ref={fallbackButton} {...trigger}>
            <Menu size={18} /> Menu
          </Button>
          {shortcut}
        </div>
      )}
      <PageHeaderNavigation.Provider
        value={
          mobile && workspace
            ? {
                leading: (
                  <ActionIcon
                    variant="subtle"
                    title="Menu"
                    ref={headerTrigger}
                    {...trigger}
                  >
                    <Menu size={18} />
                  </ActionIcon>
                ),
                trailing: shortcut,
              }
            : null
        }
      >
        <MobileNavigation.Provider
          value={
            mobile && !workspace
              ? { register: headerTrigger, open: trigger.onClick, shortcut }
              : null
          }
        >
          {children}
        </MobileNavigation.Provider>
      </PageHeaderNavigation.Provider>
      {mobile && opened && (
        <Modal
          fullScreen
          covered={updateOpen}
          returnFocusTo={menuButton}
          title={<span className={styles.menuTitle}>{logo}Interlock</span>}
          onClose={close}
        >
          <ModalBody flush>{navigation}</ModalBody>
        </Modal>
      )}
    </>
  );
}
