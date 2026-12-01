import { Node } from '@tiptap/core';

export const CitationToken = Node.create({
  name: 'citationToken',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      citationId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-citation-id'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.citationId ? { 'data-citation-id': attributes.citationId } : {},
      },
      locator: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-citation-locator'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.locator ? { 'data-citation-locator': attributes.locator } : {},
      },
      label: {
        default: '[Citation]',
        parseHTML: (element) => element.textContent?.trim() || '[Citation]',
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-citation-id]',
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      {
        ...HTMLAttributes,
        class: 'citation-token',
        contenteditable: 'false',
      },
      node.attrs.label ?? '[Citation]',
    ];
  },

  renderText({ node }) {
    return node.attrs.label;
  },
});
