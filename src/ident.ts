export function toCssIdent(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (/^[0-9]/.test(cleaned) || /^-[0-9]/.test(cleaned)) {
    return `_${cleaned}`;
  }
  return cleaned;
}

// Identity prefix for everything a sheet generates (rule hashes, scope
// classes, keyframes names, hydration matching). This must be injective
// in the original sheet name: sanitizing is lossy (`accept/a` and
// `accept?a` both become `accept_a`), and even a digest of the original
// can collide, aliasing two sheets to identical classes for different
// declarations. Every code unit outside [A-Za-z0-9-] is therefore escaped
// as _<hex>_, with _ itself escaped, so distinct names always produce
// distinct prefixes. Ordinary names pass through untouched so their
// generated classes stay byte-stable.
export function sheetIdent(name: string): string {
  const encoded = name.replace(
    /[^A-Za-z0-9-]/g,
    (char) => `_${char.charCodeAt(0).toString(16)}_`,
  );
  if (/^[0-9]/.test(encoded) || /^-[0-9]/.test(encoded)) {
    return `_${encoded}`;
  }
  return encoded;
}

