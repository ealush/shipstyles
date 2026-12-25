// The one implementation of style objects to CSS text and class names, and
// of `cx`. It never touches the DOM. The full package (ES5) layers mounting,
// adoption and keyframes on `createCore`; `shipstyles/core` (ES2020) is it.
import { getClassConflicts, registerClassConflict } from './classRegistry.js';
import type { createSheetReturn, Styles } from './types.js';

export type { Styles };

type ClassSet = Set<string>;

type Create = createSheetReturn['create'];

/** What the full package plugs in; `shipstyles/core` uses none of it. */
export type CoreHooks = {
  /** True when a rule line is already in adopted CSS. */
  skip?: (line: string) => boolean;
  /** Splits a shorthand value the core keeps whole. */
  expand?: (property: string, value: string) => [string, string][] | undefined;
};

// What the walker sees in a style object: declarations, plus nested
// selectors, at-rules, '.' (direct class names) and '--' (variables).
type StyleNode = Record<string, unknown>;

type Selector = {
  pre: string[];
  post: string[];
  at: string[];
  scope: string | null;
};

const LINE = ['width', 'style', 'color'];
const join = (prefix: string, names: string[]) =>
  names.map((name) => `${prefix}-${name}`);

// What else each shorthand overrides when `cx` resolves conflicts.
function shorthands(corners: string[]): Record<string, string[]> {
  return {
    'border-radius': corners,
    outline: join('outline', LINE),
    background: join('background', [
      'color',
      'image',
      'position',
      'size',
      'repeat',
      'attachment',
      'origin',
      'clip',
    ]),
    font: join('font', ['style', 'variant', 'weight', 'size', 'family']).concat(
      'line-height',
    ),
    flex: join('flex', ['grow', 'shrink', 'basis']),
    'text-decoration': join('text-decoration', [
      'line',
      'style',
      'color',
      'thickness',
    ]),
    border: join('border', LINE),
  };
}

function coveredBy(
  sides: string[],
  corners: string[],
  splits: Record<string, string[]>[],
): Record<string, string[]> {
  const covered = shorthands(corners);
  splits.forEach((from) =>
    Object.keys(from).forEach((key) => (covered[key] = from[key]!)),
  );
  sides.forEach((side) => {
    covered[`border-${side}`] = join(`border-${side}`, LINE);
    covered['border'] = covered['border']!.concat(covered[`border-${side}`]!);
  });
  covered['margin'] = covered['margin']!.concat(logical('margin'));
  covered['padding'] = covered['padding']!.concat(logical('padding'));
  covered['border'] = covered['border']!.concat(
    join('border-image', ['source', 'slice', 'width', 'outset', 'repeat']),
    'border-image',
  );
  return covered;
}

// One annotated factory, bound without destructuring (bundlers keep a
// destructured pure call): they drop all of it when nothing creates a
// sheet, as for `import { EmojiStyle } from '…/primitives'`.
const TABLES = /* @__PURE__ */ (() => {
  const SIDES = ['top', 'right', 'bottom', 'left'];
  // `margin: a b` becomes one class per longhand, so that a later class can
  // override a single side.
  const BOX: Record<string, string[]> = {
    margin: join('margin', SIDES),
    padding: join('padding', SIDES),
    inset: SIDES,
    'border-width': SIDES.map((side) => `border-${side}-width`),
    'border-style': SIDES.map((side) => `border-${side}-style`),
    'border-color': SIDES.map((side) => `border-${side}-color`),
  };
  const PAIR: Record<string, string[]> = {
    gap: ['row-gap', 'column-gap'],
    overflow: ['overflow-x', 'overflow-y'],
  };
  const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
    (corner) => `border-${corner}-radius`,
  );

  return {
    BOX,
    PAIR,
    CORNERS,
    COVERED: coveredBy(SIDES, CORNERS, [BOX, PAIR]),
  };
})();

function logical(property: string): string[] {
  return join(property, [
    'inline-start',
    'inline-end',
    'block-start',
    'block-end',
  ]);
}

