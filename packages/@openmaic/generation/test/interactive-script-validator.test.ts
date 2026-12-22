import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  findInteractiveHandlerFailure,
  findInteractiveMarkupFailure,
  findInteractiveScriptSyntaxFailure,
} from '../src/interactive-script-validator.js';

const script = (body: string) => `<html><body><script>${body}</script></body></html>`;

describe('findInteractiveScriptSyntaxFailure', () => {
  it('accepts valid classic inline scripts', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<html><body><button id="go">Go</button><script>document.getElementById("go")?.addEventListener("click", () => console.log("go"));</script></body></html>',
      ),
    ).toBeNull();
  });

  it('reports the first syntactically invalid classic inline script', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<html><body><script>const ok = 1;</script><script>const broken = ;</script></body></html>',
      ),
    ).toMatchObject({
      scriptIndex: 2,
      message: expect.stringMatching(/Unexpected token/),
    });
  });

  it('reports a Flink-like bare declaration and counts skipped scripts', () => {
    const failure = findInteractiveScriptSyntaxFailure(
      [
        '<html><body>',
        '<script type="application/json" id="widget-config">{"type":"simulation"}</script>',
        '<script>state counts = new Array(10).fill(0);</script>',
        '</body></html>',
      ].join(''),
    );

    expect(failure).toMatchObject({
      scriptIndex: 2,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });

  it.each([
    [
      'widget config JSON',
      '<script type="application/json" id="widget-config">{"type":"simulation"}</script>',
    ],
    ['external scripts', '<script src="https://example.com/widget.js"></script>'],
    [
      'module scripts',
      '<script type="module">import value from "./value.js"; console.log(value);</script>',
    ],
  ])('skips %s because it is not a classic inline script body', (_label, script) => {
    expect(findInteractiveScriptSyntaxFailure(`<html><body>${script}</body></html>`)).toBeNull();
  });

  it('accepts classic JavaScript MIME types with parameters', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<script type="text/javascript; charset=utf-8">const value = 1;</script>',
      ),
    ).toBeNull();
  });

  it.each([
    'application/x-javascript',
    'application/x-ecmascript',
    'text/x-javascript',
    'text/x-ecmascript',
    'text/jscript',
    'text/livescript',
    'text/javascript1.0',
    'text/javascript1.1',
    'text/javascript1.2',
    'text/javascript1.3',
    'text/javascript1.4',
    'text/javascript1.5',
    'text/javascript1.5; charset=utf-8',
  ])('checks legacy classic MIME type %s', (type) => {
    expect(
      findInteractiveScriptSyntaxFailure(`<script type="${type}">state counts = [];</script>`),
    ).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });

  it('accepts a classic script whose quoted attribute contains a greater-than', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<script data-note="a > b">window.widgetRan = true;</script>',
      ),
    ).toBeNull();
  });

  it('still checks the script body when an attribute value contains a greater-than', () => {
    expect(
      findInteractiveScriptSyntaxFailure('<script data-note="a > b">state counts = [];</script>'),
    ).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });

  it('does not let a greater-than inside quotes hide a later type attribute', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<script data-note="a > b" type="application/json">{"a":1}</script>',
      ),
    ).toBeNull();
  });

  it('does not treat a script inside an HTML comment as executable', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<!-- <script>state counts = [];</script> --><script>window.widgetRan = true;</script>',
      ),
    ).toBeNull();
  });

  it('checks the script that follows an HTML comment and does not count the comment', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<!-- <script>state counts = [];</script> --><script>state counts = [];</script>',
      ),
    ).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });

  it('ends an abruptly closed comment before the next script', () => {
    expect(
      findInteractiveScriptSyntaxFailure('<!--> <script>state counts = [];</script>'),
    ).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });

  it.each([
    [
      'noscript',
      '<noscript><script>state counts = [];</script></noscript><script>window.widgetRan = true;</script>',
    ],
    [
      'textarea',
      '<textarea><script>state counts = [];</script></textarea><script>window.widgetRan = true;</script>',
    ],
  ])('does not treat a script inside %s as executable', (_label, html) => {
    expect(findInteractiveScriptSyntaxFailure(html)).toBeNull();
  });

  it('rejects a top-level return, which is illegal in a classic script', () => {
    expect(findInteractiveScriptSyntaxFailure('<script>return;</script>')).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Illegal return statement/),
    });
  });

  it('accepts a return nested inside a function', () => {
    expect(
      findInteractiveScriptSyntaxFailure('<script>function stop() { return; }</script>'),
    ).toBeNull();
  });

  it('ends a classic script at the HTML end tag, even inside a JavaScript string', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<script>const value = "</script>"; window.widgetRan = true;</script>',
      ),
    ).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Invalid or unexpected token/),
    });
  });

  it('accepts a classic script whose double-escaped script data contains </script>', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<script><!--\nvar s = "<script>x</script>";\nwindow.widgetRan = true;\n--></script>',
      ),
    ).toBeNull();
  });

  it('does not syntax-check a script nested in a template', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<template><script>state counts = [];</script></template><script>window.widgetRan = true;</script>',
      ),
    ).toBeNull();
  });

  it('counts a template script toward the index of a later classic script', () => {
    expect(
      findInteractiveScriptSyntaxFailure(
        '<template><script>window.widgetRan = true;</script></template><script>state counts = [];</script>',
      ),
    ).toMatchObject({
      scriptIndex: 2,
      message: expect.stringMatching(/Unexpected identifier 'counts'/),
    });
  });
});

