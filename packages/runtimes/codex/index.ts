import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve, toNamespacedPath } from 'node:path';
import { createInterface } from 'node:readline';

type Fields = Record<string, unknown>;
type Method = 'initialize' | 'account/read' | 'model/list' | 'skills/list'
  | 'app/installed' | 'thread/read' | 'thread/turns/list';
type Read = (method: Method, params: Fields) => Promise<Fields>;

function record(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Unexpected Codex response');
  }
  return value as Fields;
}

function rows(value: unknown): Fields[] {
  if (!Array.isArray(value)) throw new Error('Missing Codex entries');
  return value.map(record);
}

function sameDirectory(cwd: string, actual: unknown) {
  return typeof actual === 'string' && isAbsolute(actual)
    && relative(toNamespacedPath(cwd), toNamespacedPath(actual)) === '';
}

// Avoid searching the target directory implicitly on Windows. Never run a shell or a .cmd shim.
function cliPath(): string {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder)) continue;
    const file = join(folder, process.platform === 'win32' ? 'codex.exe' : 'codex');
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      // Continue to the next PATH entry.
    }
  }
  throw new Error('Install the native Codex CLI on PATH and check codex login status');
}

// One short-lived stdio session per probe. No subscriptions, login flow, turns or approvals.
async function session<T>(cwd: string, run: (reader: CodexReader) => Promise<T>): Promise<T> {
  const child = spawn(cliPath(), ['app-server', '--stdio'], {
    cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const replies = lines[Symbol.asyncIterator]();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill();
  };
  const timer = setTimeout(stop, 20_000);
  child.on('error', stop);
  child.stdin.on('error', stop);
  lines.on('error', stop);
  let bytes = 0;
  child.stdout.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) stop();
  });

  let sequence = 0;
  const send = (message: Fields) => child.stdin.write(JSON.stringify(message) + '\n');
  const read: Read = async (method, params) => {
    if (stopped) throw new Error('Codex unavailable');
    const id = ++sequence;
    send({ id, method, params });
    for (;;) {
      const next = await replies.next();
      if (next.done || stopped) throw new Error('Codex disconnected');
      const reply = record(JSON.parse(next.value));
      if (typeof reply.method === 'string') {
        if (reply.id != null) throw new Error('Unexpected server request');
        continue; // Ignore notifications without copying their contents to logs.
      }
      if (reply.id !== id || reply.error) throw new Error('Codex request failed');
      return record(reply.result);
    }
  };
  try {
    await read('initialize', {
      clientInfo: { name: 'voice_workspace_bridge', title: 'Voice Workspace Bridge', version: '0.1.0' },
    });
    send({ method: 'initialized' });
    const result = await run(new CodexReader(read));
    if (stopped) throw new Error();
    return result;
  } catch {
    // Errors, stderr, account records, paths and message contents can contain personal data.
    throw new Error('Codex probe failed. Check CLI version, login, working directory and test target.');
  } finally {
    clearTimeout(timer);
    stop();
  }
}

async function pages(read: Read, method: 'model/list' | 'thread/turns/list', params: Fields) {
  const entries: Fields[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result: Fields = await read(method, { ...params, cursor, limit: 20 });
    entries.push(...rows(result.data));
    if (result.nextCursor === null) return entries;
    if (typeof result.nextCursor !== 'string' || result.nextCursor === cursor) break;
    cursor = result.nextCursor;
  }
  throw new Error('Codex pagination did not complete');
}

type Auth = 'chatgpt' | 'apiKey' | 'amazonBedrock' | 'gcp' | 'none' | 'unknown';

function authType(account: unknown): Auth {
  if (account === null) return 'none';
  const { type } = record(account);
  switch (type) {
    case 'chatgpt': case 'apiKey': case 'amazonBedrock': case 'gcp': return type;
    default: return 'unknown';
  }
}

function slug(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(value)) {
    throw new Error('Unrecognized model or effort');
  }
  return value;
}

