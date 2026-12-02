import MarkdownIt from 'markdown-it';
import { tex } from '@mdit/plugin-tex';
import { ParseError, renderToString } from 'katex';

function renderMath(content, displayMode) {
  return renderToString(content, {
    displayMode,
    output: 'mathml',
    trust: false,
    strict: 'ignore',
    maxExpand: 200,
    maxSize: 20,
  });
}

const markdown = new MarkdownIt({ html: false }).disable('table')
  .use(tex, { delimiters: 'all', render: renderMath });
const tags = {
  heading_open: ['span', 'oc-note-heading'],
  paragraph_open: ['span', 'oc-note-paragraph'],
  blockquote_open: ['span', 'oc-note-quote'],
  bullet_list_open: ['span', 'oc-note-list'],
  ordered_list_open: ['span', 'oc-note-list'],
  list_item_open: ['span', 'oc-note-list-item'],
  strong_open: ['strong'],
  em_open: ['em'],
  s_open: ['s'],
  link_open: ['span', 'oc-note-link-text'],
};

function formula(jsx, token, key) {
  const display = token.type === 'math_block';
  const className = display ? 'oc-note-math oc-note-math-block' : 'oc-note-math';
  try {
    // Only KaTeX's generated MathML is inserted. Raw Markdown HTML is disabled.
    return jsx('span', {
      className,
      dangerouslySetInnerHTML: { __html: renderMath(token.content, display) },
    }, key);
  } catch (error) {
    if (!(error instanceof ParseError || error instanceof RangeError)) throw error;
    const closing = { '\\(': '\\)', '\\[': '\\]' }[token.markup] ?? token.markup;
    const gap = display ? '\n' : '';
    return jsx('span', {
      className,
      children: `${token.markup}${gap}${token.content}${closing}`,
    }, key);
  }
}

// The whole sticky note is a button. Build phrasing content rather than
// inserting HTML, focusable links, or images from the PDF.
export function renderNoteMarkdown(jsx, source, renderText) {
  const root = { children: [] };
  const stack = [root];
  function render(tokens) {
    for (const token of tokens) {
      const current = stack.at(-1);
      const { type, content } = token;
      if (token.hidden) continue;
      if (type === 'inline') render(token.children);
      else if (type === 'text' || type === 'text_special' || type === 'image') current.children.push(renderText(jsx, content));
      else if (type === 'math_inline' || type === 'math_block') current.children.push(formula(jsx, token, current.children.length));
      else if (type === 'softbreak' || type === 'hardbreak') current.children.push('\n');
      else if (type === 'code_inline') current.children.push(jsx('code', { children: content }, current.children.length));
      else if (type === 'code_block' || type === 'fence') current.children.push(jsx('code', {
        className: 'oc-note-code-block', children: content.replace(/\n$/, ''),
      }, current.children.length));
      else if (type === 'hr') current.children.push(jsx('span', { className: 'oc-note-rule' }, current.children.length));
      else if (tags[type]) {
        const [tag, className] = tags[type];
        const next = { tag, className, children: [] };
        if (type === 'ordered_list_open') next.number = Number(token.attrGet('start') ?? 1);
        if (type === 'list_item_open') {
          const label = current.number === undefined ? '•' : `${current.number++}.`;
          next.children.push(jsx('span', { className: 'oc-note-list-label', children: label }, 'label'));
        }
        stack.push(next);
      } else if (token.nesting === -1) {
        const { tag, className, children } = stack.pop();
        const parent = stack.at(-1);
        parent.children.push(jsx(tag, { className, children }, parent.children.length));
      }
    }
  }
  render(markdown.parse(source, {}));
  return root.children;
}
