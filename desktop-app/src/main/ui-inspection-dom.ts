/// <reference lib="dom" />
/** Local test surfaces only. Element references live in an isolated JS world, not authored code. */
export function inspectPreviewDom() {
  const store = (globalThis as any).__chatterUiInspection = { snapshot: 'ui-' + crypto.randomUUID(), refs: new Map<string, Element>() };
  const roots: (Document | ShadowRoot)[] = [document];
  const elements: any[] = [], text = [document.body?.innerText ?? ''];
  let visited = 0;
  for (let index = 0; index < roots.length && visited < 6000; index++) {
    for (const element of Array.from(roots[index].querySelectorAll('*'))) {
      if (++visited > 6000) break;
      if (element.shadowRoot) roots.push(element.shadowRoot);
      if (!(element instanceof HTMLElement || element instanceof SVGElement)) continue;
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
      if (!rect.width || !rect.height || style.visibility === 'hidden' || style.display === 'none') continue;
      // body.innerText stops at shadow boundaries. Read the rendered roots,
      // including ordinary spans used for scores and timers, once per tree.
      if (index && element.parentNode === roots[index] && element instanceof HTMLElement)
        text.push(element.innerText.slice(0, 12000));
      const scrollable = element.scrollHeight > element.clientHeight + 2 && /auto|scroll/.test(style.overflowY);
      if (!element.matches('button,input,textarea,select,a[href],summary,[role=button],[role=tab],[role=switch],[role=checkbox],[role=combobox],[role=option],[contenteditable=true],[tabindex],canvas') && !scrollable) continue;
      if (elements.length >= 150) continue;
      const ref = 'e' + (elements.length + 1);
      store.refs.set(ref, element);
      const input = element as HTMLInputElement;
      const name = element.ariaLabelledByElements?.map(label => label.textContent).join(' ').trim()
        || element.getAttribute('aria-label') || element.getAttribute('title')
        || input.labels?.[0]?.textContent || element.textContent || input.placeholder || '';
      elements.push({ ref, tag: element.tagName.toLowerCase(), role: element.getAttribute('role') || undefined,
        name: name.trim().replace(/\s+/g, ' ').slice(0, 200), text: (element.textContent ?? '').trim().slice(0, 300), type: input.type || undefined,
        value: input.type === 'password' ? undefined : typeof input.value === 'string' ? input.value.slice(0, 1000) : undefined,
        disabled: Boolean(input.disabled || element.getAttribute('aria-disabled') === 'true'),
        checked: input.checked ?? element.getAttribute('aria-checked') ?? undefined,
        expanded: element.getAttribute('aria-expanded') ?? undefined, scrollable,
        ...(rect.left < -0.5 || rect.top < -0.5 || rect.right > innerWidth + 0.5 || rect.bottom > innerHeight + 0.5
          ? { outside_viewport: true } : {}),
        ...(scrollable && { scroll: { top: element.scrollTop, left: element.scrollLeft, height: element.scrollHeight, viewport: element.clientHeight } }),
        bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } });
    }
  }
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const focused_ref = [...store.refs.entries()].find(([, element]) => element === active)?.[0];
  return { snapshot_id: store.snapshot, focused_ref, scroll: { top: scrollY, left: scrollX }, text: text.filter(Boolean).join('\n').slice(0, 12000), elements, truncated: visited >= 6000 || elements.length >= 150 };
}

export function previewDomTarget(input: { snapshot_id?: string; ref?: string; action: string; amount?: number }) {
  const store = (globalThis as any).__chatterUiInspection;
  if (!store || input.snapshot_id !== store.snapshot) throw Error('ui_snapshot_stale: use the latest snapshot_id and element refs');
  const element = store.refs.get(input.ref) as HTMLElement | undefined;
  if (!element?.isConnected) throw Error('ui_element_stale: take a new snapshot');
  if (element.matches('input[type=file],input[type=color]')) throw Error('ui_native_dialog_unavailable');
  if ((element as HTMLInputElement).disabled || element.getAttribute('aria-disabled') === 'true') throw Error('ui_element_disabled');
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  if (input.action === 'scroll') { element.scrollBy({ top: input.amount, behavior: 'instant' }); return {}; }
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height || getComputedStyle(element).visibility === 'hidden') throw Error('ui_element_hidden');
  const x = Math.max(0, Math.min(innerWidth - 1, rect.x + rect.width / 2));
  const y = Math.max(0, Math.min(innerHeight - 1, rect.y + rect.height / 2));
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot?.elementFromPoint(x, y)) { const deeper = hit.shadowRoot.elementFromPoint(x, y); if (deeper === hit) break; hit = deeper; }
  if (hit && hit !== element && !element.contains(hit)) throw Error('ui_element_covered: dismiss the overlay or take a new snapshot');
  if (input.action === 'fill') {
    if (!element.matches('input:not([type=file]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=hidden]),textarea,[contenteditable=true]') || (element as HTMLInputElement).readOnly)
      throw Error('ui_element_not_editable');
    element.focus();
  }
  return { x, y };
}