function hashOf(prefix: string, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash = hash & hash;
  }
  return `${prefix}_${hash.toString(36)}`;
}

const dash = (property: string) =>
  property.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();

const declaration = (property: string, value: unknown) =>
  `${dash(property)}:${property === 'content' ? `"${value}"` : value};`;

// '&' and ':' also count alone; '.' alone means direct class names.
const isCondition = (key: string) =>
  /^[*&:]/.test(key) || (key.length > 1 && '>~.+'.indexOf(key[0]!) > -1);

const isDeclaration = (property: string, value: unknown) =>
  (typeof value === 'string' || typeof value === 'number') &&
  property !== '--' &&
  property[0] !== ':' &&
  property.indexOf('@media') !== 0;

function selectorText(selector: Selector, className: string): string {
  const append = (base: string, part: string) =>
    part[0] === ':'
      ? base + part
      : part[0] === '&'
        ? base + part.slice(1)
        : base
          ? `${base} ${part}`
          : part;
  const before = selector.pre.reduce(append, '');
  return selector.post.reduce(
    append,
    before ? `${before} .${className}` : `.${className}`,
  );
}

const nesting = (char: string) => (char === '(' ? 1 : char === ')' ? -1 : 0);

// Splits on top-level whitespace; `calc(1px + 2px)` stays one token.
function tokenize(text: string): string[] {
  const tokens = [''];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    depth = Math.max(0, depth + nesting(char));
    if (!depth && /[ \t\n\r]/.test(char)) tokens.push('');
    else tokens[tokens.length - 1] += char;
  }
  return tokens.filter(Boolean);
}

