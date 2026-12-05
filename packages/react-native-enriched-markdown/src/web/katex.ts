import katex from 'katex';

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

export function getKaTeXSync(): KaTeXInstance | null {
  return katexInstance;
}

/** Returns the installed KaTeX instance. */
export function loadKaTeX(): Promise<KaTeXInstance | null> {
  return Promise.resolve(katexInstance);
}
