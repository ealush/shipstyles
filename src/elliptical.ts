import { DistributiveKind, distributiveExpansion } from './shorthands.js';
import { camelCaseToDash } from './utils/stringManipulators.js';

export function expandRadius(
  property: string,
  value: string,
): [string, string][] | undefined {
  if (camelCaseToDash(property) !== 'border-radius') return undefined;
  if (String(value).indexOf('/') < 0) return undefined;
  return expandShorthand(property, value);
}

type PreparedShorthand = {
  kind: DistributiveKind;
  longhands: string[];
  tokens: string[];
  slash: boolean;
  important: boolean;
  text: string;
};

function expandShorthand(
  property: string,
  value: string,
): Array<[string, string]> | undefined {
  const prepared = prepareShorthand(property, value);
  if (!prepared) {
    return undefined;
  }
  return expandPrepared(prepared);
}

function prepareShorthand(
  property: string,
  value: string,
): PreparedShorthand | undefined {
  const expansion = distributiveExpansion(camelCaseToDash(property));
  if (!expansion) {
    return undefined;
  }
  return expandTokens(expansion, String(value));
}

function expandTokens(
  expansion: { kind: DistributiveKind; longhands: string[] },
  value: string,
): PreparedShorthand | undefined {
  const { text, important } = splitImportant(value);
  const { tokens, slash } = tokenizeValue(text);
  // Any top-level token that is itself a bare var()/env()/attr() call
  // makes the value opaque: it can resolve to any number of tokens, so
  // expanding could turn a valid shorthand into invalid longhands.
  if (tokens.length === 0 || tokens.some(isOpaqueValue)) {
    return undefined;
  }
  return {
    kind: expansion.kind,
    longhands: expansion.longhands,
    tokens,
    slash,
    important,
    text,
  };
}

function expandPrepared(
  prepared: PreparedShorthand,
): Array<[string, string]> | undefined {
  const { kind, slash, tokens } = prepared;
  if (kind === 'corners' && slash) {
    return expandElliptical(prepared);
  }
  if (tokens.length === 1) {
    return expandSingle(prepared);
  }
  return expandPositional(prepared);
}

// Box shorthands set only the four physical sides, so expansion targets
// those even for single tokens: emitting logical longhands alongside
// would let a surviving logical override a physical cx() winner
// independently of source order. Pairs and corners have no logicals.
function expansionTargets(prepared: PreparedShorthand): string[] {
  return prepared.kind === 'box'
    ? prepared.longhands.slice(0, 4)
    : prepared.longhands;
}

function expandSingle(
  prepared: PreparedShorthand,
): Array<[string, string]> | undefined {
  const { tokens, important } = prepared;
  const only = tokens[0];
  if (!only) {
    return undefined;
  }
  return expansionTargets(prepared).map<[string, string]>((longhand) => [
    longhand,
    withImportant(only, important),
  ]);
}

// Positional assignment per CSS: 2 values split top/bottom vs sides,
// 3 values add an explicit bottom, 4 values go top/right/bottom/left,
// and pairs (gap, overflow) split first/second.
const quadSides: Record<number, number[]> = {
  1: [0, 0, 0, 0],
  2: [0, 1, 0, 1],
  3: [0, 1, 2, 1],
  4: [0, 1, 2, 3],
};

const pairSides: Record<number, number[]> = {
  2: [0, 1],
};

function expandPositional(
  prepared: PreparedShorthand,
): Array<[string, string]> | undefined {
  const { kind, tokens, slash, important } = prepared;
  if (slash) {
    return undefined;
  }
  const sides =
    kind === 'pair' ? pairSides[tokens.length] : quadSides[tokens.length];
  if (!sides) {
    return undefined;
  }
  return assignPositional(expansionTargets(prepared), sides, tokens, important);
}

// Elliptical radii (`10px/20px`, `1px 2px/3px`): the slash form is
// shorthand-only, so each corner is translated to its space-separated
// per-corner form (`10px 20px`). Both halves repeat positionally per the
// 1-4 value rule; anything else stays atomic.
function expandElliptical(
  prepared: PreparedShorthand,
): Array<[string, string]> | undefined {
  const halves = splitElliptical(prepared.text);
  if (!halves) {
    return undefined;
  }
  const horizontal = quadAssign(tokenizeValue(halves.horizontal).tokens);
  const vertical = quadAssign(tokenizeValue(halves.vertical).tokens);
  if (!horizontal || !vertical) {
    return undefined;
  }
  return assignCorners(prepared, horizontal, vertical);
}

