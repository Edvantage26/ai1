// `ai1 delegate watch`: one line per event of the delegations a conversation launched, for the
// conversation in charge to arm with Claude Code's Monitor (each stdout line reaches it as a notification)
// and relay to the person there: a status change (a question, blocked, done, failed) at once, and while a
// run works, a heartbeat every few minutes with what it is doing (its transcript's last tool call). It ends
// when none of them is running. No network, no model: records and transcripts on this machine.

import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { findTranscriptPath } from '../session/conversation-turns.mjs';
import { readAllDelegationRecords } from './delegate-session.mjs';

export const DEFAULT_HEARTBEAT_MINUTES = 15;
const POLL_MILLISECONDS = 30_000;
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const MAX_STEP_CHARACTERS = 120;

function sleepSynchronously(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function describeDelegation(delegationRecord) {
  return delegationRecord.brief_path ? basename(delegationRecord.brief_path) : delegationRecord.design_for || delegationRecord.session_id;
}

function readTranscriptTail(transcriptPath) {
  const fileSize = statSync(transcriptPath).size;
  const readLength = Math.min(fileSize, TRANSCRIPT_TAIL_BYTES);
  const tailBuffer = Buffer.alloc(readLength);
  const fileDescriptor = openSync(transcriptPath, 'r');
  try {
    readSync(fileDescriptor, tailBuffer, 0, readLength, fileSize - readLength);
  } finally {
    closeSync(fileDescriptor);
  }
  return tailBuffer.toString('utf8');
}

// The last tool call of a transcript in a few words (its description, command or file), or null.
export function describeLastStep(transcriptText) {
  const transcriptLines = transcriptText.split('\n');
  for (let lineIndex = transcriptLines.length - 1; lineIndex >= 0; lineIndex -= 1) {
    let transcriptEvent;
    try {
      transcriptEvent = JSON.parse(transcriptLines[lineIndex]);
    } catch {
      continue;
    }
    const contentBlocks = Array.isArray(transcriptEvent?.message?.content) ? transcriptEvent.message.content : [];
    const toolUse = [...contentBlocks].reverse().find((contentBlock) => contentBlock?.type === 'tool_use');
    if (!toolUse) continue;
    const toolInput = toolUse.input || {};
    const stepText = toolInput.description || toolInput.file_path || toolInput.command || toolInput.prompt || '';
    return `${toolUse.name}${stepText ? `: ${String(stepText).replace(/\s+/g, ' ').slice(0, MAX_STEP_CHARACTERS)}` : ''}`;
  }
  return null;
}

// { minutesRunning, minutesSinceActivity, lastStep } of a running delegation.
export function describeActivity(delegationRecord, { environment = process.env, now = Date.now() } = {}) {
  const transcriptPath = findTranscriptPath(delegationRecord.session_id, environment);
  const lastActivityMilliseconds = transcriptPath ? statSync(transcriptPath).mtimeMs : Date.parse(delegationRecord.updated_at || delegationRecord.started_at);
  return {
    minutesRunning: Math.round((now - Date.parse(delegationRecord.updated_at || delegationRecord.started_at)) / 60_000),
    minutesSinceActivity: Math.round((now - lastActivityMilliseconds) / 60_000),
    lastStep: transcriptPath ? describeLastStep(readTranscriptTail(transcriptPath)) : null,
  };
}

function describeStatusChange(delegationRecord) {
  const subject = `${describeDelegation(delegationRecord)} (${delegationRecord.session_id})`;
  if (delegationRecord.status === 'needs-input') return `${subject}: needs-input - ${delegationRecord.question || 'see ai1 delegate show'}`;
  if (delegationRecord.status === 'blocked') return `${subject}: blocked - ${JSON.stringify(delegationRecord.denied || [])}`;
  if (delegationRecord.status === 'running') return `${subject}: running`;
  return `${subject}: ${delegationRecord.status} - ai1 delegate show ${delegationRecord.session_id}`;
}

// Watches the delegations launched by `callerSessionId` (all of them when null) until none is running.
// `writeLine` gets one line per event; `sleep` and `now` are injectable for tests.
export function watchDelegations({ callerSessionId, heartbeatMinutes = DEFAULT_HEARTBEAT_MINUTES, environment = process.env, writeLine = console.log, sleep = sleepSynchronously, now = () => Date.now(), pollMilliseconds = POLL_MILLISECONDS }) {
  const readOwnRecords = () => readAllDelegationRecords(environment)
    .filter((delegationRecord) => !callerSessionId || delegationRecord.caller_session_id === callerSessionId);
  const lastStatuses = new Map(readOwnRecords().map((delegationRecord) => [delegationRecord.session_id, delegationRecord.status]));
  if (![...lastStatuses.values()].includes('running')) {
    writeLine('ai1 delegate watch: no running delegation of this conversation');
    return 0;
  }
  let nextHeartbeat = now() + heartbeatMinutes * 60_000;
  for (;;) {
    sleep(pollMilliseconds);
    const ownRecords = readOwnRecords();
    for (const delegationRecord of ownRecords) {
      if (lastStatuses.get(delegationRecord.session_id) === delegationRecord.status) continue;
      lastStatuses.set(delegationRecord.session_id, delegationRecord.status);
      writeLine(describeStatusChange(delegationRecord));
    }
    const runningRecords = ownRecords.filter((delegationRecord) => delegationRecord.status === 'running');
    if (!runningRecords.length) {
      writeLine('ai1 delegate watch: no delegation of this conversation is running now');
      return 0;
    }
    if (heartbeatMinutes > 0 && now() >= nextHeartbeat) {
      nextHeartbeat = now() + heartbeatMinutes * 60_000;
      for (const delegationRecord of runningRecords) {
        const { minutesRunning, minutesSinceActivity, lastStep } = describeActivity(delegationRecord, { environment, now: now() });
        writeLine(`${describeDelegation(delegationRecord)}: running ${minutesRunning} min, last activity ${minutesSinceActivity} min ago${lastStep ? `, last step ${lastStep}` : ''}`);
      }
    }
  }
}
