import { sha256 } from '../util/fs.js';

export const MAX_TOKEN_LENGTH = 4096;

export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

/**
 * Trim surrounding whitespace (for example the newline from standard input) and validate the token.
 * Error messages describe the problem and its position but never contain the token or any of its characters.
 *
 * Accepted: printable ASCII (0x21 to 0x7e). That includes quotes, dollar signs, backticks, backslashes and other
 * shell metacharacters. Every storage backend encodes them for its own syntax, so none of them is interpolated
 * into shell, PowerShell or systemd source unescaped.
 * Rejected: empty values, whitespace inside the token, control characters, non-ASCII characters and overlong values.
 */
export function normalizeToken(raw: string): string {
  const token = raw.replace(/^\s+|\s+$/g, '');
  if (token.length === 0) throw new TokenError('The bearer token is empty.');
  if (token.length > MAX_TOKEN_LENGTH) throw new TokenError(`The bearer token is longer than ${MAX_TOKEN_LENGTH} characters.`);
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) {
      throw new TokenError(`The bearer token contains whitespace at position ${i + 1}. Tokens must be a single unbroken string.`);
    }
    if (c < 0x21 || c > 0x7e) {
      throw new TokenError(`The bearer token contains a control or non-ASCII character at position ${i + 1}.`);
    }
  }
  return token;
}

export function validateToken(token: string): string {
  if (token !== token.trim()) throw new TokenError('The bearer token has leading or trailing whitespace.');
  return normalizeToken(token);
}

export function tokenFingerprint(token: string): string {
  return sha256(token);
}

export const REDACTED = '[REDACTED]';

/**
 * Remove known secrets and anything that looks like a bearer credential from text before it is shown or logged.
 * Longer secrets are replaced first so a secret that contains another secret is fully removed.
 */
export function redactSecrets(text: string, secrets: ReadonlyArray<string | undefined> = []): string {
  let out = text;
  const list = secrets.filter((s): s is string => typeof s === 'string' && s.length >= 4).sort((a, b) => b.length - a.length);
  for (const s of list) out = out.split(s).join(REDACTED);
  // Shape-based fallback for credentials we were not told about: "Bearer " followed by 8 or more characters that include a digit or symbol.
  // Plain words such as "bearer token" in our own messages are left alone.
  return out.replace(/(Bearer\s+)(?=[^\s"',;]*[\d._~+\/=-])[^\s"',;]{8,}/gi, `$1${REDACTED}`);
}

/** Quote a string for POSIX sh. The result is always safe to place on a command line or in a sourced file. */
export function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Encode a value for the right-hand side of a KEY=VALUE line in environment.d(5).
 * That format is not shell. Per the man page: `$` always starts an expansion (even inside quotes, and a backslash
 * does not prevent it), so a literal dollar is written `$$`. Outside quotes a backslash is consumed and the next
 * character is kept literally. So every character that is not plainly safe gets a backslash, and `$` is doubled.
 * Newlines cannot occur because tokens are validated.
 */
export function encodeEnvironmentD(value: string): string {
  let out = '';
  for (const ch of value) {
    if (ch === '$') out += '$$';
    else if (/[A-Za-z0-9._~+\/=:@%^-]/.test(ch)) out += ch;
    else out += `\\${ch}`;
  }
  return out;
}
