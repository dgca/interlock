import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { CliManager, inspectLink } from '../packages/desktop/src/cliInstall';
import { nativeOperation } from '../packages/desktop/src/cliOperation';

it.runIf(process.platform === 'darwin')(
  'guards exclusive publication, repair, rollback and removal with the Mac helper',
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'interlock-link-')));
    const bin = join(root, 'bin');
    const helper = join(root, 'helper');
    const target = join(bin, 'interlock');
    const paths = {
      target,
      launcher: join(root, "Interlock's $app"),
      receipts: join(root, 'receipts'),
      systemReceipts: join(root, 'system'),
    };
    const open = () =>
      new CliManager(paths, nativeOperation(paths, helper), bin, () =>
        Promise.resolve(bin),
      );
    try {
      execFileSync('/usr/bin/clang', [
        '-Wall',
        '-Werror',
        '-DFIXTURE_BIN="' + bin + '"',
        '-DSYSTEM_RECEIPTS="' + paths.systemReceipts + '"',
        resolve('packages/desktop/native/interlock-link.c'),
        '-o',
        helper,
      ]);
      execFileSync('/usr/bin/codesign', [
        '-f',
        '-s',
        '-',
        '--identifier',
        'com.typeof.interlock.link',
        helper,
      ]);
      writeFileSync(paths.launcher, '#!/bin/sh\n', { mode: 0o755 });
      const manager = open();
      await manager.apply((await manager.inspect()).id, 'install');
      expect(open().status().state).toBe('installed');
      const old = paths.launcher;
      paths.launcher = join(root, 'Moved.app');
      renameSync(old, paths.launcher);
      expect(open().status().state).toBe('broken');
      function inject(action: string, fault: string) {
        const { parent, key, status } = inspectLink(paths);
        expect(() =>
          execFileSync(
            helper,
            [
              action,
              parent,
              action === 'install' ? 'missing' : key,
              status.destination ?? '',
              paths.launcher,
              paths.receipts,
            ],
            { env: { FAULT: fault } },
          ),
        ).toThrow();
      }
      inject('repair', 'after');
      expect(readlinkSync(target)).toBe(old);
      expect(open().status().state).toBe('broken');
      await manager.apply((await manager.inspect()).id, 'repair');
      expect(readlinkSync(target)).toBe(paths.launcher);
      inject('remove', 'occupied');
      expect(readlinkSync(target)).toBe(paths.launcher);
      const stage = manager.status().recovery!;
      expect(readlinkSync(join(stage, 'link'))).toBe('occupied');
      rmSync(stage, { recursive: true });
      inject('remove', 'collision');
      expect(readlinkSync(target)).toBe('arrival');
      expect(readlinkSync(join(stage, 'link'))).toBe(paths.launcher);
      unlinkSync(target);
      renameSync(join(stage, 'link'), target);
      rmSync(stage, { recursive: true });
      await manager.apply((await manager.inspect()).id, 'remove');
      expect(open().status().state).toBe('absent');
      inject('install', 'arrival');
      expect(readlinkSync(target)).toBe('competitor');
      unlinkSync(target);
      writeFileSync(target, 'keep');
      inject('install', '');
      expect(readFileSync(target, 'utf8')).toBe('keep');
      const parent = inspectLink(paths).parent;
      const real = join(root, 'original');
      renameSync(bin, real);
      mkdirSync(join(root, 'other'));
      symlinkSync(join(root, 'other'), bin);
      expect(() =>
        execFileSync(helper, [
          'install',
          parent,
          'missing',
          '',
          paths.launcher,
          paths.receipts,
        ]),
      ).toThrow();
      expect(readFileSync(join(real, 'interlock'), 'utf8')).toBe('keep');
      unlinkSync(bin);
      expect(() => readlinkSync(join(root, 'other', 'interlock'))).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
