'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const CONTINUE = '刚才的任务因当前会话达到 100 轮模型回复上限而中断，Codex 已自动压缩上下文。请根据压缩摘要和用户最新要求，先核对已完成的工作、当前状态及未完成事项，再从中断处继续原任务。对于可能已执行的操作，请先确认结果，避免重复执行或覆盖已有修改。若任务已完成，请直接汇报结果。';

function isTurnLimit(error) {
  if (typeof error !== 'string') return false;
  // Some providers wrap the error in JSON; older ones return only the text.
  return /\bsession_turn_limit_exceeded\b/i.test(error)
    || /当前会话(?:模型已回复\s*100\s*轮[，,]\s*达到上限|已达\s*100\s*轮上限)/u.test(error)
    || /\bthis conversation has reached 100 model turns\b/i.test(error);
}

async function latest(rpc, limit = 1) {
  const { data } = await rpc('thread/turns/list', {
    limit, sortDirection: 'desc', itemsView: 'notLoaded',
  });
  return data;
}

async function status(rpc) {
  const { thread } = await rpc('thread/read', { includeTurns: false });
  return thread.status.type;
}

// A failed request attempt can still be retried by Codex in the same turn.
// Only a terminal failure of that exact turn is a reason to compact.
async function waitForFailure(rpc, turnId) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const [turn] = await latest(rpc);
    if (turn?.id === turnId && turn.status === 'failed') {
      if (!isTurnLimit(turn.error?.message)) return null;
      const state = await status(rpc);
      if (state === 'idle' || state === 'systemError') return turn;
      if (state !== 'active') return null;
    } else if (turn && (turn.id !== turnId || turn.status === 'completed')) {
      return null;
    }
    await sleep(500);
  }
  return null;
}

// The compact RPC only acknowledges submission. Require a completed, standalone
// contextCompaction immediately after our failed turn, never a later user turn.
async function waitForCompact(rpc, failedId) {
  const deadline = Date.now() + 285000;
  let compactId;
  while (Date.now() < deadline) {
    await sleep(compactId ? 1500 : 500);
    const [turn, previous] = await latest(rpc, 2);
    if (!turn || turn.id === failedId) continue;
    if (previous?.id !== failedId || (compactId && turn.id !== compactId)) return null;
    compactId = turn.id;
    if (turn.status === 'inProgress') continue;
    if (turn.status === 'failed') throw new Error('compaction failed');
    if (turn.status !== 'completed') return null;
    const { data, nextCursor } = await rpc('thread/items/list', {
      turnId: compactId, limit: 2, deferImages: true,
    });
    if (!data.length) continue;
    if (nextCursor || data.length !== 1 || data[0].item.type !== 'contextCompaction') return null;
    if (await status(rpc) === 'idle') return compactId;
  }
  throw new Error('compaction timeout');
}

function releaseGuard(guard, shouldRelease) {
  try {
    if (shouldRelease(fs.readFileSync(guard, 'utf8'))) fs.unlinkSync(guard);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function recover(rpc, turnId, guard) {
  const failed = await waitForFailure(rpc, turnId);
  if (!failed) return;

  // Claim the thread atomically, including across overlapping retry hooks.
  try {
    fs.writeFileSync(guard, turnId, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') return;
    throw error;
  }

  let resuming = false;
  try {
    // /compact can interrupt a running task. Recheck immediately before submitting.
    const [current] = await latest(rpc);
    if (current?.id !== turnId || current.status !== 'failed') return;
    if (!['idle', 'systemError'].includes(await status(rpc))) return;
    await rpc('thread/compact/start');
    const compactId = await waitForCompact(rpc, turnId);
    if (!compactId) return;

    // A queued message or a new user turn takes precedence over our reminder.
    const queue = await rpc('thread/queue/list', { limit: 1 });
    if (queue.data.length) return;
    const [last] = await latest(rpc);
    if (last?.id !== compactId || last.status !== 'completed' || await status(rpc) !== 'idle') return;
    // The next successful sampling result will re-arm automatic recovery. A
    // failed continuation must not recursively trigger another /compact.
    resuming = true;
    await rpc('turn/start', {
      input: [{ type: 'text', text: CONTINUE }],
      parentTurnId: turnId,
      rootTurnId: failed.rootTurnId || turnId,
    });
  } finally {
    if (!resuming) releaseGuard(guard, (owner) => owner === turnId);
  }
}

async function main() {
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (event.hook_event_name !== 'PostModelRequest' || event.kind !== 'sampling'
      || event.agent_id || event.agent_type || event.model !== 'gpt-6.3-astra') return;
  const { thread_id: threadId, turn_id: turnId } = event;
  if (!/^[a-f0-9-]{36}$/i.test(threadId) || !turnId) return;
  const guard = join(process.env.PLUGIN_DATA, `${threadId}.pending`);

  if (event.status === 'completed') {
    // Delayed events from the failed turn itself must not lift the guard.
    if (fs.existsSync(guard)) releaseGuard(guard, (owner) => owner !== turnId);
    return;
  }
  if (event.status !== 'failed' || !isTurnLimit(event.error) || fs.existsSync(guard)) return;
  const { withCodex } = require('./codex.cjs');
  await withCodex(threadId, (rpc) => recover(rpc, turnId, guard));
}

main().catch(() => {
  // Never echo provider errors, prompts, or the daemon's responses to the UI.
  console.error('Astra 自动压缩未能完成。请查看会话状态，必要时手动执行 /compact。');
  process.exitCode = 1;
});
