import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWireString } from '../src/core/ssh-keys.mjs';

// Tests that dispatch with the real environment must not fill the person's decision log.
process.env.AI1_DECISION_LOG = '0';
// A session started by `ai1 delegate` exports CLAUDE_PROJECT_DIR to its shell, and the dispatcher would
// resolve that repo instead of the test's temporary project; tests that need it pass it explicitly.
delete process.env.CLAUDE_PROJECT_DIR;

// Creates a throwaway project directory, optionally with a .ai1/config.json.
export function createTemporaryProject(ai1Config) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'ai1-test-'));
  if (ai1Config !== undefined) {
    mkdirSync(join(projectRoot, '.ai1'), { recursive: true });
    const configText = typeof ai1Config === 'string' ? ai1Config : JSON.stringify(ai1Config);
    writeFileSync(join(projectRoot, '.ai1', 'config.json'), configText);
  }
  return projectRoot;
}

// An ssh-ed25519 key pair written as OpenSSH files (`<name>` + `<name>.pub`) into `<homeDirectory>/.ssh`,
// built with Node only (no ssh-keygen). A `cipherName` other than 'none' marks it passphrase-protected.
export function writeSshEd25519KeyPair(homeDirectory, keyName = 'id_ed25519', { cipherName = 'none' } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicBytes = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const seedBytes = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
  const wireUint32 = (numberValue) => {
    const numberBytes = Buffer.alloc(4);
    numberBytes.writeUInt32BE(numberValue);
    return numberBytes;
  };
  const publicBlob = Buffer.concat([encodeWireString('ssh-ed25519'), encodeWireString(publicBytes)]);
  let privateSection = Buffer.concat([
    wireUint32(7), wireUint32(7), encodeWireString('ssh-ed25519'), encodeWireString(publicBytes),
    encodeWireString(Buffer.concat([seedBytes, publicBytes])), encodeWireString('test@machine'),
  ]);
  for (let paddingByte = 1; privateSection.length % 8; paddingByte += 1) privateSection = Buffer.concat([privateSection, Buffer.from([paddingByte])]);
  const keyBytes = Buffer.concat([
    Buffer.from('openssh-key-v1\0', 'latin1'), encodeWireString(cipherName), encodeWireString(cipherName === 'none' ? 'none' : 'bcrypt'),
    encodeWireString(''), wireUint32(1), encodeWireString(publicBlob), encodeWireString(privateSection),
  ]);
  const sshDirectory = join(homeDirectory, '.ssh');
  mkdirSync(sshDirectory, { recursive: true });
  const base64Lines = keyBytes.toString('base64').match(/.{1,70}/g).join('\n');
  writeFileSync(join(sshDirectory, keyName), `-----BEGIN OPENSSH PRIVATE KEY-----\n${base64Lines}\n-----END OPENSSH PRIVATE KEY-----\n`, { mode: 0o600 });
  const publicLine = `ssh-ed25519 ${publicBlob.toString('base64')} test@machine`;
  writeFileSync(join(sshDirectory, `${keyName}.pub`), `${publicLine}\n`);
  return { publicLine, publicBlob, seedBytes, publicBytes };
}

export function bashPayload(projectRoot, commandLine) {
  return {
    session_id: 'test-session',
    hook_event_name: 'PreToolUse',
    cwd: projectRoot,
    tool_name: 'Bash',
    tool_input: { command: commandLine },
  };
}

// A git checkout named `folderName` with one remote, as files only (no git process).
export function createFakeRepo(folderName, remoteUrl) {
  const repoRoot = join(mkdtempSync(join(tmpdir(), 'ai1-privacy-')), folderName);
  mkdirSync(join(repoRoot, '.git'), { recursive: true });
  writeFileSync(join(repoRoot, '.git', 'config'), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${remoteUrl}\n`);
  return repoRoot;
}

// A transcript as Claude Code writes it: entries chained by uuid/parentUuid, tool results and injected
// (isMeta) user entries that are not the person's turns, a sidechain, and a line still being written.
export function writeTranscript(configDirectory, sessionId) {
  const transcriptEntries = [
    { type: 'user', uuid: 'u1', parentUuid: null, promptId: 'p1', timestamp: '2026-11-28T10:00:00.000Z', message: { content: 'Build the export\nwith CSV' } },
    { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { content: [{ type: 'tool_use' }] } },
    { type: 'user', uuid: 't1', parentUuid: 'a1', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'assistant', uuid: 'a2', parentUuid: 't1', message: { content: [{ type: 'text', text: 'Done.' }] } },
    { type: 'attachment', uuid: 'x1', parentUuid: 'a2' },
    { type: 'user', uuid: 'u2', parentUuid: 'x1', promptId: 'p2', timestamp: '2026-11-28T10:05:00.000Z', message: { content: [{ type: 'text', text: 'By the way, the login is slow' }] } },
    { type: 'user', uuid: 'm1', parentUuid: 'u2', isMeta: true, message: { content: [{ type: 'text', text: 'Stop hook feedback: ...' }] } },
    { type: 'assistant', uuid: 's1', parentUuid: 'u2', isSidechain: true, message: { content: [] } },
    { type: 'assistant', uuid: 'a3', parentUuid: 'm1', message: { content: [{ type: 'text', text: 'Looking.' }] } },
  ];
  const projectDirectory = join(configDirectory, 'projects', '-repo');
  mkdirSync(projectDirectory, { recursive: true });
  writeFileSync(join(projectDirectory, `${sessionId}.jsonl`), `${transcriptEntries.map((transcriptEntry) => JSON.stringify(transcriptEntry)).join('\n')}\n{"type":"user","uui`);
}