// A lone var()/env()/attr() may hold several values: keep the shorthand.
function isOpaque(token: string): boolean {
  if (!/^(var|env|attr)\(/i.test(token)) return false;
  let depth = 0;
  for (let i = token.indexOf('('); i < token.length; i++) {
    depth += token[i] === '(' ? 1 : token[i] === ')' ? -1 : 0;
    if (depth <= 0) return i === token.length - 1;
  }
  return true;
}

// The longhands a shorthand value splits into, when its tokens allow.
function targetsOf(name: string, value: string): [string[], string[]] | null {
  const box = TABLES.BOX[name];
  const pair = TABLES.PAIR[name];
  const corners =
    name === 'border-radius' && !/\//.test(value) && TABLES.CORNERS;
  const targets = box || pair || corners;
  if (!targets) return null;
  const tokens = tokenize(value.replace(/\s*!important\s*$/i, '').trim());
  const max = pair ? 2 : 4;
  const fits = tokens.length > 0 && tokens.length <= max;
  // `margin: a / b` is not valid CSS: leave it whole, as written.
  return fits && tokens.indexOf('/') < 0 && !tokens.some(isOpaque)
    ? [targets, tokens]
    : null;
}

function expand(property: string, value: unknown): [string, unknown][] {
  const text = String(value);
  const split = targetsOf(dash(property), text);
  if (!split) return [[property, value]];
  const [targets, tokens] = split;
  const suffix = /!important\s*$/i.test(text) ? ' !important' : '';
  const count = tokens.length;
  // CSS side order: a missing value mirrors the opposite side.
  return targets.map((target, i) => [
    target,
    tokens[i < count ? i : i === 3 && count > 1 ? 1 : 0] + suffix,
  ]);
}

// Records what `className` overrides, for `cx`.
function register(className: string, property: string, context: string[]) {
  registerClassConflict(
    className,
    [property]
      .concat(TABLES.COVERED[property] || [])
      .map((covered) => [covered].concat(context).join('\0')),
  );
}

type State = {
  name: string;
  hooks: CoreHooks;
  css: string;
  /** Counts `create` calls; part of scope class hashes. */
  count: number;
  classByKey: Record<string, string>;
  declarationByClass: Record<string, [string, unknown]>;
};

function append(state: State, line: string): void {
  state.css = state.css ? `${state.css}\n${line}` : line;
}

const select = (
  state: State,
  from: Pick<Selector, 'pre' | 'post'>,
  scope: string | null,
): Selector => ({
  pre: from.pre,
  post: from.post,
  at: [],
  scope: scope ? hashOf(state.name, `${scope}\0${state.count}`) : null,
});

// A hash already used for another declaration gets a numbered suffix.
function freeClass(
  state: State,
  base: string,
  property: string,
  value: unknown,
): string {
  let className = base;
  for (let i = 1; ; i++) {
    const taken = state.declarationByClass[className];
    if (!taken || (taken[0] === property && taken[1] === value)) {
      return className;
    }
    className = `${base}_${i}`;
  }
}

// What makes two rules the same rule, and the hash that names it.
function identify(
  state: State,
  selector: Selector,
  joined: string,
): [key: string, hash: string] {
  const conditional = selector.pre.length || selector.post.length;
  const at = selector.at.join('|');
  const key = [
    joined,
    selector.pre.join('\0'),
    selector.post.join('\0'),
    at,
    conditional ? selector.scope : '',
  ].join('\0');
  return [key, hashOf(state.name, conditional || at ? key : joined)];
}

function emit(
  state: State,
  selector: Selector,
  className: string,
  body: string,
): void {
  const line = `${selectorText(selector, className)} {${body}}`;
  if (!state.hooks.skip?.(line)) append(state, line);
}

function addRule(
  state: State,
  selector: Selector,
  property: string,
  value: unknown,
): string {
  const [key, hash] = identify(state, selector, `${dash(property)}:${value}`);
  const existing = state.classByKey[key];
  if (existing) return existing;

  const className = freeClass(state, hash, property, value);
  state.classByKey[key] = className;
  state.declarationByClass[className] = [property, value];
  register(className, dash(property), [
    selector.pre.join(),
    selector.post.join(),
    selector.at.join('|'),
  ]);
  emit(state, selector, className, declaration(property, value));
  return className;
}

type Classes = { forEach: (each: (className: string) => void) => void };

function walkMedia(
  state: State,
  styles: StyleNode,
  selector: Selector,
  query: string,
): Classes {
  const before = state.css;
  append(state, `${query} {`);
  const opened = state.css;
  const at = selector.at.concat(query);
  const classes = walk(state, styles, Object.assign({}, selector, { at }));
  // An empty block is dropped.
  if (state.css === opened) state.css = before;
  else append(state, '}');
  return classes;
}

function walkVariables(
  state: State,
  variables: StyleNode,
  selector: Selector,
): string[] {
  const classes: string[] = [];
  for (const untrimmed in variables) {
    const name = untrimmed.trim();
    const value = variables[untrimmed];
    if (isDeclaration(name, value)) {
      classes.push(addRule(state, selector, name, value));
    } else {
      const nested = walk(state, (value || {}) as StyleNode, selector);
      nested.forEach((c) => classes.push(c));
    }
  }
  return classes;
}

function walkDeclaration(
  state: State,
  selector: Selector,
  property: string,
  value: unknown,
): string[] {
  const split = state.hooks.expand?.(property, value as string);
  return (split || expand(property, value)).map(([longhand, token]) =>
    addRule(state, selector, longhand, token),
  );
}

function walkCondition(
  state: State,
  selector: Selector,
  condition: string,
  node: StyleNode,
): Classes {
  const post = selector.post.concat(condition);
  const inner = select(state, { pre: selector.pre, post }, selector.scope);
  return walk(state, node, Object.assign(inner, { at: selector.at }));
}

// The classes one entry of a style object contributes.
function walkEntry(
  state: State,
  selector: Selector,
  key: string,
  value: unknown,
): Classes {
  const node = value as StyleNode;
  if (isCondition(key)) return walkCondition(state, selector, key, node);
  if (key === '.') return ([] as string[]).concat(value as string | string[]);
  if (key.indexOf('@media') === 0) {
    return walkMedia(state, node, selector, key);
  }
  if (key === '--') return walkVariables(state, node, selector);
  return isDeclaration(key, value)
    ? walkDeclaration(state, selector, key, value)
    : [];
}

function walk(state: State, styles: StyleNode, selector: Selector): ClassSet {
  const classes: ClassSet = new Set();
  for (const untrimmed in styles) {
    const key = untrimmed.trim();
    walkEntry(state, selector, key, styles[untrimmed]).forEach((className) =>
      classes.add(className),
    );
  }
  return classes;
}

type Scope = [name: string, styles: StyleNode, selector: Selector];

// The named scopes of a `create` input, with the preconditions above each.
function gather(
  state: State,
  input: StyleNode,
  selector: Selector,
  scopes: Scope[],
): Scope[] {
  for (const untrimmed in input) {
    const key = untrimmed.trim();
    const value = input[untrimmed] as StyleNode;
    if (isCondition(key)) {
      const pre = selector.pre.concat(key);
      const inner = select(state, { pre, post: selector.post }, selector.scope);
      gather(state, value, inner, scopes);
    } else {
      scopes.push([key, input[key] as StyleNode, select(state, selector, key)]);
    }
  }
  return scopes;
}

function createScopes(state: State, styles: object): Record<string, ClassSet> {
  const scoped: Record<string, ClassSet> = {};
  const root = select(state, { pre: [], post: [] }, null);
  gather(state, styles as StyleNode, root, []).forEach((scope) => {
    const key = scope[0];
    walk(state, scope[1], scope[2]).forEach((className) => {
      (scoped[key] = scoped[key] || new Set()).add(className);
    });
  });
  state.count++;
  return scoped;
}

export type Core = {
  create: Create;
  getStyle: () => string;
  append: (line: string) => void;
  /** Takes over CSS that is already in the document. */
  load: (text: string) => void;
  /** Records a rule found in adopted CSS. */
  seed: (
    className: string,
    property: string,
    value: string,
    at: string,
  ) => void;
  /** Advances the counter that scope class hashes include. */
  bump: () => void;
};

export function createCore(name: string, hooks: CoreHooks = {}): Core {
  const state: State = {
    name,
    hooks,
    css: '',
    count: 0,
    classByKey: {},
    declarationByClass: {},
  };

  return {
    create: ((styles: object) => createScopes(state, styles)) as Create,
    getStyle: () => state.css,
    append: (line) => append(state, line),
    load: (text) => {
      state.css = text;
    },
    seed: (className, property, value, at) => {
      state.declarationByClass[className] = [property, value];
      register(className, property, ['', '', at]);
    },
    bump: () => {
      state.count++;
    },
  };
}

function collect(arg: unknown, tokens: string[]): void {
  if (typeof arg === 'string') {
    arg.split(/\s+/).forEach((part) => part && tokens.push(part));
  } else if (arg instanceof Set || Array.isArray(arg)) {
    arg.forEach((item) => collect(item, tokens));
  } else if (arg && typeof arg === 'object') {
    const flags = arg as Record<string, unknown>;
    Object.keys(flags).forEach((key) => flags[key] && collect(key, tokens));
  }
}

// Keeps, from the end, each token whose declarations are still unclaimed.
function resolve(tokens: string[]): string[] {
  const claimed = new Set<string>();
  const kept: string[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i]!;
    const keys = getClassConflicts(token) || [token];
    if (keys.some((key) => claimed.has(key))) continue;
    kept.unshift(token);
    keys.forEach((key) => claimed.add(key));
  }
  return kept;
}

/**
 * Joins class names (strings, arrays, sets, `{name: condition}`). Among
 * library classes that set the same property under the same selector, the
 * last one wins.
 */
export function cx(...args: unknown[]): string {
  const tokens: string[] = [];
  args.forEach((arg) => collect(arg, tokens));
  return resolve(tokens).join(' ');
}
