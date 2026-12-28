export type CardProps = Record<string, unknown>;
export type CardRow = [id: number, tag: string, props: CardProps, children: number[]];
export type CardUpdate = { full: boolean; rows: CardRow[] };
export const cardInput = 'chatter:card-input';
export const cardControls = ['WidgetSurface', 'WidgetRow', 'Button'] as const;
export const cardTags = new Set<string>([...cardControls, '#', 'root', 'div', 'span', 'p', 'section', 'header',
  'footer', 'aside', 'article', 'strong', 'small', 'em', 'b', 'i', 'h1', 'h2', 'h3', 'label', 'button', 'input',
  'textarea', 'select', 'option', 'ul', 'ol', 'li', 'br', 'hr', 'pre', 'code', 'time', 'progress', 'output']);
export const cardEvents = new Set(['onClick','onChange','onInput','onFocus','onBlur','onKeyDown','onKeyUp',
  'onPointerDown','onPointerUp','onPointerCancel','onPointerEnter','onPointerLeave']);
export const cardAttribute = /^(?:aria-[\w-]+|data-[\w-]+|layout|busy|className|title|role|id|tabIndex|hidden|disabled|readOnly|placeholder|value|defaultValue|defaultChecked|checked|type|min|max|step|maxLength|rows|cols|dateTime|autoFocus|variant|size|text)$/;

// MessagePorts preserve ordering. Keep a complete replay for a new projection
// even when the last controller commit contained only changed nodes.
export class CardTree {
  rows = new Map<number, CardRow>();
  private sizes = new Map<number, number>();
  private size = 0;
  apply(update: CardUpdate) {
    if (update.full) {
      this.rows.clear();
      this.sizes.clear();
      this.size = 0;
    }
    for (const row of update.rows) {
      const [id, tag, props, children] = row;
      if (!Number.isSafeInteger(id) || id < 0 || !cardTags.has(tag) || !Array.isArray(children) ||
        !props || typeof props !== 'object' || (!update.full && !this.rows.has(id))) throw Error('Invalid card node');
      if (!update.full) {
        const old = this.rows.get(id)!;
        if (old[1] !== tag || JSON.stringify(old[3]) !== JSON.stringify(children)) throw Error('Invalid controller view patch');
      }
      const bytes = JSON.stringify(row).length + 1;
      this.size += bytes - (this.sizes.get(id) ?? 0);
      if (this.size > 65536) throw Error('Controller view exceeds 65536 JSON characters');
      this.sizes.set(id, bytes);
      this.rows.set(id, row);
    }
    if (!this.rows.has(0)) throw Error('Missing card root');
  }
}
