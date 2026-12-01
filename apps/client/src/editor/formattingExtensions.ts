import { Mark, mergeAttributes } from '@tiptap/core';
import BoldExtension from '@tiptap/extension-bold';
import Heading from '@tiptap/extension-heading';
import ItalicExtension from '@tiptap/extension-italic';
import Paragraph from '@tiptap/extension-paragraph';

const styleAttributeConfig = {
  style: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('style'),
    renderHTML: (attributes: Record<string, unknown>) => {
      if (!attributes.style) {
        return {};
      }
      return { style: attributes.style };
    },
  },
};

// 1. Native TipTap v2 Underline mark that preserves inline style attributes
export const Underline = Mark.create({
  name: 'underline',

  addAttributes() {
    return {
      ...styleAttributeConfig,
    };
  },

  parseHTML() {
    return [
      { tag: 'u' },
      {
        style: 'text-decoration',
        consuming: false,
        getAttrs: (style) => (typeof style === 'string' && style.includes('underline') ? {} : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['u', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      'Mod-u': () => this.editor.commands.toggleMark(this.name),
      'Mod-U': () => this.editor.commands.toggleMark(this.name),
    };
  },
});

// 2. Bold that preserves style attribute
export const StyledBold = BoldExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttributeConfig,
    };
  },
});

// 3. Italic that preserves style attribute
export const StyledItalic = ItalicExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttributeConfig,
    };
  },
});

// 4. Styled Heading (preserves heading level h1-h6 and style attribute)
export const StyledHeading = Heading.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttributeConfig,
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const level = Number(node.attrs.level ?? 1);
    return [
      `h${level}`,
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        class: `editor-heading editor-heading--h${level}`,
      }),
      0,
    ];
  },
});

// 5. Styled Paragraph (preserves style attribute)
export const StyledParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...styleAttributeConfig,
    };
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'p',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        class: 'editor-paragraph',
      }),
      0,
    ];
  },
});

// 6. FontStyle mark — captures arbitrary styled <span> elements from uploads
//    so font-family, font-size, color, and background-color survive the editor round-trip.
export const FontStyle = Mark.create({
  name: 'fontStyle',

  addAttributes() {
    return {
      ...styleAttributeConfig,
    };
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
          return { style };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});