function splitElliptical(
  text: string,
): { horizontal: string; vertical: string } | undefined {
  const slashAt = topLevelSlash(text);
  if (slashAt < 0) {
    return undefined;
  }
  const horizontal = text.slice(0, slashAt).trim();
  const vertical = text.slice(slashAt + 1).trim();
  if (!horizontal || !vertical || topLevelSlash(vertical) >= 0) {
    return undefined;
  }
  return { horizontal, vertical };
}

function topLevelSlash(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    depth = Math.max(0, depth + parenDelta(char));
    if (depth === 0 && char === '/') {
      return index;
    }
  }
  return -1;
}

function quadAssign(tokens: string[]): string[] | undefined {
  const sides = quadSides[tokens.length];
  if (!sides) {
    return undefined;
  }
  return assignTokens(tokens, sides);
}

function assignTokens(tokens: string[], sides: number[]): string[] | undefined {
  const output: string[] = [];
  for (const side of sides) {
    const token = tokens[side];
    if (token === undefined) {
      return undefined;
    }
    output.push(token);
  }
  return output;
}

function assignCorners(
  prepared: PreparedShorthand,
  horizontal: string[],
  vertical: string[],
): Array<[string, string]> {
  const output: Array<[string, string]> = [];
  prepared.longhands.forEach((longhand, index) => {
    const across = horizontal[index];
    const down = vertical[index];
    if (across === undefined || down === undefined) {
      return;
    }
    output.push([
      longhand,
      withImportant(`${across} ${down}`, prepared.important),
    ]);
  });
  return output;
}

function assignPositional(
  positional: string[],
  sides: number[],
  tokens: string[],
  important: boolean,
): Array<[string, string]> {
  const output: Array<[string, string]> = [];
  sides.forEach((tokenIndex, index) => {
    const longhand = positional[index];
    const token = tokens[tokenIndex];
    if (longhand !== undefined && token !== undefined) {
      output.push([longhand, withImportant(token, important)]);
    }
  });
  return output;
}

function withImportant(token: string, important: boolean): string {
  return important ? `${token} !important` : token;
}

function splitImportant(text: string): { text: string; important: boolean } {
  const match = /^(.*?)\s*!important\s*$/i.exec(text);
  if (!match) {
    return { text, important: false };
  }
  return { text: (match[1] ?? '').trim(), important: true };
}

// A bare var()/env()/attr() reference can resolve to any number of
// tokens, so expanding it could turn a valid shorthand into invalid
// longhands. Nested references (e.g. inside calc()) still resolve to a
// single value and remain expandable.
function isOpaqueValue(text: string): boolean {
  const trimmed = text.trim();
  const open = /^(var|env|attr)\(/i.exec(trimmed);
  if (!open) {
    return false;
  }
  return closesAtEnd(trimmed, open[0].length - 1);
}

function closesAtEnd(trimmed: string, start: number): boolean {
  let depth = 0;
  for (let index = start; index < trimmed.length; index++) {
    depth = Math.max(0, depth + parenDelta(trimmed[index]));
    if (depth === 0) {
      return index === trimmed.length - 1;
    }
  }
  return true;
}

function parenDelta(char: string | undefined): number {
  if (char === '(') {
    return 1;
  }
  if (char === ')') {
    return -1;
  }
  return 0;
}

// Splits on top-level whitespace only: spaces inside functional notation
// (`calc(1px + 2px)`) stay glued to their token. Also reports a top-level
// `/`, which marks elliptical/complex values. Quotes need no tracking:
// they cannot appear in a valid value for these properties, and for
// invalid values both paths degrade to rules the browser drops.
type TokenScan = {
  current: string;
  depth: number;
  slash: boolean;
};

function tokenizeValue(text: string): { tokens: string[]; slash: boolean } {
  const tokens: string[] = [];
  const state: TokenScan = { current: '', depth: 0, slash: false };
  for (const char of text) {
    stepTokenChar(state, char, tokens);
  }
  pushToken(tokens, state);
  return { tokens, slash: state.slash };
}

function stepTokenChar(state: TokenScan, char: string, tokens: string[]): void {
  state.depth = Math.max(0, state.depth + parenDelta(char));
  if (state.depth === 0 && isWhitespace(char)) {
    pushToken(tokens, state);
    return;
  }
  if (state.depth === 0 && char === '/') {
    state.slash = true;
  }
  state.current += char;
}

function pushToken(tokens: string[], state: TokenScan): void {
  if (state.current) {
    tokens.push(state.current);
    state.current = '';
  }
}

function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

