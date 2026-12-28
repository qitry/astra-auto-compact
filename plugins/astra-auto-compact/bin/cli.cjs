#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { name, version } = require('../plugin.json');

function codex(args) {
  return JSON.parse(execFileSync('codex', ['plugin', ...args, '--json'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }));
}

function install() {
  if (process.platform === 'win32') throw new Error('请在 Linux 或 macOS 的 Codex CLI 中安装。');
  const pkg = resolve(__dirname, '..');
  const market = fs.existsSync(join(pkg, 'marketplace.json'))
    ? require('../marketplace.json') : require('../../../.agents/plugins/marketplace.json');
  const id = `${name}@${market.name}`;
  // npx may evict its cache at any time. Keep the registered source independent.
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const root = resolve(home, 'plugin-sources', name);
  const { marketplaces } = codex(['marketplace', 'list']);
  const existing = marketplaces.find((entry) => entry.name === market.name);
  if (existing && resolve(existing.root) !== root) {
    throw new Error(`${market.name} 已由 ${existing.root} 管理。请从原目录安装或更新 ${id}。`);
  }

  const relative = `./plugins/${name}-${version}`;
  const dest = join(root, relative);
  const configDir = join(root, '.agents', 'plugins');
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  fs.copyFileSync(join(pkg, 'plugin.json'), join(dest, 'plugin.json'));
  fs.cpSync(join(pkg, 'hooks'), join(dest, 'hooks'), { recursive: true });
  fs.cpSync(dirname(require.resolve('ws/package.json')), join(dest, 'node_modules', 'ws'), {
    recursive: true,
  });
  const license = fs.existsSync(join(pkg, 'LICENSE')) ? join(pkg, 'LICENSE') : resolve(pkg, '../../LICENSE');
  fs.copyFileSync(license, join(dest, 'LICENSE'));
  market.plugins.find((plugin) => plugin.name === name).source.path = relative;
  fs.writeFileSync(join(configDir, 'marketplace.json'), JSON.stringify(market, null, 2) + '\n');
  if (!existing) codex(['marketplace', 'add', root]);
  const installed = codex(['add', id]);
  console.log(`已安装 ${installed.pluginId} ${installed.version}。`);
  console.log('重新打开 Codex，在 /hooks 中查看并信任该插件的 PostModelRequest 钩子。');
}

const command = process.argv[2];
if (command === 'install') {
  try {
    install();
  } catch (error) {
    console.error(error.code === 'ENOENT' && error.path === 'codex'
      ? '未找到 codex，请先安装 Codex CLI。' : error.message);
    process.exitCode = 1;
  }
} else if (command === '--version' || command === '-v') {
  console.log(version);
} else {
  console.log(`安装：npx ${name}@latest install`);
  if (command && !['--help', '-h'].includes(command)) process.exitCode = 1;
}
