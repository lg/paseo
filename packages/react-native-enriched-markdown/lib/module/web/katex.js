"use strict";

import katex from 'katex';

const katexInstance = typeof katex?.renderToString === 'function' ? katex : null;

export function getKaTeXSync() {
  return katexInstance;
}

/** Returns the installed KaTeX instance. */
export function loadKaTeX() {
  return Promise.resolve(katexInstance);
}
//# sourceMappingURL=katex.js.map