import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { MAX_TOKEN_LENGTH, TokenError, encodeEnvironmentD, normalizeToken, redactSecrets, shQuote, validateToken } from '../src/config/token.js';
import { LAUNCHD_EXPOSURE, createTokenStore, credentialsRecordPath, environmentDDir, renderEnvironmentD, renderShellSnippet } from '../src/config/tokenStore.js';
import { TOKEN_ENV } from '../src/platform.js';
import { run, type Runner, type RunResult } from '../src/util/proc.js';
import { cleanup, SECRET, tmp } from './helpers.js';

const dirs: string[] = [];
const t = () => {
  const d = tmp();
  dirs.push(d);
  return d;
};
afterEach(() => cleanup(...dirs.splice(0)));

/** Tokens that exercise quoting rules of POSIX sh, PowerShell, cmd and systemd environment.d. */
const NASTY = [
  "a'b",
  'a"b',
  'a$b',
  'a${HOME}b',
  'a$$b',
  'a`id`b',
  'a$(id)b',
  'a\\b',
  'a\\',
  '\\n',
  'a;b|c&d',
  'a%PATH%b',
  'a#b',
  '#lead',
  ';lead',
  '~/x',
  '*',
  '?',
  '[a]',
  '!x',
  '(a)',
  '<a>',
  'a=b',
  '"\'',
  "''",
  "\\'$\"`",
  '-----BEGIN-----',
  'Zm9vYmFy+/==',
];

const ok: RunResult = { code: 0, stdout: '', stderr: '' };

/**
 * Independent decoder for the environment.d(5) value syntax, written from the man page rules
 * (not from the encoder): backslash consumes itself and keeps the next character, `$$` is a literal dollar,
 * any other `$` starts an expansion, quotes are stripped.
 */
function decodeEnvironmentD(line: string): { value: string; expanded: boolean } {
  const eq = line.indexOf('=');
  const rest = line.slice(eq + 1).replace(/^\s+|\s+$/g, '');
  let value = '';
  let expanded = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i] as string;
    if (!quote && (c === '"' || c === "'")) {
      quote = c;
      continue;
    }
    if (quote && c === quote) {
      quote = undefined;
      continue;
    }
    if (c === '\\' && quote !== "'") {
      const n = rest[i + 1];
      if (n === undefined) break;
      if (n === '\n') {
        i++;
        continue;
      }
      if (quote === '"' && !['"', '$', '\\', '`'].includes(n)) {
        value += c;
        continue;
      }
      value += n;
      i++;
      continue;
    }
    if (c === '$') {
      if (rest[i + 1] === '$') {
        value += '$';
        i++;
        continue;
      }
      expanded = true;
      continue;
    }
    value += c;
  }
  return { value, expanded };
}

describe('token validation', () => {
  it('accepts printable ASCII including shell metacharacters', () => {
    for (const tok of NASTY) assert.equal(validateToken(tok), tok);
  });
  it('trims surrounding whitespace only when normalizing', () => {
    assert.equal(normalizeToken('  abc123456\r\n'), 'abc123456');
    assert.throws(() => validateToken(' abc123456'), TokenError);
  });
  it('rejects empty, internal whitespace, control, non-ASCII and overlong values without echoing them', () => {
    const bad = ['', '   ', 'abc def', "a'; Remove-Item *", 'abc\tdef', 'abc\u0000def', 'abc\u00e9def', 'abc\u2028def', 'x'.repeat(MAX_TOKEN_LENGTH + 1)];
    for (const b of bad) {
      assert.throws(
        () => normalizeToken(b),
        (e: Error) => e instanceof TokenError && !(b.trim().length > 3 && e.message.includes(b.trim())),
        JSON.stringify(b.slice(0, 12)),
      );
    }
  });
});

