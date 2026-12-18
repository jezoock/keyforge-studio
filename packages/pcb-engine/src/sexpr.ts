/**
 * Pure TypeScript deterministic UUID generation, S-expression formatting helpers,
 * and a strict balanced-parenthesis S-expression AST parser (100% browser + Node safe).
 */

export type SExprNode = SExprAtom | SExprList;

export interface SExprAtom {
  kind: 'atom';
  value: string;
  quoted: boolean;
  line: number;
  column: number;
}

export interface SExprList {
  kind: 'list';
  items: SExprNode[];
  line: number;
  column: number;
}

export class SExprParseError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(`S-expression parse error at ${line}:${column}: ${message}`);
    this.name = 'SExprParseError';
    this.line = line;
    this.column = column;
  }
}

const FNV_OFFSET_64_A = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const FNV_OFFSET_64_B = 0x84222325cbf29ce4n;
const MASK_64 = 0xffffffffffffffffn;

function fnv1a64(input: string, seed: bigint): bigint {
  let hash = seed;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // Mix UTF-16 code unit bytes cleanly without Node Buffer / TextEncoder overhead.
    hash ^= BigInt(code & 0xff);
    hash = (hash * FNV_PRIME_64) & MASK_64;
    if (code > 0xff) {
      hash ^= BigInt((code >> 8) & 0xff);
      hash = (hash * FNV_PRIME_64) & MASK_64;
    }
  }
  // Final avalanche mix to spread low-entropy sequential seeds (e.g. "SW1", "SW2").
  hash ^= hash >> 30n;
  hash = (hash * 0xbf58476d1ce4e5b9n) & MASK_64;
  hash ^= hash >> 27n;
  hash = (hash * 0x94d049bb133111ebn) & MASK_64;
  hash ^= hash >> 31n;
  return hash & MASK_64;
}

/**
 * Generates a 100% deterministic RFC-4122 UUIDv4-formatted identifier from a seed string.
 */
export function uuidFromSeed(seed: string): string {
  const hi = fnv1a64(`kf:a:${seed}`, FNV_OFFSET_64_A);
  const lo = fnv1a64(`kf:b:${seed}`, FNV_OFFSET_64_B);

  const hexHi = hi.toString(16).padStart(16, '0');
  const hexLo = lo.toString(16).padStart(16, '0');
  const combined = `${hexHi}${hexLo}`;

  const p1 = combined.slice(0, 8);
  const p2 = combined.slice(8, 12);
  const p3 = `4${combined.slice(13, 16)}`;
  const variantNibble = (8 | (Number.parseInt(combined.slice(16, 17), 16) & 0x3)).toString(16);
  const p4 = `${variantNibble}${combined.slice(17, 20)}`;
  const p5 = combined.slice(20, 32);

  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

/**
 * Formats a numeric value cleanly with up to `decimals` places, stripping trailing zeros and `-0`.
 */
export function fmtNum(value: number, decimals = 4): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Cannot format non-finite number in S-expression: ${value}`);
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const normalized = Object.is(rounded, -0) || Math.abs(rounded) === 0 ? 0 : rounded;
  return normalized.toFixed(decimals).replace(/\.?0+$/, '');
}

/**
 * Escapes and wraps a string literal for KiCad S-expression output.
 */
export function quoteStr(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

export function sxList(head: string, parts: readonly string[]): string {
  if (parts.length === 0) {
    return `(${head})`;
  }
  return `(${head} ${parts.join(' ')})`;
}

export function indentLines(lines: readonly string[], levels = 1): string {
  const prefix = '\t'.repeat(levels);
  return lines.map((line) => `${prefix}${line}`).join('\n');
}

/**
 * Parses KiCad-style S-expressions into a structured AST with strict syntax checks.
 */
export function parseSExpr(input: string): SExprNode[] {
  const roots: SExprNode[] = [];
  const stack: SExprList[] = [];

  let i = 0;
  let line = 1;
  let column = 1;
  const len = input.length;

  const advance = (): string => {
    const ch = input[i] ?? '';
    i += 1;
    if (ch === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return ch;
  };

  const pushNode = (node: SExprNode): void => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.items.push(node);
    } else {
      roots.push(node);
    }
  };

  while (i < len) {
    const ch = input[i];
    if (ch === undefined) break;

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Semicolon line comment (allowed in S-expressions).
    if (ch === ';') {
      while (i < len && input[i] !== '\n') {
        advance();
      }
      continue;
    }

    if (ch === '(') {
      const node: SExprList = { kind: 'list', items: [], line, column };
      advance();
      pushNode(node);
      stack.push(node);
      continue;
    }

    if (ch === ')') {
      if (stack.length === 0) {
        throw new SExprParseError('Unexpected closing parenthesis ")"', line, column);
      }
      advance();
      stack.pop();
      continue;
    }

    if (ch === '"') {
      const startLine = line;
      const startCol = column;
      advance(); // consume opening quote
      let value = '';
      let closed = false;
      while (i < len) {
        const cur = advance();
        if (cur === '\\') {
          if (i >= len) {
            throw new SExprParseError('Unterminated escape sequence inside string', line, column);
          }
          const esc = advance();
          switch (esc) {
            case 'n':
              value += '\n';
              break;
            case 'r':
              value += '\r';
              break;
            case 't':
              value += '\t';
              break;
            case '\\':
              value += '\\';
              break;
            case '"':
              value += '"';
              break;
            default:
              value += esc;
              break;
          }
        } else if (cur === '"') {
          closed = true;
          break;
        } else {
          value += cur;
        }
      }
      if (!closed) {
        throw new SExprParseError('Unterminated quoted string literal', startLine, startCol);
      }
      pushNode({ kind: 'atom', value, quoted: true, line: startLine, column: startCol });
      continue;
    }

    const startLine = line;
    const startCol = column;
    let atom = '';
    while (i < len) {
      const cur = input[i];
      if (
        cur === undefined ||
        cur === ' ' ||
        cur === '\t' ||
        cur === '\r' ||
        cur === '\n' ||
        cur === '(' ||
        cur === ')' ||
        cur === '"' ||
        cur === ';'
      ) {
        break;
      }
      atom += advance();
    }
    pushNode({ kind: 'atom', value: atom, quoted: false, line: startLine, column: startCol });
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    throw new SExprParseError(
      'Unclosed opening parenthesis "("',
      unclosed?.line ?? line,
      unclosed?.column ?? column,
    );
  }

  return roots;
}

export function isList(node: SExprNode | undefined): node is SExprList {
  return node !== undefined && node.kind === 'list';
}

export function isAtom(node: SExprNode | undefined): node is SExprAtom {
  return node !== undefined && node.kind === 'atom';
}

export function getListTag(node: SExprNode | undefined): string | undefined {
  if (!isList(node)) return undefined;
  const first = node.items[0];
  return isAtom(first) ? first.value : undefined;
}

export function findChildList(parent: SExprList, tag: string): SExprList | undefined {
  for (let i = 1; i < parent.items.length; i++) {
    const item = parent.items[i];
    if (isList(item) && getListTag(item) === tag) {
      return item;
    }
  }
  return undefined;
}

export function findChildLists(parent: SExprList, tag: string): SExprList[] {
  const matches: SExprList[] = [];
  for (let i = 1; i < parent.items.length; i++) {
    const item = parent.items[i];
    if (isList(item) && getListTag(item) === tag) {
      matches.push(item);
    }
  }
  return matches;
}

export function getChildAtomValue(parent: SExprList, tag: string): string | undefined {
  const child = findChildList(parent, tag);
  const val = child?.items[1];
  return isAtom(val) ? val.value : undefined;
}
