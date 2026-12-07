import katex from 'katex';
import { ensureKaTeXStyles } from './katexStyles';

export interface KaTeXInstance {
  renderToString(
    expression: string,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      trust?: boolean;
      output?: 'html' | 'mathml' | 'htmlAndMathml';
    }
  ): string;
}

const katexInstance: KaTeXInstance | null =
  typeof katex?.renderToString === 'function' ? katex : null;

if (katexInstance) {
  ensureKaTeXStyles();
}

export function getKaTeXSync(): KaTeXInstance | null {
  return katexInstance;
}

/** Returns the installed KaTeX instance. */
export function loadKaTeX(): Promise<KaTeXInstance | null> {
  return Promise.resolve(katexInstance);
}