describe('const assignment detection', () => {
  it.each([
    ['plain assignment', 'const a = [1];\na = [2];'],
    ['compound assignment', 'const n = 0; n += 1;'],
    ['increment', 'const n = 0; n++;'],
    ['destructuring target', 'const a = 1; [a] = [2];'],
    ['assignment inside a function', 'const step = 1; function next() { step = 2; }'],
    ['for-of const binding assigned in the body', 'for (const i of [1]) { i = 2; }'],
  ])('rejects %s', (_label, body) => {
    expect(findInteractiveScriptSyntaxFailure(script(body))).toMatchObject({
      scriptIndex: 1,
      message: expect.stringMatching(/Assignment to constant variable/),
    });
  });

  it('names the variable and line', () => {
    expect(
      findInteractiveScriptSyntaxFailure(script('const a = 1;\nconst b = 2;\nb = 3;')),
    ).toMatchObject({ message: expect.stringContaining('"b" (line 3)') });
  });

  it.each([
    ['let', 'let a = 1; a = 2;'],
    ['var', 'var a = 1; a = 2;'],
    ['mutating a const object', 'const o = {}; o.x = 1; const a = []; a[0] = 1; a.push(2);'],
    ['a shadowing parameter', 'const a = 1; function f(a) { a = 2; return a; }'],
    ['a shadowing block binding', 'const a = 1; { let a = 0; a = 5; }'],
    ['a fresh const per loop iteration', 'for (const i of [1, 2]) { console.log(i); }'],
    ['a global assigned through window', 'const a = 1; window.a = 2;'],
  ])('accepts %s', (_label, body) => {
    expect(findInteractiveScriptSyntaxFailure(script(body))).toBeNull();
  });

  it('rejects the stored RSAF diagram that reassigned revealOrder', () => {
    const html = readFileSync(
      new URL('./fixtures/interactive-validator/rsaf-diagram-const-reassign.html', import.meta.url),
      'utf8',
    );
    expect(findInteractiveScriptSyntaxFailure(html)).toMatchObject({
      message: expect.stringContaining('"revealOrder"'),
    });
  });
});

describe('findInteractiveMarkupFailure', () => {
  it('rejects SVG nodes placed after the closing svg tag', () => {
    expect(
      findInteractiveMarkupFailure(
        '<div><svg width="10" height="10"></svg><g id="node-n1"><rect></rect></g></div>',
      ),
    ).toMatchObject({ message: expect.stringContaining('<g id="node-n1">') });
  });

  it('accepts SVG nodes inside the svg', () => {
    expect(
      findInteractiveMarkupFailure(
        '<div><svg><defs><marker id="a"><path d="M0,0"></path></marker></defs><g id="node-n1"><rect></rect><text>x</text></g></svg></div>',
      ),
    ).toBeNull();
  });

  it('does not flag names shared with HTML', () => {
    expect(
      findInteractiveMarkupFailure('<a href="#">x</a><title>t</title><style></style><text></text>'),
    ).toBeNull();
  });

  it('flags the stored RSAF diagram', () => {
    const html = readFileSync(
      new URL('./fixtures/interactive-validator/rsaf-diagram-const-reassign.html', import.meta.url),
      'utf8',
    );
    expect(findInteractiveMarkupFailure(html)).not.toBeNull();
  });
});

describe('findInteractiveHandlerFailure', () => {
  it('accepts a handler that matches a top-level function', () => {
    expect(
      findInteractiveHandlerFailure(
        '<button onclick="nextStep()">Next</button><script>function nextStep() {}</script>',
      ),
    ).toBeNull();
  });

  it('accepts a handler assigned on window', () => {
    expect(
      findInteractiveHandlerFailure(
        '<button onclick="nextStep()">Next</button><script>window.nextStep = function () {};</script>',
      ),
    ).toBeNull();
  });

  it('rejects the RSAF diagram pattern that called nextStep while defining advanceStep', () => {
    expect(
      findInteractiveHandlerFailure(
        [
          '<button onclick="prevStep()">Prev</button>',
          '<button onclick="nextStep()">Next</button>',
          '<script>',
          'function advanceStep() {}',
          'function prevStep() {}',
          'window.advanceStep = advanceStep;',
          'window.prevStep = prevStep;',
          '</script>',
        ].join(''),
      ),
    ).toMatchObject({
      message: expect.stringContaining('"nextStep"'),
    });
  });

  it('rejects a handler whose function is only declared inside DOMContentLoaded', () => {
    expect(
      findInteractiveHandlerFailure(
        '<button onclick="nextStep()">Next</button><script>document.addEventListener("DOMContentLoaded", () => { function nextStep() {} });</script>',
      ),
    ).toMatchObject({
      message: expect.stringContaining('"nextStep"'),
    });
  });

  it('ignores member calls and pages with no inline handlers', () => {
    expect(
      findInteractiveHandlerFailure('<button onclick="location.reload()">Retry</button>'),
    ).toBeNull();
    expect(findInteractiveHandlerFailure('<button id="next">Next</button>')).toBeNull();
  });
});
