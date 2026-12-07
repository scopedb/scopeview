import { TEXT_LIMIT } from '../../../src/data/validation.js';

/**
 * Shared adversarial input corpus for every string-accepting surface in ScopeView.
 * New feature PRs that accept user-controlled strings (URLs, colors, labels, categories,
 * font families, IDs) must import and test against the matching category here.
 */
export const SECURITY_CORPUS = Object.freeze({
  /** URLs that must be rejected by every navigation/link validator (and JSON Schema). */
  unsafeUrls: Object.freeze([
    '',
    ' ',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'javascript:\talert(1)',
    'java\u0000script:alert(1)',
    '\u0001javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.com/uuid',
    '//evil.example/redirect',
    '///evil.example/redirect',
    '/\\evil.com',
    '/\\\\evil.com',
    '/path\\evil',
    'https:evil.com',
    'http:evil.com',
    'HTTPS:evil.com',
    'https://evil.com\r\nSet-Cookie:a=1',
    'https://evil.com/a\u0000b',
    'https://evil.com/a\u007fb',
    'https://evil.com"onclick="alert(1)',
    "https://evil.com'onclick='alert(1)",
    'https://evil.com/<script>',
    'https://evil.com/path with space',
    'relative/path/without/slash',
    './relative',
    '../escape'
  ]),

  /** Safe URLs that must be accepted consistently by both runtime and JSON Schema. */
  safeUrls: Object.freeze([
    '/dashboard/service?id=api&tab=latency#p99',
    '/',
    'https://example.com/docs?q=1',
    'http://localhost:8080/query',
    'HTTPS://EXAMPLE.COM/UPPER',
    'HTTP://EXAMPLE.COM/PATH'
  ]),

  /** Object.prototype property names that must never leak inherited methods or mutate prototypes. */
  prototypeKeys: Object.freeze([
    '__proto__',
    'constructor',
    'prototype',
    'toString',
    'valueOf',
    'hasOwnProperty',
    'isPrototypeOf',
    '__defineGetter__'
  ]),

  /** CSS color strings that attempt injection, external fetches, or unsupported tokens. */
  unsafeColors: Object.freeze([
    '',
    'url(https://evil.example/track.png)',
    'expression(alert(1))',
    'red; background:url(https://evil.example)',
    '#fff; color:red',
    'var(--color-text-primary); background:red',
    'var(--color-chart-series-1) red',
    'var(--untrusted-token)',
    'rgb(1, 2, 3)',
    'rgba(0, 0, 0, 1)',
    '#12',
    '#123456789',
    'red',
    '\u0000#ffffff'
  ]),

  /** CSS font-family strings that attempt rule breakout or external resource loading. */
  unsafeFonts: Object.freeze([
    '',
    'Inter; color:red',
    'url(https://evil.example/font.woff2)',
    '"unterminated',
    "Inter'bad",
    'Inter\nbody{display:none}',
    'Inter\u0000sans-serif',
    'a'.repeat(257)
  ]),

  /**
   * Hostile but length-valid text payloads (XSS, script breakout, RTL/bidi overrides,
   * zero-width/astral Unicode, control chars) that must remain inert data without throwing
   * or breaking layout/hit-testing.
   */
  hostileText: Object.freeze([
    '<script>alert(1)</script>',
    '</script><script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '" onload="alert(1)" data-x="',
    "' onclick='alert(1)",
    'prefix\u202Eevil-rtl\u202C',
    '\u2066isolated\u2069',
    '\u200B\uFEFFzero-width',
    '🔥👨‍👩‍👧‍👦🎉',
    'line1\nline2\r\t\\backslash',
    'a\u0000b\u0007c',
    'x'.repeat(TEXT_LIMIT)
  ]),

  /** Over-limit string exceeding TEXT_LIMIT (4096 UTF-16 code units). */
  overLimitText: 'x'.repeat(TEXT_LIMIT + 1)
});
