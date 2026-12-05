export interface KaTeXInstance {
    renderToString(expression: string, options?: {
        displayMode?: boolean;
        throwOnError?: boolean;
        trust?: boolean;
        output?: 'html' | 'mathml' | 'htmlAndMathml';
    }): string;
}
export declare function getKaTeXSync(): KaTeXInstance | null;
/** Returns the installed KaTeX instance. */
export declare function loadKaTeX(): Promise<KaTeXInstance | null>;
//# sourceMappingURL=katex.d.ts.map