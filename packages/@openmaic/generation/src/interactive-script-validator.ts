import { Script } from 'node:vm';
import { parse as parseAcorn } from 'acorn';
import { analyze } from 'eslint-scope';
import { parse, html as parse5Html, type DefaultTreeAdapterTypes } from 'parse5';

export interface InteractiveScriptSyntaxFailure {
  readonly scriptIndex: number;
  readonly message: string;
}

/**
 * Classic script type essences. Empty means the type attribute was omitted.
 * The rest are the JavaScript MIME type essences browsers still execute,
 * including legacy `x-` and `javascript1.x` names.
 */
const CLASSIC_JAVASCRIPT_TYPES = new Set([
  '',
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

interface ScriptElement {
  readonly attributes: ReadonlyMap<string, string>;
  readonly source: string;
  /** False inside `<template>`: those scripts do not run until cloned. */
  readonly executable: boolean;
}

function isElement(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.Element {
  return node.nodeName[0] !== '#';
}

function isTemplate(
  node: DefaultTreeAdapterTypes.Element,
): node is DefaultTreeAdapterTypes.Template {
  return node.tagName === 'template' && 'content' in node;
}

function isTextNode(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === '#text';
}

function scriptSource(element: DefaultTreeAdapterTypes.Element): string {
  let source = '';
  for (const child of element.childNodes) {
    if (isTextNode(child)) source += child.value;
  }
  return source;
}

function scriptAttributes(element: DefaultTreeAdapterTypes.Element): ReadonlyMap<string, string> {
  const attributes = new Map<string, string>();
  for (const attribute of element.attrs) {
    const name = attribute.name.toLowerCase();
    if (!attributes.has(name)) attributes.set(name, attribute.value);
  }
  return attributes;
}

/**
 * Script elements in tree order. parse5 applies HTML5 tokenization, including
 * script-data escaped and double-escaped states, so a `</script>` that is text
 * stays inside the body. Comments, raw text, and RCDATA do not contribute
 * scripts. Template contents are counted but not executable.
 */
function collectScripts(
  parent: DefaultTreeAdapterTypes.ParentNode,
  inTemplate: boolean,
  scripts: ScriptElement[],
): void {
  for (const child of parent.childNodes) {
    if (!isElement(child)) continue;
    if (child.tagName === 'script') {
      scripts.push({
        attributes: scriptAttributes(child),
        source: scriptSource(child),
        executable: !inTemplate,
      });
      continue;
    }
    if (isTemplate(child)) {
      collectScripts(child.content, true, scripts);
      continue;
    }
    collectScripts(child, inTemplate, scripts);
  }
}

function extractScriptElements(markup: string): ScriptElement[] {
  const scripts: ScriptElement[] = [];
  collectScripts(parse(markup), false, scripts);
  return scripts;
}

function classicScriptType(attributes: ReadonlyMap<string, string>): string {
  const raw = (attributes.get('type') ?? '').trim().toLowerCase();
  // MIME parameters (`text/javascript; charset=utf-8`) are not part of the type.
  return raw.split(';', 1)[0]!.trim();
}

function isExecutableClassicInline(script: ScriptElement): boolean {
  if (!script.executable || script.attributes.has('src')) return false;
  return CLASSIC_JAVASCRIPT_TYPES.has(classicScriptType(script.attributes));
}

function classicScriptSyntaxError(source: string): string | null {
  try {
    // Compile as a classic Script. Never run the result.
    new Script(source);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * First write to a `const` binding, found by static scope analysis. `const x = 1; x = 2;`
 * compiles fine but throws a TypeError when it runs, which aborts the rest of the script.
 * Only call this on source that already compiled as a classic Script.
 */
function constAssignmentError(source: string): string | null {
  let ast: ReturnType<typeof parseAcorn>;
  try {
    ast = parseAcorn(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      locations: true,
      ranges: true,
    });
  } catch {
    // acorn is stricter than V8 about a few legacy constructs; the compile check already
    // passed, so an unparseable script is not evidence of a const write.
    return null;
  }
  let scopeManager: ReturnType<typeof analyze>;
  try {
    scopeManager = analyze(ast as never, {
      ecmaVersion: 2022,
      sourceType: 'script',
      ignoreEval: true,
    });
  } catch {
    // Fail open: an analyzer problem must not reject an otherwise valid widget.
    return null;
  }
  let first: { name: string; line: number } | null = null;
  for (const scope of scopeManager.scopes) {
    for (const variable of scope.variables) {
      const isConst = variable.defs.some(
        (def) =>
          def.type === 'Variable' &&
          (def.parent as { kind?: string } | null | undefined)?.kind === 'const',
      );
      if (!isConst) continue;
      for (const reference of variable.references) {
        if (!reference.isWrite() || reference.init) continue;
        const line = reference.identifier.loc?.start.line ?? 0;
        if (!first || line < first.line) first = { name: variable.name, line };
      }
    }
  }
  return first
    ? `Assignment to constant variable "${first.name}" (line ${first.line}). Declare it with let if it is reassigned.`
    : null;
}

/**
 * Parse-check classic inline scripts without executing them.
 *
 * Script bodies come from parse5, so they match the HTML the browser would
 * run, including escaped and double-escaped script data. The grammar is a
 * classic Script, not a FunctionBody: top-level `return` is a syntax error.
 * `node:vm` `Script` compiles only; the result is never run.
 *
 * Data scripts, external scripts, and module scripts are skipped. `scriptIndex`
 * counts every parsed `<script>` element, including ones that are skipped.
 * Scripts HTML would not execute — comments, unparsed text, and `<template>` —
 * are not checked. Template scripts are still counted.
 */
export function findInteractiveScriptSyntaxFailure(
  html: string,
): InteractiveScriptSyntaxFailure | null {
  const scripts = extractScriptElements(html);
  for (let index = 0; index < scripts.length; index += 1) {
    const script = scripts[index]!;
    if (!isExecutableClassicInline(script) || !script.source.trim()) continue;
    const message = classicScriptSyntaxError(script.source) ?? constAssignmentError(script.source);
    if (message) return { scriptIndex: index + 1, message };
  }
  return null;
}

/**
 * Elements that exist only in the SVG namespace. Names that are also valid HTML
 * (`a`, `title`, `style`, `script`, `text`, `image`, ...) are deliberately absent.
 */
const SVG_ONLY_TAGS = new Set([
  'circle',
  'clippath',
  'defs',
  'ellipse',
  'foreignobject',
  'g',
  'line',
  'lineargradient',
  'marker',
  'mask',
  'path',
  'pattern',
  'polygon',
  'polyline',
  'radialgradient',
  'rect',
  'stop',
  'symbol',
  'tspan',
  'use',
]);

export interface InteractiveMarkupFailure {
  readonly message: string;
}

function findMisplacedSvgElement(
  parent: DefaultTreeAdapterTypes.ParentNode,
): DefaultTreeAdapterTypes.Element | null {
  for (const child of parent.childNodes) {
    if (!isElement(child)) continue;
    if (
      child.namespaceURI === parse5Html.NS.HTML &&
      SVG_ONLY_TAGS.has(child.tagName.toLowerCase())
    ) {
      return child;
    }
    const found = findMisplacedSvgElement(isTemplate(child) ? child.content : child);
    if (found) return found;
  }
  return null;
}

/**
 * Detect SVG-only elements (`<g>`, `<rect>`, `<path>`, ...) that the HTML parser left in the
 * HTML namespace because they are not inside an `<svg>`. Browsers render those as nothing
 * or as bare text, so diagram nodes placed after `</svg>` show up as a plain text list.
 */
export function findInteractiveMarkupFailure(markup: string): InteractiveMarkupFailure | null {
  const element = findMisplacedSvgElement(parse(markup));
  if (!element) return null;
  const id = element.attrs.find((attribute) => attribute.name === 'id')?.value;
  const label = id ? `<${element.tagName} id="${id}">` : `<${element.tagName}>`;
  return {
    message: `SVG element ${label} is outside an <svg> element, so it will not render as graphics. Put it inside the <svg>.`,
  };
}

export interface InteractiveHandlerFailure {
  readonly message: string;
}

/** `onclick="nextStep()"` and `onclick="return nextStep()"`. Member calls are left alone. */
const INLINE_HANDLER_CALL = /^\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/;

/** Browser globals an inline handler may call without the page defining them. */
const BROWSER_HANDLER_GLOBALS = new Set(['alert', 'confirm', 'prompt']);

function collectInlineHandlerCalls(
  parent: DefaultTreeAdapterTypes.ParentNode,
  calls: string[],
): void {
  for (const child of parent.childNodes) {
    if (!isElement(child)) continue;
    for (const attribute of child.attrs) {
      if (!attribute.name.toLowerCase().startsWith('on')) continue;
      const match = INLINE_HANDLER_CALL.exec(attribute.value);
      if (match) calls.push(match[1]!);
    }
    collectInlineHandlerCalls(isTemplate(child) ? child.content : child, calls);
  }
}

/**
 * Top-level classic-script bindings. Inline handlers resolve names on the
 * global object / global lexical environment, so a function declared inside
 * `DOMContentLoaded` is not callable from `onclick`.
 */
function collectClassicGlobalBindings(source: string, names: Set<string>): void {
  let ast: ReturnType<typeof parseAcorn>;
  try {
    ast = parseAcorn(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
    });
  } catch {
    return;
  }
  for (const node of ast.body) {
    if (node.type === 'FunctionDeclaration' && node.id?.type === 'Identifier') {
      names.add(node.id.name);
      continue;
    }
    if (node.type === 'VariableDeclaration') {
      for (const declaration of node.declarations) {
        if (declaration.id.type === 'Identifier') names.add(declaration.id.name);
      }
      continue;
    }
    if (node.type !== 'ExpressionStatement' || node.expression.type !== 'AssignmentExpression') {
      continue;
    }
    const left = node.expression.left;
    if (left.type === 'Identifier') {
      names.add(left.name);
      continue;
    }
    if (
      left.type === 'MemberExpression' &&
      !left.computed &&
      left.object.type === 'Identifier' &&
      (left.object.name === 'window' || left.object.name === 'globalThis') &&
      left.property.type === 'Identifier'
    ) {
      names.add(left.property.name);
    }
  }
}

/**
 * Reject widgets whose inline event handlers call a function the page never
 * defines at classic-script top level. The generated RSAF diagram used
 * `onclick="nextStep()"` while the script declared `advanceStep`, so Next
 * threw `ReferenceError` and the step never changed.
 */
export function findInteractiveHandlerFailure(markup: string): InteractiveHandlerFailure | null {
  const calls: string[] = [];
  collectInlineHandlerCalls(parse(markup), calls);
  if (calls.length === 0) return null;

  const defined = new Set<string>(BROWSER_HANDLER_GLOBALS);
  for (const script of extractScriptElements(markup)) {
    if (!isExecutableClassicInline(script) || !script.source.trim()) continue;
    collectClassicGlobalBindings(script.source, defined);
  }

  const missing = calls.find((name) => !defined.has(name));
  if (!missing) return null;
  return {
    message: `Inline handler calls "${missing}", but no classic script declares that function at the top level. Declare function ${missing}() in a classic script, or point the handler at the function the script actually defines.`,
  };
}