describe('redaction and quoting helpers', () => {
  it('redacts known secrets and anything shaped like a bearer credential', () => {
    const text = `failed with Authorization: Bearer ${SECRET} and again ${SECRET}!`;
    const out = redactSecrets(text, [SECRET]);
    assert.ok(!out.includes(SECRET));
    assert.match(out, /Bearer \[REDACTED\]/);
    assert.ok(!redactSecrets('Authorization: Bearer abc.def-ghi', []).includes('abc.def'));
  });
  it('does not mangle ordinary prose that mentions a bearer token', () => {
    const sentence = 'store the bearer token for Kiro in: Windows user environment variable LENS_STUDIO_MCP_TOKEN';
    assert.equal(redactSecrets(sentence, []), sentence);
    assert.equal(redactSecrets('The bearer credential is invalid', [SECRET]), 'The bearer credential is invalid');
    assert.ok(!redactSecrets('Authorization: Bearer abc123-XYZ.long_value', []).includes('abc123'));
  });
  it('redacts a secret that contains regex or shell characters', () => {
    const tok = "a$b'c\\d.*";
    assert.ok(!redactSecrets(`oops ${tok} oops`, [tok]).includes(tok));
  });
  it('quotes for sh so that the value survives unchanged', () => {
    assert.equal(shQuote("a'b"), `'a'\\''b'`);
    assert.equal(shQuote('plain'), "'plain'");
  });
  it('encodes environment.d values that decode back to the token without expansion', () => {
    for (const tok of NASTY) {
      const line = `X=${encodeEnvironmentD(tok)}`;
      const d = decodeEnvironmentD(line);
      assert.equal(d.value, tok, `token ${JSON.stringify(tok)} encoded as ${line}`);
      assert.equal(d.expanded, false, `unexpected expansion for ${JSON.stringify(tok)}`);
    }
  });
});

