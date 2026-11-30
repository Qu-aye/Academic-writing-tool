const DANGEROUS_BLOCK_TAGS =
  /<(script|style|iframe|object|embed|applet|meta|link|base|form|svg|math)\b[\s\S]*?<\/\1\s*>/gi;
const DANGEROUS_SELF_CLOSING_TAGS =
  /<(script|style|iframe|object|embed|applet|meta|link|base|input|button|textarea|select|svg|math)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTRS = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_URI_ATTRS =
  /\s+(href|src|xlink:href|formaction|action)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|[^\s>]*(?:javascript|vbscript):[^\s>]*)/gi;
const EXPRESSION_STYLE_ATTRS = /expression\s*\(|javascript\s*:/gi;

/** Strips dangerous tags, event handlers, and scriptable URIs from HTML fragments. */
export function sanitizeHtmlFragment(value: string): string {
  const trimmed = value.trim();

  if (!trimmed) {
    return '<p></p>';
  }

  return trimmed
    .replace(DANGEROUS_BLOCK_TAGS, '')
    .replace(DANGEROUS_SELF_CLOSING_TAGS, '')
    .replace(EVENT_HANDLER_ATTRS, '')
    .replace(DANGEROUS_URI_ATTRS, '')
    .replace(EXPRESSION_STYLE_ATTRS, '');
}
