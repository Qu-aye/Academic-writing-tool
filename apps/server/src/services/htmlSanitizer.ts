const ALLOWED_TAGS = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'cite',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'li',
  'mark',
  'ol',
  'p',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const BLOCKED_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'svg',
  'math',
  'template',
];

const DANGEROUS_URL = /^(?:javascript|data|vbscript):/i;

/**
 * Strips active content from editor HTML. This is a conservative allowlist:
 * unknown tags are dropped (their text stays), event handler attributes are
 * removed, and script-bearing or data URLs are neutralised.
 */
export function sanitizeHtml(input: string): string {
  if (!input) {
    return '';
  }

  let html = input.replace(/<!--[\s\S]*?-->/g, '');

  for (const tag of BLOCKED_TAGS) {
    html = html.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
    html = html.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }

  // Inline event handlers such as onclick="...".
  html = html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Script-bearing URLs in href/src.
  html = html.replace(
    /\s(href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
    (match, attribute: string, value: string) => {
      const unquoted = value.replace(/^["']|["']$/g, '').trim();

      if (DANGEROUS_URL.test(unquoted)) {
        return '';
      }

      return match;
    },
  );

  // Drop tags that are not on the allowlist, keeping their inner text.
  html = html.replace(/<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi, (match, tagName: string) => {
    if (!ALLOWED_TAGS.has(tagName.toLowerCase())) {
      return '';
    }

    return match.replace(
      /\sstyle\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (_styleMatch, _quoted: string, doubleValue?: string, singleValue?: string, bareValue?: string) => {
        const value = doubleValue ?? singleValue ?? bareValue ?? '';
        const safe = value
          .replace(/expression\s*\(/gi, '')
          .replace(/url\s*\(\s*(['"]?)\s*(?:javascript|data|vbscript):/gi, 'url(');

        return ` style="${safe}"`;
      },
    );
  });

  return html;
}
