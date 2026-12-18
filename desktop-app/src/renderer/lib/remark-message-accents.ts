import { getMessageAccentStyle } from './message-accents';

type Node = {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  children?: Node[];
  data?: Record<string, unknown>;
};

// Parse only a standalone, allowlisted marker at the beginning of a real quote.
// Inline formatting, code fences and links stay in the normal Markdown pipeline.
function decorateQuote(node: Node) {
  const first = node.children?.[0];
  const text = first?.children?.[0];
  if (first?.type !== 'paragraph' || text?.type !== 'text' || !text.value) return;
  const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|DETAILS)\](?=\s|$)/.exec(text.value);
  if (!marker) return;
  const rest = text.value.slice(marker[0].length);
  const details = marker[1] === 'DETAILS';
  const title = details ? rest.split('\n', 1)[0].trim() : '';
  if (details && (!title || title.length > 140)) return;
  text.value = (details ? rest.replace(/^[^\n]*/, '') : rest).trimStart();
  if (!text.value) first.children!.shift();
  if (!first.children!.length) node.children!.shift();
  if (title) {
    node.data = { hName: 'details', hProperties: { 'data-message-details': true } };
    node.children!.unshift({ type: 'messageSummary', data: { hName: 'summary' }, children: [{ type: 'text', value: title }] });
  } else {
    node.data = { hName: 'aside', hProperties: { 'data-message-callout': marker[1].toLowerCase() } };
  }
}

/** Only allow predefined markup. No HTML parsing, CSS, attributes, or actions. */
export function remarkMessageAccents() {
  return (tree: Node) => {
    const visit = (node: Node) => {
      if (node.type === 'blockquote') decorateQuote(node);
      if (node.type === 'link' && node.url) {
        const style = getMessageAccentStyle(node.url);
        if (style) {
          node.type = 'messageAccent';
          delete node.url;
          delete node.title;
          node.data = { hName: 'span', hProperties: { 'data-message-accent': style } };
        }
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}
