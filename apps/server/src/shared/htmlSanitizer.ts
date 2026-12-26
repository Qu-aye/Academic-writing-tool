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
  'noscript',
];

const ALLOWED_STYLE_PROPERTIES = new Set([
  'background-color',
  'break-before',
  'color',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'line-height',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'text-align',
  'text-decoration',
  'text-decoration-line',
  'text-indent',
]);

const SAFE_STYLE_VALUE = /^[#(),.%\-\sa-z0-9'"]+$/i;
const UNSAFE_STYLE_VALUE = /url\s*\(|expression|javascript:|vbscript:|data:|@import|[\\<>]/i;
const SAFE_CLASS_VALUE = /^[A-Za-z0-9 _-]+$/;
const SAFE_ID_VALUE = /^[A-Za-z0-9_-]+$/;
const SAFE_URL = /^(?:https?:|mailto:)/i;
const ATTRIBUTE_PATTERN =
  /([a-z_:][-a-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function escapeAttribute(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntities(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#([0-9]+);?/g, (match, decimal: string) => {
      const code = Number.parseInt(decimal, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&(colon|tab|newline);/gi, (_match, name: string) => {
      switch (name.toLowerCase()) {
        case 'colon':
          return ':';
        case 'tab':
          return '\t';
        default:
          return '\n';
      }
    });
}

function isSafeHref(value: string) {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return true;
  }

  // Decode entities and drop control characters before checking the scheme.
  const normalized = decodeEntities(trimmed)
    .replace(/[\u0000-\u001f\u007f\s]+/g, '')
    .toLowerCase();

  return SAFE_URL.test(normalized);
}

function sanitizeStyle(value: string) {
  const declarations = value.split(';').map((entry) => entry.trim()).filter(Boolean);
  const safeDeclarations: string[] = [];

  for (const declaration of declarations) {
    const separator = declaration.indexOf(':');

    if (separator <= 0) {
      continue;
    }

    const property = declaration.slice(0, separator).trim().toLowerCase();
    const propertyValue = declaration.slice(separator + 1).trim();

    if (!ALLOWED_STYLE_PROPERTIES.has(property)) {
      continue;
    }

    if (
      !propertyValue ||
      propertyValue.length > 200 ||
      UNSAFE_STYLE_VALUE.test(propertyValue) ||
      !SAFE_STYLE_VALUE.test(propertyValue)
    ) {
      continue;
    }

    safeDeclarations.push(`${property}: ${propertyValue}`);
  }

  return safeDeclarations.join('; ');
}

function sanitizeAttributes(tagName: string, attributeText: string) {
  const safeAttributes: string[] = [];

  for (const match of attributeText.matchAll(ATTRIBUTE_PATTERN)) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';

    if (name === 'style') {
      const safeStyle = sanitizeStyle(value);
      if (safeStyle) {
        safeAttributes.push(`style="${escapeAttribute(safeStyle)}"`);
      }
      continue;
    }

    if (name === 'href' && tagName === 'a') {
      if (isSafeHref(value)) {
        safeAttributes.push(`href="${escapeAttribute(value.trim())}"`);
      }
      continue;
    }

    if (name === 'class' && SAFE_CLASS_VALUE.test(value)) {
      safeAttributes.push(`class="${escapeAttribute(value)}"`);
      continue;
    }

    if (name === 'id' && SAFE_ID_VALUE.test(value)) {
      safeAttributes.push(`id="${escapeAttribute(value)}"`);
    }
  }

  return safeAttributes.length > 0 ? ` ${safeAttributes.join(' ')}` : '';
}

/**
 * Strips active content from HTML. This is a conservative allowlist: unknown
 * tags are dropped (their text stays), only a short list of attributes is
 * rebuilt, and dangerous URLs and styles are removed. It runs repeatedly so a
 * nested payload such as `<scr<script>ipt>` cannot reassemble itself.
 */
export function sanitizeHtml(input: string): string {
  if (!input) {
    return '';
  }

  let html = input.replace(/<!--[\s\S]*?-->/g, '');

  for (const tag of BLOCKED_TAGS) {
    let previous = '';

    // Repeat until stable: removing one tag can join the text around it.
    for (let pass = 0; pass < 10 && previous !== html; pass += 1) {
      previous = html;
      html = html.replace(
        new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'),
        '',
      );
      html = html.replace(new RegExp(`<\\/?${tag}\\b[^>]*\\/?>`, 'gi'), '');
    }
  }

  return html.replace(
    /<(\/?)([a-z][a-z0-9-]*)\b([^>]*)>/gi,
    (match, closing: string, rawTagName: string, attributeText: string) => {
      const tagName = rawTagName.toLowerCase();

      if (!ALLOWED_TAGS.has(tagName)) {
        return '';
      }

      if (closing) {
        return `</${tagName}>`;
      }

      return `<${tagName}${sanitizeAttributes(tagName, attributeText)}>`;
    },
  );
}
