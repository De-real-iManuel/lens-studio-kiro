import { createInterface } from 'node:readline/promises';

export interface Io {
  out(line: string): void;
  err(line: string): void;
  /** Ask a yes/no question. Must resolve false when no answer can be collected. */
  confirm(question: string): Promise<boolean>;
  interactive: boolean;
  readStdin(): Promise<string>;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

const useColor = (env: NodeJS.ProcessEnv) => !env['NO_COLOR'] && process.stdout.isTTY === true;

export function paint(env: NodeJS.ProcessEnv, code: number, text: string): string {
  return useColor(env) ? `\u001b[${code}m${text}\u001b[0m` : text;
}

const unicodeOk = (env: NodeJS.ProcessEnv) => process.platform !== 'win32' || !!env['WT_SESSION'] || !!env['TERM_PROGRAM'] || !!env['LSK_UNICODE'];

export const mark = {
  pass: (env: NodeJS.ProcessEnv) => paint(env, 32, unicodeOk(env) ? '[\u2713]' : '[ok]'),
  fail: (env: NodeJS.ProcessEnv) => paint(env, 31, unicodeOk(env) ? '[\u2717]' : '[x]'),
  warn: (env: NodeJS.ProcessEnv) => paint(env, 33, '[!]'),
  skip: (env: NodeJS.ProcessEnv) => paint(env, 90, '[-]'),
};

export function processIo(): Io {
  return {
    out: (l) => process.stdout.write(l + '\n'),
    err: (l) => process.stderr.write(l + '\n'),
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    cwd: process.cwd(),
    env: process.env,
    async confirm(question) {
      if (!(process.stdin.isTTY === true && process.stdout.isTTY === true)) return false;
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const a = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
        return a === 'y' || a === 'yes';
      } finally {
        rl.close();
      }
    },
    async readStdin() {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}
