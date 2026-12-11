// eslint-scope 8.x ships no type declarations. This covers only what the interactive
// script validator reads from the scope analysis.
declare module 'eslint-scope' {
  interface Identifier {
    readonly name: string;
    readonly loc?: { readonly start: { readonly line: number } } | null;
  }

  interface Definition {
    readonly type: string;
    readonly parent?: { readonly kind?: string } | null;
  }

  interface Reference {
    readonly identifier: Identifier;
    readonly init?: boolean;
    isWrite(): boolean;
  }

  interface Variable {
    readonly name: string;
    readonly defs: readonly Definition[];
    readonly references: readonly Reference[];
  }

  interface Scope {
    readonly variables: readonly Variable[];
  }

  interface ScopeManager {
    readonly scopes: readonly Scope[];
  }

  export function analyze(
    ast: unknown,
    options?: { ecmaVersion?: number; sourceType?: 'script' | 'module'; ignoreEval?: boolean },
  ): ScopeManager;
}
