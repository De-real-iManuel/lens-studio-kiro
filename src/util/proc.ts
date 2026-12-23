import { spawnSync } from 'node:child_process';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export type Runner = (cmd: string, args: string[], opts?: { cwd?: string; input?: string; timeoutMs?: number }) => RunResult;

/** Run a program without a shell. Arguments are never interpolated into a command line. */
export const run: Runner = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    input: opts.input,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
    windowsHide: true,
    shell: false,
  });
  const result: RunResult = { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  if (r.error) result.error = r.error.message;
  return result;
};

export function commandExists(cmd: string, runner: Runner = run): boolean {
  const probe = process.platform === 'win32' ? runner('where', [cmd]) : runner('which', [cmd]);
  return probe.code === 0;
}