// The injectable read function lets synthetic tests exercise the same privacy boundary.
export class CodexReader {
  private readonly read: Read;

  constructor(read: Read) {
    this.read = read;
  }

  async inspect(cwd: string) {
    const auth = authType((await this.read('account/read', { refreshToken: false })).account);
    const models = await pages(this.read, 'model/list', { includeHidden: false })
      .then(list => list.filter(m => m.hidden === false).map(m => ({
        model: slug(m.model),
        efforts: rows(m.supportedReasoningEfforts).map(e => slug(e.reasoningEffort)),
      }))).catch(() => null);
    const skills = await this.read('skills/list', { cwds: [cwd], forceReload: false }).then(result => {
      const entry = rows(result.data).find(item => sameDirectory(cwd, item.cwd));
      if (!entry) return null;
      const items = rows(entry.skills);
      return {
        installed: items.length,
        enabled: items.filter(s => s.enabled === true).length,
        errors: rows(entry.errors).length,
      };
    }).catch(() => null);
    const apps = await this.read('app/installed', { forceRefresh: false }).then(result => {
      const items = rows(result.apps);
      return {
        installed: items.length,
        enabled: items.filter(a => a.enabled === true).length,
        callable: items.filter(a => a.enabled === true && a.callable === true).length,
      };
    }).catch(() => null);
    return { auth, models, skills, apps } as const;
  }

  async verify(cwd: string, threadId: string, marker: string) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(threadId)
      || marker.trim().length < 6 || marker.length > 256) {
      throw new Error('Use a test thread UUID and a distinctive marker');
    }
    const { thread } = await this.read('thread/read', { threadId, includeTurns: false });
    const metadata = record(thread);
    if (metadata.id !== threadId || !sameDirectory(cwd, metadata.cwd)) {
      throw new Error('Codex thread identity mismatch');
    }
    const status = record(metadata.status).type;
    if (status !== 'active' && status !== 'idle' && status !== 'notLoaded' && status !== 'systemError') {
      throw new Error('Unexpected Codex thread status');
    }
    const turns = await pages(this.read, 'thread/turns/list', {
      threadId, itemsView: 'full', sortDirection: 'asc',
    });
    let userMarker = false;
    let assistantMarker = false;
    let laterTurnMarker = false;
    let completed = 0;
    let lastStatus: string | null = null;
    const seen = new Set<string>();
    for (const turn of turns) {
      if (turn.itemsView !== 'full' || typeof turn.id !== 'string' || seen.has(turn.id)) {
        throw new Error('Incomplete Codex history');
      }
      seen.add(turn.id);
      if (turn.status !== 'completed' && turn.status !== 'interrupted'
        && turn.status !== 'failed' && turn.status !== 'inProgress') {
        throw new Error('Unexpected Codex turn status');
      }
      lastStatus = turn.status;
      if (turn.status === 'completed') completed++;
      const previouslySeen = userMarker;
      let repeatedByUser = false;
      let answerMatches = false;
      for (const item of rows(turn.items)) {
        if (item.type === 'userMessage') {
          repeatedByUser ||= rows(item.content).some(part => part.type === 'text'
            && typeof part.text === 'string' && part.text.includes(marker));
          userMarker ||= repeatedByUser;
        }
        if (item.type === 'agentMessage' && turn.status === 'completed' && userMarker
          && typeof item.text === 'string' && item.text.includes(marker)) {
          assistantMarker = true;
          answerMatches = true;
        }
      }
      laterTurnMarker ||= previouslySeen && !repeatedByUser && answerMatches;
    }
    return {
      verified: userMarker, userMarker, assistantMarker, laterTurnMarker, turns: turns.length, completed, lastStatus, status,
    } as const;
  }
}

export function inspectCodex(cwd: string) {
  return session(resolve(cwd), reader => reader.inspect(resolve(cwd)));
}

export function verifyCodexThread(cwd: string, threadId: string, marker: string) {
  return session(resolve(cwd), reader => reader.verify(resolve(cwd), threadId, marker));
}
