"use strict";

import katex from 'katex';
import { ensureKaTeXStyles } from './katexStyles.js';

const katexInstance = typeof katex?.renderToString === 'function' ? katex : null;
if (katexInstance) {
  ensureKaTeXStyles();
}

export function getKaTeXSync() {
  return katexInstance;
}

/** Returns the installed KaTeX instance. */
export function loadKaTeX() {
  return Promise.resolve(katexInstance);
}
//# sourceMappingURL=katex.js.map