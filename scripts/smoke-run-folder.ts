import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { _electron as electron } from 'playwright';
import { blankDefinition } from '@interlock/core';
import { Engine } from '@interlock/runtime';
import { Store } from '@interlock/storage';

assert.equal(process.platform, 'darwin');
const scratch = resolve(process.argv[2] ?? '.tasks/open-run');
assert(scratch.startsWith(resolve('.tasks') + sep));
mkdirSync(scratch, { recursive: true });
const dir = mkdtempSync(join(scratch, 'desktop-'));
const data = join(dir, 'library');
const db = join(data, 'interlock.db');
const appPath = join(dir, 'Interlock.app');
const contents = join(appPath, 'Contents');
const bin = join(contents, 'Resources/bin');
const helper = join(bin, 'interlock-open-run');
const saved = join(dir, 'production-helper');
const executablePath = join(contents, 'MacOS/Interlock');

async function launch(id: string) {
  const socket = createServer();
  await new Promise<void>((res) => socket.listen(0, '127.0.0.1', res));
  const port = String((socket.address() as AddressInfo).port);
  await new Promise<void>((res) => socket.close(() => res()));
  const app = await electron.launch({
    executablePath,
    args: ['--user-data-dir=' + join(dir, 'user')],
    cwd: dir,
    timeout: 15000,
    env: {
      HOME: dir,
      CFFIXED_USER_HOME: dir,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      SHELL: '/bin/sh',
      INTERLOCK_PORT: port,
      INTERLOCK_DATA_DIR: data,
      INTERLOCK_WORKDIR: dir,
      INTERLOCK_DB: db,
    },
  });
  try {
    const page = await app.firstWindow({ timeout: 15000 });
    page.setDefaultTimeout(7000);
    const origin = 'http://127.0.0.1:' + port;
    await page.waitForURL(origin + '/**');
    await page.goto(origin + '/runs/' + id);
    await page.getByRole('tab', { name: 'Run details' }).click();
    const open = page.getByRole('button', { name: 'Open folder' });
    await open.waitFor();
    const invoke = (key: string) =>
      page.evaluate(async (key) => {
        try {
          await window.interlockSettings!.openRunFolder!(key);
          return true;
        } catch {
          return false;
        }
      }, key);
    const can = () =>
      page.evaluate(() => window.interlockSettings!.canOpenRunFolder!());
    return { app, page, open, can, invoke };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function smoke() {
  const arch = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
  execFileSync('/usr/bin/ditto', [
    resolve('packages/desktop/release', arch, 'Interlock.app'),
    appPath,
  ]);
  for (const file of [helper, join(bin, 'interlock-run-fs')]) {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', file]);
    assert.deepEqual(
      execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8' })
        .trim()
        .split(/\s+/)
        .sort(),
      ['arm64', 'x86_64'],
    );
  }
  const engine = new Engine(new Store(db), dir);
  let id: string;
  try {
    const w = engine.create('Local folder smoke', '', blankDefinition());
    engine.publish(w.id);
    id = engine.start(w.id, null).run.id;
    engine.cancel(id);
  } finally {
    engine.stop();
    engine.store.close();
  }
  const root = join(data, 'runs');
  const source = join(root, id);
  const neighbor = join(dir, 'neighbor');
  mkdirSync(neighbor);
  writeFileSync(join(source, 'verified.txt'), 'original');
  writeFileSync(join(neighbor, 'verified.txt'), 'neighbor');
  const fixture = join(dir, 'fixture');
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-framework',
    'AppKit',
    '-DFIXTURE=' + JSON.stringify(dir),
    '-DRUN_ID=' + JSON.stringify(id),
    'tests/fixtures/open-run.m',
    '-o',
    fixture,
  ]);
  execFileSync('/usr/bin/codesign', [
    '--force',
    '--sign',
    '-',
    '--identifier',
    'com.typeof.interlock-open-run',
    fixture,
  ]);
  const { app, page, open, can, invoke } = await launch(id);
  try {
    assert(!(await invoke(source)));
    assert(!(await invoke(randomUUID())));
    renameSync(helper, saved);
    assert(!(await can()));
    assert(!(await invoke(id)));
    writeFileSync(helper, 'unsigned', { mode: 0o700 });
    assert(!(await can()));
    assert(!(await invoke(id)));
    rmSync(helper);
    symlinkSync(saved, helper);
    assert(!(await can()));
    assert(!(await invoke(id)));
    rmSync(helper);
    copyFileSync(fixture, helper);
    chmodSync(helper, 0o600);
    assert(!(await can()));
    assert(!(await invoke(id)));
    chmodSync(helper, 0o755);
    assert(await can());
    console.log(
      'Rejected path, stale ID, missing, unsigned and non-executable helpers',
    );
    const received = join(dir, 'received');
    const request = join(dir, 'request');
    for (const phase of ['reference', 'handoff', 'open']) {
      for (const part of ['root', 'leaf']) {
        for (const kind of ['directory', 'link']) {
          const target = part === 'root' ? root : source;
          const label = [phase, part, kind].join(' ');
          writeFileSync(request, label);
          rmSync(received, { force: true });
          const result = await invoke(id);
          assert(existsSync(target + '-saved'), label);
          assert.equal(result, phase === 'open', label);
          if (phase === 'open')
            assert.equal(readFileSync(received, 'utf8'), 'original');
          else assert(!existsSync(received), label);
          rmSync(target, { recursive: true });
          renameSync(target + '-saved', target);
          assert.equal(
            readFileSync(join(neighbor, 'verified.txt'), 'utf8'),
            'neighbor',
          );
          console.log(label, 'passed');
        }
      }
    }
    writeFileSync(request, 'normal');
    rmSync(received, { force: true });
    await open.press('Enter');
    await page.waitForFunction(
      () => document.activeElement?.textContent === 'Open folder',
    );
    // A second IPC round trip waits for the synchronous open handler.
    assert(await can());
    assert.equal(readFileSync(received, 'utf8'), 'original');
    renameSync(saved, helper);
  } finally {
    await app.close();
  }
  const cold = await launch(id);
  try {
    assert(await cold.can());
    assert(await cold.invoke(id));
    console.log(
      'Restored packaged helper opened the registered fixture after cold start',
    );
  } finally {
    await cold.app.close();
  }
}
try {
  await smoke();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
