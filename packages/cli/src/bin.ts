#!/usr/bin/env node
import '@interlock/server/sqliteWarning';
import { createMcpClient } from '@interlock/mcp/client';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  createBackup,
  internalEngineUrl,
  isDatabaseLocked,
  loadOperatorConfig,
  probeHealthyServer,
  startServer,
} from '@interlock/server/start';
import { pairRunner, RemoteRunner } from '@interlock/server/runner';
import { createMcpServer } from '@interlock/mcp';
import { VERSION } from '@interlock/core/version';
import { resolveDataPaths } from '@interlock/core/dataPaths';
import {
  runCommand,
  commandError,
  runDoctorCommand,
  formatDoctorReport,
  runReportCommand,
  parseReportArgs,
  formatWorkflowReport,
} from './commands.js';
import { parseRunnerLocalArgs } from './runner.js';
import { commandHelp } from './usage.js';

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--version' || argv[0] === '-v') {
    console.log(VERSION);
    return;
  }
  if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    console.log(`Interlock ${VERSION}

Usage: interlock [--host 127.0.0.1] [--port 4310] [--workdir PATH] [--db PATH]
       interlock mcp [--profile all|execute|author|operate]
       interlock backup <destination> [--db PATH] [--json]
       interlock <command> [arguments]

With no command, starts the local engine, UI, and HTTP MCP endpoint at /mcp.
Default MCP URL: http://127.0.0.1:4310/mcp. Keep this terminal open.
Default database: ~/.interlock/interlock.db
Pending database migrations run at startup, with a backup before schema upgrades.
Default script working directory: current directory

mcp       Stdio MCP bridge to the running engine. Set INTERLOCK_URL to override
          http://127.0.0.1:4310. Stdout is reserved for the MCP protocol.
          --profile or INTERLOCK_MCP_PROFILE limits the tools served (default
          all). HTTP clients use /mcp/<profile>.

Workflow commands: workflows, workflow, starters, import-starter, import, update, edit, export, publish, archive, restore, delete, start, simulation, test-suite
Run commands: runs, run, run-history, run-version, context-group, handoff-context, work, claim, preflight, submit, fail, renew, assignment-size, external-input, work-hold, work-resources, script, approve-script, script-approval, cancel-tree, cancel, retry
Usage and budget commands: usage, report-usage, budget, set-budget, prices
Local harness configuration and execution: executors, launcher
Workflow variables: variables <read|manage> <json|@file> [--value-stdin]
Workflow memory: memory <read|manage|work> <json|@file>
Workflow triggers: triggers (schedules is an alias) <read|manage> <json|@file>
Kinds: schedule, event. Event triggers match run transitions with optional quiescence.
Stall monitoring: stalls
Named pause holds: pause, pause-holds, resume
Boards: board <view|types|save-type|save|hold|release>
Workflow change proposals: proposals <list|get|create|approve|reject|reapply|settings>
Access tokens: tokens [list [--all] | create <name> <execute|author|operate|admin> | revoke <id>]
Remote runner: runner <pair <url> [--name NAME] [--root PATH] [--harness HARNESS] | start [--config PATH] | pending | approve <code> | deny <code>>
Workflow performance and cost report: report [--include-routine] [--workflow <id>] [--since <ISO datetime>] [--until <ISO datetime>] [--limit <n>] [--tag KEY=VALUE ...] [--json]
Library reports hide routine completions without pending attention. Use --include-routine for their usage and spend within the sample limit. Workflow reports always include them.
Report dates must be valid ISO datetimes whose rounded UTC bounds stay within years 0000 through 9999.
System readiness check: doctor [--live] [--json]
Online backup snapshot: backup <destination> [--db PATH] [--json]
Run 'interlock commands' for argument syntax, or 'interlock <command> --help' for one command.

Environment: INTERLOCK_HOST (listen address), INTERLOCK_PUBLIC_URL (advertised HTTP or HTTPS origin),
             INTERLOCK_ALLOW_INSECURE_PUBLIC_URL (allow plain HTTP for a non-loopback advertised URL),
             INTERLOCK_PORT, INTERLOCK_DATA_DIR, INTERLOCK_DB, INTERLOCK_WORKDIR, INTERLOCK_URL,
             INTERLOCK_API_TOKEN, INTERLOCK_SECRET_KEY_FILE, INTERLOCK_MCP_PROFILE,
             INTERLOCK_CONFIG, INTERLOCK_REQUIRE_TOKEN, INTERLOCK_ALLOWED_ROOTS,
             INTERLOCK_ENFORCE_MINIMAL_SCRIPT_ENV, INTERLOCK_REQUIRE_AGENT_SCRIPT_APPROVAL,
             INTERLOCK_BLOCK_PRIVATE_FETCH, INTERLOCK_LOG_LEVEL, INTERLOCK_SYNC_DIR,
             INTERLOCK_OTEL_TRACES, INTERLOCK_RUNNER_CONFIG
INTERLOCK_SYNC_DIR=PATH syncs workflow drafts with bundle files in PATH.
INTERLOCK_CONFIG=PATH selects an absolute path to the engine's operator JSON file.
INTERLOCK_OTEL_TRACES=1 exports run traces to OTEL_EXPORTER_OTLP_ENDPOINT (OTLP/HTTP JSON).
INTERLOCK_DATA_DIR=PATH stores engine state under an absolute directory. --db and INTERLOCK_DB override the database path. INTERLOCK_SECRET_KEY_FILE overrides the encryption key path.
Variable encryption keys are held separately from the database. Use 'interlock backup <destination>' to snapshot the database, keys, script spool, and config together.
INTERLOCK_REQUIRE_TOKEN=1 rejects API, MCP and event requests without the API token.
Commands and the mcp bridge read INTERLOCK_API_TOKEN when set (useful with INTERLOCK_URL for a remote engine), or fall back to the api-token file in the key folder.`);
    return;
  }
  if (argv[0] === 'mcp') {
    const profile =
      argv.length === 3 && argv[1] === '--profile' ? argv[2] : undefined;
    if (argv.length !== 1 && profile === undefined)
      throw new Error(
        'Usage: interlock mcp [--profile all|execute|author|operate]. Set INTERLOCK_URL to choose the engine.',
      );
    await createMcpServer(
      createMcpClient(process.env.INTERLOCK_URL),
      profile ?? process.env.INTERLOCK_MCP_PROFILE,
    ).connect(new StdioServerTransport());
    return;
  }
  if (argv[0] === 'backup') {
    const options = argv.slice(1);
    const end = options.indexOf('--');
    if (
      (end < 0 ? options : options.slice(0, end)).some(
        (arg) => arg === '--help' || arg === '-h',
      )
    ) {
      console.log(commandHelp('backup'));
      return;
    }
    const { values, positionals } = parseArgs({
      args: options,
      allowPositionals: true,
      options: {
        db: { type: 'string' },
        json: { type: 'boolean' },
      },
    });
    if (positionals.length !== 1) {
      throw new Error(
        'Usage: interlock backup <destination> [--db PATH] [--json]',
      );
    }
    const paths = resolveDataPaths({
      database:
        values.db === undefined
          ? undefined
          : { path: values.db, source: '--db' },
      resolveDatabasePath: true,
    });
    const result = createBackup(paths, positionals[0]);
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const lines = [
        `Backup written to ${result.destination}`,
        `  Database: interlock.db (${result.database.bytes} bytes)`,
        `  Keys: ${result.keys.length ? result.keys.join(', ') : 'none'}`,
        ...(result.spool.included
          ? [
              `  Script spool: script-spool/ (${result.spool.files} ${result.spool.files === 1 ? 'file' : 'files'})`,
            ]
          : []),
        ...(result.configFile ? ['  Operator config: config.json'] : []),
      ];
      console.log(lines.join('\n'));
    }
    return;
  }
  if (argv[0] && !argv[0].startsWith('-')) {
    const known = [
      'commands',
      'stalls',
      'simulation',
      'test-suite',
      'run-version',
      'context-group',
      'handoff-context',
      'preflight',
      'executors',
      'launcher',
      'variables',
      'memory',
      'schedules',
      'triggers',
      'pause',
      'resume',
      'pause-holds',
      'workflows',
      'workflow',
      'starters',
      'import-starter',
      'update',
      'edit',
      'archive',
      'restore',
      'delete',
      'import',
      'export',
      'publish',
      'start',
      'board',
      'proposals',
      'runs',
      'run',
      'run-history',
      'work',
      'claim',
      'submit',
      'fail',
      'renew',
      'assignment-size',
      'external-input',
      'work-hold',
      'work-resources',
      'script',
      'approve-script',
      'script-approval',
      'cancel-tree',
      'cancel',
      'retry',
      'usage',
      'report-usage',
      'budget',
      'set-budget',
      'prices',
      'doctor',
      'report',
      'tokens',
      'runner',
    ];
    if (!known.includes(argv[0]))
      throw new Error(`Unknown command: ${argv[0]}. Run interlock --help.`);
    const options = argv.slice(1);
    const end = options.indexOf('--');
    if (
      (end < 0 ? options : options.slice(0, end)).some(
        (arg) => arg === '--help' || arg === '-h',
      )
    ) {
      console.log(commandHelp(argv[0]));
      return;
    }
    if (argv[0] === 'runner' && (argv[1] === 'pair' || argv[1] === 'start')) {
      const parsed = parseRunnerLocalArgs(argv.slice(1));
      if (parsed.action === 'pair') {
        const abort = new AbortController();
        const cancel = () => abort.abort(new Error('Interrupted'));
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
        try {
          const paired = await pairRunner({
            url: parsed.url,
            name: parsed.name,
            root: parsed.root,
            harness: parsed.harness,
            configPath: parsed.configPath,
            signal: abort.signal,
            onCode: ({ code, approvalUrl, expiresAt }) => {
              console.log(
                [
                  `Pairing code:  ${code}`,
                  `Expires at:    ${expiresAt}`,
                  `Approve with:  interlock runner approve ${code}`,
                  `Approve in UI: ${approvalUrl}`,
                  'Waiting for approval...',
                ].join('\n'),
              );
            },
          });
          console.log(
            [
              'Runner paired.',
              `  Profile:   ${paired.profileId}`,
              `  Client ID: ${paired.clientId}`,
              `  Root:      ${paired.root}`,
              `  Harnesses: ${paired.harnesses.join(', ')}`,
              `  Config:    ${paired.configPath}`,
              "Start the runner with 'interlock runner start'.",
            ].join('\n'),
          );
        } finally {
          process.off('SIGINT', cancel);
          process.off('SIGTERM', cancel);
        }
        return;
      }
      const runner = new RemoteRunner({
        configPath: parsed.configPath,
        logger: (message) => console.error(message),
        onReady: ({ profileId, clientId, root, harnesses }) => {
          console.log(
            `Interlock runner active (profile=${profileId}, clientId=${clientId}, root=${root}, harnesses=${harnesses.join(',')}).`,
          );
        },
      });
      const stop = () => {
        void runner.stop();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try {
        const stopReason = await runner.start();
        if (stopReason === 'unauthorized') {
          process.exitCode = 1;
        }
      } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      }
      return;
    }
    if (argv[0] === 'report') {
      const { filter, json } = parseReportArgs(argv.slice(1));
      const report = await runReportCommand(filter);
      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatWorkflowReport(report));
      }
      return;
    }
    if (argv[0] === 'doctor') {
      const { values } = parseArgs({
        args: argv.slice(1),
        options: {
          live: { type: 'boolean' },
          json: { type: 'boolean' },
        },
      });
      const report = await runDoctorCommand({ live: values.live });
      if (values.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatDoctorReport(report));
      }
      process.exit(report.status === 'fail' ? 1 : 0);
    }
    console.log(JSON.stringify(await runCommand(argv), null, 2));
    return;
  }
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: 'string' },
      port: { type: 'string' },
      workdir: { type: 'string' },
      db: { type: 'string' },
    },
  });
  const port = Number(values.port ?? process.env.INTERLOCK_PORT ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Port must be between 1 and 65535.');
  const paths = resolveDataPaths({
    database:
      values.db === undefined ? undefined : { path: values.db, source: '--db' },
    resolveDatabasePath: true,
  });
  const startupSettings = loadOperatorConfig(
    paths,
    {},
    process.env,
    values.host,
  );
  const engineUrl = internalEngineUrl(startupSettings.host.value, port);
  const database = paths.database.path;
  const healthy = await probeHealthyServer(engineUrl);
  const databaseInUse = healthy && isDatabaseLocked(database);
  if (databaseInUse || (healthy && !values.db && !paths.dataDir)) {
    // The health check does not reveal the server's database; only the lock says it is in use.
    console.log(
      `Interlock is already running at ${engineUrl}.${databaseInUse ? '' : ` It may be using a different database than ${database}; stop it or choose another --port to open that database.`}\nOpen ${engineUrl} in your browser or run 'interlock <command>' to interact with the running engine.`,
    );
    return;
  }
  await startServer({
    port,
    paths,
    startupSettings,
    workdir: resolve(
      values.workdir ?? process.env.INTERLOCK_WORKDIR ?? process.cwd(),
    ),
    ui: fileURLToPath(new URL('./ui/', import.meta.url)),
    connection: {
      command: 'interlock',
      args: ['mcp'],
      development: false,
      engineUrl,
      env: {
        INTERLOCK_URL: engineUrl,
        ...(process.versions.electron || process.env.ELECTRON_RUN_AS_NODE
          ? { ELECTRON_RUN_AS_NODE: '1' }
          : {}),
      },
      fallback: {
        command: process.execPath,
        args: [fileURLToPath(import.meta.url), 'mcp'],
      },
    },
  });
}

main().catch((error) => {
  console.error(commandError(error));
  process.exitCode = 1;
});