/** In-memory stand-in for the Windows user environment, driven through the same PowerShell calls the store makes. */
function fakePowerShell(initial?: string): { runner: Runner; calls: Array<{ cmd: string; args: string[]; input?: string }>; value: () => string | undefined } {
  let value = initial;
  const calls: Array<{ cmd: string; args: string[]; input?: string }> = [];
  const runner: Runner = (cmd, args, opts) => {
    calls.push({ cmd, args, ...(opts?.input !== undefined ? { input: opts.input } : {}) });
    const src = args[args.length - 1] ?? '';
    if (src.includes('GetEnvironmentVariable')) return { code: 0, stdout: value ?? '', stderr: '' };
    if (src.includes('$null')) {
      value = undefined;
      return ok;
    }
    if (src.includes('SetEnvironmentVariable')) {
      value = opts?.input ?? '';
      return ok;
    }
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  return { runner, calls, value: () => value };
}

describe('Windows token storage (mocked PowerShell)', () => {
  const mk = (runner: Runner, home = t()) => ({ store: createTokenStore({ platform: 'win32', runner, env: { LENS_STUDIO_KIRO_HOME: join(home, 'state') } }), home });

  it('passes the token through stdin, never through arguments or PowerShell source', () => {
    const ps = fakePowerShell();
    const { store } = mk(ps.runner);
    const r = store.persist(SECRET);
    assert.equal(r.ok, true);
    assert.equal(ps.calls[0]?.input, SECRET);
    assert.ok(!ps.calls.some((c) => c.args.join(' ').includes(SECRET)));
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('uses identical PowerShell source for every token, so nothing is interpolated', () => {
    const a = fakePowerShell();
    const b = fakePowerShell();
    mk(a.runner).store.persist("a'b$(Get-Date)`c");
    mk(b.runner).store.persist('zzzzzzzz');
    assert.deepEqual(a.calls.map((c) => c.args), b.calls.map((c) => c.args));
  });

  it('stores and reads back every nasty token unchanged', () => {
    for (const tok of NASTY) {
      const ps = fakePowerShell();
      const { store } = mk(ps.runner);
      assert.equal(store.persist(tok).ok, true, tok);
      assert.equal(ps.value(), tok);
      assert.equal(store.read(), tok);
    }
  });

  it('rejects tokens with unsafe characters', () => {
    const { store } = mk(fakePowerShell().runner);
    assert.throws(() => store.persist("a'; Remove-Item *"), /whitespace/);
    assert.throws(() => store.persist('abc\u0000def'), TokenError);
  });

  it('reports a failed write without leaking the token', () => {
    const { store } = mk(() => ({ code: 1, stdout: '', stderr: `denied for ${SECRET}` }));
    const r = store.persist(SECRET);
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('does not report success when the value does not read back identically, and records nothing', () => {
    const lossy: Runner = (_c, args) => (args.join(' ').includes('GetEnvironmentVariable') ? { code: 0, stdout: 'truncated', stderr: '' } : ok);
    const { store, home } = mk(lossy);
    assert.equal(store.persist(SECRET).ok, false);
    assert.equal(existsSync(join(home, 'state', 'credentials.json')), false);
  });

  it('removes only the value it recorded and only while it is unchanged', () => {
    const ps = fakePowerShell();
    const { store } = mk(ps.runner);
    store.persist(SECRET);
    const r = store.remove();
    assert.equal(r.removed.length, 1);
    assert.equal(ps.value(), undefined);

    const ps2 = fakePowerShell();
    const m2 = mk(ps2.runner);
    m2.store.persist(SECRET);
    ps2.runner('powershell', ['-Command', "SetEnvironmentVariable(user changed it)"], { input: 'user-set-this-value' });
    const r2 = m2.store.remove();
    assert.equal(r2.removed.length, 0);
    assert.match(r2.kept.join(' '), /changed since setup/);
    assert.equal(ps2.value(), 'user-set-this-value');
  });

  it('leaves a variable alone that this tool never recorded', () => {
    const ps = fakePowerShell('user-owned-value-123');
    const r = mk(ps.runner).store.remove();
    assert.equal(r.removed.length, 0);
    assert.match(r.kept.join(' '), /not set by lens-studio-kiro/);
    assert.equal(ps.value(), 'user-owned-value-123');
  });

  it('refuses an invalid variable name instead of building PowerShell source from it', () => {
    assert.throws(() => createTokenStore({ platform: 'win32', runner: ok2(), varName: "X'; calc; '" }), /Invalid environment variable name/);
  });
});

function ok2(): Runner {
  return () => ok;
}

describe('Windows token storage (real PowerShell)', { skip: process.platform !== 'win32' ? 'runs on Windows only' : false }, () => {
  it('round-trips tokens containing quotes, dollars, backticks and percent signs through the real user environment', () => {
    const name = `LSK_TEST_TOKEN_${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const home = t();
    const store = createTokenStore({ platform: 'win32', runner: run, env: { LENS_STUDIO_KIRO_HOME: join(home, 'state') }, varName: name });
    try {
      for (const tok of ["a'b\"c$d`e;f|g&h%PATH%#i\\j", '$(Get-Process)', "''\"`'$"]) {
        const r = store.persist(tok);
        assert.equal(r.ok, true, r.note);
        assert.equal(store.read(), tok);
      }
      const removed = store.remove();
      assert.equal(removed.removed.length, 1);
      assert.equal(store.read(), undefined);
    } finally {
      run('powershell', ['-NoProfile', '-NonInteractive', '-Command', `[Environment]::SetEnvironmentVariable('${name}', $null, 'User')`]);
    }
  });
});

describe('Linux token storage', () => {
  const mk = (extraEnv: NodeJS.ProcessEnv = {}) => {
    const home = t();
    const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state'), ...extraEnv };
    return { home, env, store: createTokenStore({ platform: 'linux', runner: () => ok, env, home }) };
  };
  const posix = process.platform !== 'win32';

  it('writes the token file and environment.d entry with owner-only permissions and exact content', () => {
    const { home, store } = mk();
    const r = store.persist(SECRET);
    assert.equal(r.ok, true);
    const tokenFile = join(home, 'state', 'token');
    const envd = join(home, '.config', 'environment.d', '60-lens-studio-kiro.conf');
    assert.equal(readFileSync(tokenFile, 'utf8'), SECRET);
    assert.ok(existsSync(envd));
    if (posix) {
      assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
      assert.equal(statSync(envd).mode & 0o777, 0o600);
      assert.equal(statSync(join(home, 'state')).mode & 0o777, 0o700);
    }
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('creates the environment.d directory when it does not exist', () => {
    const { home, store } = mk();
    assert.equal(existsSync(join(home, '.config')), false);
    assert.equal(store.persist(SECRET).ok, true);
    assert.ok(existsSync(join(home, '.config', 'environment.d')));
  });

  it('honours an absolute XDG_CONFIG_HOME and ignores a relative one', () => {
    const xdg = t();
    assert.equal(environmentDDir({ XDG_CONFIG_HOME: xdg }, '/home/u'), join(xdg, 'environment.d'));
    assert.equal(environmentDDir({ XDG_CONFIG_HOME: 'relative/dir' }, '/home/u'), join('/home/u', '.config', 'environment.d'));
  });

  it('encodes every nasty token so environment.d decodes it exactly, with no expansion', () => {
    for (const tok of NASTY) {
      const body = renderEnvironmentD(tok, TOKEN_ENV);
      const assignment = body.split('\n').find((l) => l.startsWith(`${TOKEN_ENV}=`)) as string;
      const d = decodeEnvironmentD(assignment);
      assert.equal(d.value, tok);
      assert.equal(d.expanded, false);
    }
  });

  it('the shell snippet never contains the token and survives hostile install paths', () => {
    const snippet = renderShellSnippet("/tmp/it's a \"path\" with $dollars/token", TOKEN_ENV);
    assert.ok(!snippet.includes(SECRET));
    assert.match(snippet, /cat '\/tmp\/it'\\''s a "path" with \$dollars\/token'/);
  });

  it('reads back every nasty token and replaces a previous token on re-run', () => {
    for (const tok of NASTY) {
      const { store } = mk();
      assert.equal(store.persist(tok).ok, true);
      assert.equal(store.read(), tok);
    }
    const { store, home } = mk();
    store.persist(SECRET);
    store.persist('second-token-value');
    assert.equal(readFileSync(join(home, 'state', 'token'), 'utf8'), 'second-token-value');
    assert.ok(!readFileSync(join(home, '.config', 'environment.d', '60-lens-studio-kiro.conf'), 'utf8').includes(SECRET));
  });

  it('rejects an invalid token before writing anything', () => {
    const { home, store } = mk();
    assert.throws(() => store.persist('has space'), TokenError);
    assert.equal(existsSync(join(home, 'state', 'token')), false);
  });

  it('reports failure without leaking the token when environment.d cannot be created, and keeps the file fallback', () => {
    const { home, store } = mk();
    writeFileSync(join(home, '.config'), 'a file where the directory should be');
    const r = store.persist(SECRET);
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes(SECRET));
    assert.match(r.note ?? '', /token file|stored in/);
    assert.equal(readFileSync(join(home, 'state', 'token'), 'utf8'), SECRET);
  });

  it('reports failure when the environment.d directory is read-only', { skip: !posix || process.getuid?.() === 0 ? 'needs a non-root POSIX user' : false }, () => {
    const { home, store } = mk();
    const dir = join(home, '.config', 'environment.d');
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o500);
    try {
      const r = store.persist(SECRET);
      assert.equal(r.ok, false);
      assert.ok(!JSON.stringify(r).includes(SECRET));
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  it('removes only recorded, unchanged files', () => {
    const { home, store } = mk();
    store.persist(SECRET);
    const envd = join(home, '.config', 'environment.d', '60-lens-studio-kiro.conf');
    writeFileSync(envd, readFileSync(envd, 'utf8') + 'EXTRA=user-added\n');
    const r = store.remove();
    assert.ok(r.removed.some((p) => p.endsWith('token')));
    assert.ok(r.kept.some((p) => p.includes('60-lens-studio-kiro.conf') && p.includes('changed since setup')));
    assert.equal(existsSync(envd), true);
    assert.equal(existsSync(join(home, 'state', 'token')), false);
    assert.equal(existsSync(credentialsRecordPath({ LENS_STUDIO_KIRO_HOME: join(home, 'state') })), false);
  });

  it('does not delete a token file it did not record', () => {
    const { home, store } = mk();
    mkdirSync(join(home, 'state'), { recursive: true });
    writeFileSync(join(home, 'state', 'token'), 'user-made-this-file');
    const r = store.remove();
    assert.equal(r.removed.length, 0);
    assert.equal(readFileSync(join(home, 'state', 'token'), 'utf8'), 'user-made-this-file');
  });
});

/** Copy of the environment with a directory prepended to PATH, using the platform's own casing of the key (Path on Windows). */
function withPathPrefix(dir: string): NodeJS.ProcessEnv {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  return { ...process.env, [key]: `${dir}${delimiter}${process.env[key] ?? ''}` };
}

describe('Linux/macOS shell snippet (real sh)', () => {
  const sh = process.platform === 'win32' ? 'C:\\Program Files\\Git\\usr\\bin\\sh.exe' : 'sh';
  const available = process.platform !== 'win32' || existsSync(sh);

  it('loads every nasty token exactly, with no expansion or command execution', { skip: available ? false : 'sh is not available' }, () => {
    for (const platform of ['linux', 'darwin'] as const) {
      for (const tok of NASTY) {
        const home = t();
        const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state') };
        const store = createTokenStore({ platform, runner: () => ok, env, home });
        store.persist(tok);
        const snippet = join(home, 'state', 'token.env');
        const marker = join(home, 'pwned');
        const r = spawnSync(sh, ['-c', `. "$1"; printf %s "$${TOKEN_ENV}"`, 'sh', snippet], { encoding: 'utf8', env: withPathPrefix(dirname(sh)) });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, tok, `${platform}: ${JSON.stringify(tok)} stderr=${r.stderr} error=${r.error?.message ?? ''}`);
        assert.equal(existsSync(marker), false);
      }
    }
  });
});

describe('macOS token storage (mocked launchctl)', () => {
  const mk = () => {
    const home = t();
    const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state') };
    const calls: string[][] = [];
    let launchd: string | undefined;
    const runner: Runner = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd !== 'launchctl') return ok;
      if (args[0] === 'setenv') {
        launchd = args[2];
        return ok;
      }
      if (args[0] === 'getenv') return { code: 0, stdout: launchd ? `${launchd}\n` : '\n', stderr: '' };
      if (args[0] === 'unsetenv') {
        launchd = undefined;
        return ok;
      }
      return { code: 1, stdout: '', stderr: 'unknown' };
    };
    return { home, env, calls, runner, launchd: () => launchd, store: createTokenStore({ platform: 'darwin', runner, env, home }) };
  };

  it('by default stores only the 0600 file and snippet, and never runs launchctl', () => {
    const m = mk();
    const r = m.store.persist(SECRET);
    assert.equal(r.ok, true);
    assert.equal(m.calls.filter((c) => c[0] === 'launchctl').length, 0);
    assert.equal(readFileSync(join(m.home, 'state', 'token'), 'utf8'), SECRET);
    if (process.platform !== 'win32') assert.equal(statSync(join(m.home, 'state', 'token')).mode & 0o777, 0o600);
    assert.match(r.note ?? '', /--launchd/);
    assert.match(r.note ?? '', /reboot/);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('with launchd builds exactly `launchctl setenv NAME token`, verifies with getenv, and documents the exposure', () => {
    const m = mk();
    const r = m.store.persist(SECRET, { launchd: true });
    assert.deepEqual(m.calls[0], ['launchctl', 'setenv', TOKEN_ENV, SECRET]);
    assert.deepEqual(m.calls[1], ['launchctl', 'getenv', TOKEN_ENV]);
    assert.equal(r.ok, true);
    assert.match(r.note ?? '', /forgets it on reboot/);
    assert.match(LAUNCHD_EXPOSURE, /process list/);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('keeps the file fallback and says so when launchctl fails, without leaking the token', () => {
    const home = t();
    const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state') };
    const store = createTokenStore({ platform: 'darwin', runner: (cmd) => (cmd === 'launchctl' ? { code: 1, stdout: '', stderr: `bad ${SECRET}` } : ok), env, home });
    const r = store.persist(SECRET, { launchd: true });
    assert.ok(!JSON.stringify(r).includes(SECRET));
    assert.match(r.note ?? '', /did not take effect/);
    assert.equal(readFileSync(join(home, 'state', 'token'), 'utf8'), SECRET);
  });

  it('removes the launchd value only when it still matches what was recorded', () => {
    const m = mk();
    m.store.persist(SECRET, { launchd: true });
    const r = m.store.remove();
    assert.ok(r.removed.some((x) => x.includes('launchd')));
    assert.equal(m.launchd(), undefined);

    const m2 = mk();
    m2.store.persist(SECRET, { launchd: true });
    m2.runner('launchctl', ['setenv', TOKEN_ENV, 'changed-by-user']);
    const r2 = m2.store.remove();
    assert.ok(r2.kept.some((x) => x.includes('changed since setup')));
    assert.equal(m2.launchd(), 'changed-by-user');
  });

  it('never needs the real token to be tested', () => {
    assert.notEqual(SECRET, process.env[TOKEN_ENV]);
  });
});

describe('macOS token storage (real launchctl)', { skip: process.platform === 'darwin' && process.env['LSK_REAL_PLATFORM_TESTS'] === '1' ? false : 'runs on macOS CI only (LSK_REAL_PLATFORM_TESTS=1)' }, () => {
  it('sets, reads and unsets a throwaway variable', () => {
    const name = `LSK_TEST_TOKEN_${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const home = t();
    const store = createTokenStore({ platform: 'darwin', runner: run, env: { LENS_STUDIO_KIRO_HOME: join(home, 'state') }, home, varName: name });
    try {
      const r = store.persist("dummy-token-'\"$`\\", { launchd: true });
      assert.equal(r.ok, true);
      assert.match(r.note ?? '', /launchd/);
      assert.equal(store.read(), "dummy-token-'\"$`\\");
      assert.ok(store.remove().removed.some((x) => x.includes('launchd')));
      assert.equal(run('launchctl', ['getenv', name]).stdout.trim(), '');
    } finally {
      run('launchctl', ['unsetenv', name]);
    }
  });
});

