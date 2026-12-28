'use strict';

const { once } = require('node:events');
const { connect } = require('node:net');
const { homedir } = require('node:os');
const { join } = require('node:path');
const WebSocket = require('ws');
const { name, version } = require('../plugin.json');

// Reuse the daemon that owns the live TUI thread. Starting a second app-server
// would load an independent copy of the same conversation.
async function withCodex(threadId, run) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const path = join(home, 'app-server-control', 'app-server-control.sock');
  const socket = new WebSocket('ws://localhost/rpc', {
    createConnection: () => connect({ path }),
    handshakeTimeout: 5000,
    perMessageDeflate: false,
  });
  let sequence = 0;
  let pending;

  // Only one call at a time. Notifications and server requests are not replies.
  socket.on('message', (data) => {
    if (!pending) return;
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return pending.reject(new Error('invalid RPC message'));
    }
    if (message.method || message.id !== pending.id) return;
    if (message.error) pending.reject(new Error(`RPC failed: ${pending.method}`));
    else pending.resolve(message.result);
  });
  socket.on('error', () => pending?.reject(new Error('socket error')));
  socket.on('close', () => pending?.reject(new Error('socket closed')));

  async function request(method, params) {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('socket closed');
    const id = ++sequence;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending = { id, method, resolve, reject };
        timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 8000);
        socket.send(JSON.stringify({ id, method, params }));
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }

  try {
    await once(socket, 'open');
    await request('initialize', {
      clientInfo: { name, version },
      capabilities: { experimentalApi: true },
    });
    socket.send(JSON.stringify({ method: 'initialized' }));
    return await run((method, params = {}) => request(method, { ...params, threadId }));
  } finally {
    socket.close();
    setTimeout(() => socket.terminate(), 1000).unref();
  }
}

module.exports = { withCodex };
