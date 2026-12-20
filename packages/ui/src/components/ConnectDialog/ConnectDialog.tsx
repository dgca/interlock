import {
  Box,
  Checkbox,
  Group,
  SegmentedControl,
  Tabs,
  Text,
  Modal,
  ModalBody,
  ModalFooter,
  LoadingSkeleton,
  Button,
  ActionError,
} from '../../design-system';

import { useEffect, useState } from 'react';

import { Copy } from 'lucide-react';

import { api, errorMessage } from '../../lib/api';

type Connection = Awaited<ReturnType<typeof api.connection.query>>;
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function ConnectDialog({
  onClose,
  returnFocusTo,
}: {
  onClose: () => void;
  returnFocusTo?: () => HTMLElement | null;
}) {
  const [config, setConfig] = useState<Connection>();
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<string | null>('Codex');
  const [absolute, setAbsolute] = useState(false);
  const [stdio, setStdio] = useState(false);
  useEffect(() => {
    api.connection
      .query()
      .then(setConfig)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const launch = absolute && config?.fallback ? config.fallback : config;
  const env = config?.env;
  const toml = launch
    ? `[mcp_servers.interlock]\ncommand = ${JSON.stringify(launch.command)}\nargs = ${JSON.stringify(launch.args)}${
        env
          ? '\n\n[mcp_servers.interlock.env]\n' +
            Object.entries(env)
              .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
              .join('\n')
          : ''
      }`
    : '';
  const claude = launch
    ? [
        'claude',
        'mcp',
        'add',
        '--transport',
        'stdio',
        '--scope',
        'user',
        ...Object.entries(env ?? {}).flatMap(([key, value]) => [
          '--env',
          quote(`${key}=${value}`),
        ]),
        'interlock',
        '--',
        quote(launch.command),
        ...launch.args.map(quote),
      ].join(' ')
    : '';
  const opencode = launch
    ? JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            interlock: {
              type: 'local',
              command: [launch.command, ...launch.args],
              enabled: true,
              ...(env ? { environment: env } : {}),
            },
          },
        },
        null,
        2,
      )
    : '';
  const other = launch
    ? JSON.stringify(
        { command: launch.command, args: launch.args, ...(env ? { env } : {}) },
        null,
        2,
      )
    : '';
  // The stdio bridge reads the token from disk; HTTP clients send it as a header.
  const hosted = config?.hosted === true;
  const authorization = hosted
    ? 'Bearer <YOUR_INTERLOCK_API_TOKEN>'
    : config?.token
      ? `Bearer ${config.token}`
      : undefined;
  const useStdio = !hosted && stdio;
  const httpSnippet = config
    ? tab === 'Codex'
      ? `[mcp_servers.interlock]\nurl = ${JSON.stringify(config.mcpUrl)}${
          authorization
            ? `\nhttp_headers = { Authorization = ${JSON.stringify(authorization)} }`
            : ''
        }`
      : tab === 'Claude'
        ? [
            'claude mcp add --transport http --scope user interlock',
            quote(config.mcpUrl),
            // --header takes several values, so it follows the name and URL.
            ...(authorization
              ? ['--header', quote(`Authorization: ${authorization}`)]
              : []),
          ].join(' ')
        : tab === 'OpenCode'
          ? JSON.stringify(
              {
                $schema: 'https://opencode.ai/config.json',
                mcp: {
                  interlock: {
                    type: 'remote',
                    url: config.mcpUrl,
                    enabled: true,
                    oauth: false,
                    ...(authorization
                      ? { headers: { Authorization: authorization } }
                      : {}),
                  },
                },
              },
              null,
              2,
            )
          : config.mcpUrl
    : '';
  const stdioSnippet =
    tab === 'Codex'
      ? toml
      : tab === 'Claude'
        ? claude
        : tab === 'OpenCode'
          ? opencode
          : other;
  const snippet = useStdio ? stdioSnippet : httpSnippet;
  return (
    <Modal
      title="Connect with MCP"
      onClose={onClose}
      size={680}
      returnFocusTo={returnFocusTo}
    >
      <ModalBody>
        <p className="hint">
          Keep Interlock running while your harness uses its tools. After adding
          the configuration, restart or reconnect your harness.
        </p>
        {!useStdio && config && (
          <p className="hint">
            MCP endpoint: <code>{config.mcpUrl}</code>.
            {hosted ? (
              <>
                {' '}
                Replace <code>&lt;YOUR_INTERLOCK_API_TOKEN&gt;</code> with this
                instance&apos;s API token. For remote CLI commands or{' '}
                <code>interlock mcp</code>, set <code>INTERLOCK_URL</code> and{' '}
                <code>INTERLOCK_API_TOKEN</code>.
              </>
            ) : (
              <>
                {' '}
                This URL stays the same when you upgrade and restart Interlock
                at the same address.
                {authorization &&
                  ' The configuration includes the API token for this computer. Keep it private.'}
              </>
            )}
          </p>
        )}
        {!hosted && (
          <Group justify="space-between" gap="sm" my="md">
            <Text size="xs" c="dimmed">
              Transport
            </Text>
            <SegmentedControl
              aria-label="MCP transport"
              value={stdio ? 'stdio' : 'http'}
              data={[
                { value: 'http', label: 'HTTP' },
                { value: 'stdio', label: 'Legacy stdio' },
              ]}
              onChange={(value) => {
                setStdio(value === 'stdio');
                setCopied(false);
              }}
            />
          </Group>
        )}
        {useStdio && config?.development && (
          <p className="hint">
            This development server uses paths to this checkout. Installed
            copies use <code>interlock mcp</code>.
          </p>
        )}
        <Tabs
          value={tab}
          onChange={(value) => {
            setTab(value);
            setCopied(false);
          }}
        >
          <Tabs.List>
            {['Codex', 'Claude', 'OpenCode', 'Other'].map((name) => (
              <Tabs.Tab key={name} value={name}>
                {name}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
        {tab === 'Codex' && (
          <p>
            Add this to <code>~/.codex/config.toml</code>.{' '}
            <a
              href="https://developers.openai.com/codex/mcp"
              target="_blank"
              rel="noreferrer"
            >
              Codex MCP docs
            </a>
          </p>
        )}
        {tab === 'Claude' && (
          <p>
            Run this in your terminal to add Interlock to Claude Code for your
            user account.{' '}
            <a
              href="https://code.claude.com/docs/en/mcp"
              target="_blank"
              rel="noreferrer"
            >
              Claude Code MCP docs
            </a>
          </p>
        )}
        {tab === 'OpenCode' && (
          <p>
            Merge this into your <code>opencode.json</code> configuration.{' '}
            <a
              href="https://opencode.ai/docs/mcp-servers/"
              target="_blank"
              rel="noreferrer"
            >
              OpenCode MCP docs
            </a>
          </p>
        )}
        {tab === 'Other' && (
          <p>
            {useStdio
              ? 'Add a local MCP server using stdio transport and the command, arguments, and environment below. Your harness starts the bridge process.'
              : authorization
                ? 'Choose Streamable HTTP transport, use the endpoint URL below, and send the Authorization header shown under it.'
                : 'Choose Streamable HTTP transport and use the endpoint URL below. No bridge command or authentication is required.'}
          </p>
        )}
        {useStdio && config?.fallback && (
          <Checkbox
            size="xs"
            label="Use absolute paths if your harness cannot find interlock"
            checked={absolute}
            onChange={(event) => {
              setAbsolute(event.currentTarget.checked);
              setCopied(false);
            }}
          />
        )}
        {config ? (
          <>
            <pre>{snippet}</pre>
            {tab === 'Other' && !useStdio && authorization && (
              <pre>Authorization: {authorization}</pre>
            )}
          </>
        ) : !error ? (
          <Box bg="var(--canvas)" p={12} my="md" bdrs="sm">
            <LoadingSkeleton label="Loading configuration…" />
          </Box>
        ) : null}
        {!hosted && tab === 'Claude' && config && (
          <details>
            <summary>Claude Desktop configuration</summary>
            <p>
              For Claude Desktop, use the stdio bridge below. It requires an
              installed Interlock command or the absolute paths from this
              server. Select Legacy stdio to choose absolute paths, then merge
              this into your Claude Desktop MCP configuration.
            </p>
            <pre>
              {JSON.stringify(
                { mcpServers: { interlock: JSON.parse(other) } },
                null,
                2,
              )}
            </pre>
          </details>
        )}
        <p className="hint">
          Ask your agent to find a workflow, start it with your input, and
          complete its assignments. Your harness controls tool approval and
          agent capabilities.
        </p>
        <ActionError message={error} />
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>Close</Button>
        <Button
          variant="primary"
          disabled={!config}
          onClick={() =>
            void navigator.clipboard
              .writeText(snippet)
              .then(() => setCopied(true))
              .catch((e) => setError(errorMessage(e)))
          }
        >
          <Copy />
          {copied
            ? 'Copied'
            : tab === 'Claude'
              ? 'Copy command'
              : tab === 'Other' && !useStdio
                ? 'Copy endpoint URL'
                : 'Copy configuration'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
