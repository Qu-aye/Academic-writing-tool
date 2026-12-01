import { Mark } from '@tiptap/core';
import BoldExtension from '@tiptap/extension-bold';
import Heading from '@tiptap/extension-heading';
import ItalicExtension from '@tiptap/extension-italic';
import Paragraph from '@tiptap/extension-paragraph';

function styleAttribute() {
  return {
    style: {
      default: null,
      parseHTML: (element: HTMLElement) => element.getAttribute('style'),
      renderHTML: (attributes: Record<string, unknown>) => {
        if (!attributes.style) {
          return {};
        }
        return { style: String(attributes.style) };
      },
    },
  };
}

/**
 * Native TipTap v2 underline mark. StarterKit v2 does not ship an underline
 * mark, and the separate `@tiptap/extension-underline` package is v3-only, so
 * this mark handles `<u>` and underlined `<span>` elements from imports.
 */
export const Underline = Mark.create({
  name: 'underline',

  addAttributes() {
    return styleAttribute();
  },

  parseHTML() {
    return [
      { tag: 'u' },
      {
        tag: 'span',
        getAttrs: (element) => {
          const style = (element as HTMLElement).getAttribute('style') ?? '';
          return /text-decoration[^;]*underline/i.test(style) ? { style } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['u', HTMLAttributes, 0];
  },
});

export const StyledBold = BoldExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttribute(),
    };
  },
});

export const StyledItalic = ItalicExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttribute(),
    };
  },
});

export const StyledHeading = Heading.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttribute(),
    };
  },

  renderHTML({ node, HTMLAttributes }) {
    const rawLevel = Number(node.attrs.level ?? 1);
    const level = Number.isFinite(rawLevel) ? Math.min(Math.max(rawLevel, 1), 6) : 1;

    return [`h${level}`, HTMLAttributes, 0];
  },
});

export const StyledParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttribute(),
    };
  },
});

/**
 * Captures arbitrary styled `<span>` elements from uploads so font-family,
 * font-size, color, and background-color survive the editor round-trip.
 */
export const FontStyle = Mark.create({
  name: 'fontStyle',

  addAttributes() {
    return styleAttribute();
  },

  parseHTML() {
    return [
      {
        tag: 'span[style]',
        getAttrs: (element) => {
          const style = (element as HTMLElement).getAttribute('style');

          if (!style) {
            return false;
          }

          // Only capture spans with font-related styles. Spans that only carry a
          // text-decoration belong to the underline mark above.
          const hasFontStyling =
            /font-family|font-size|font-weight|color|background-color/i.test(style);

          return hasFontStyling ? { style } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});
