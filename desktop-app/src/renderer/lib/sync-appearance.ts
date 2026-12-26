export function syncAppearance(child: Window) {
  const doc = child.document;
  const theme = () => {
    const root = document.documentElement;
    for (const attr of Array.from(doc.documentElement.attributes)) {
      if (!root.hasAttribute(attr.name)) doc.documentElement.removeAttribute(attr.name);
    }
    for (const attr of Array.from(root.attributes)) doc.documentElement.setAttribute(attr.name, attr.value);
    doc.documentElement.style.setProperty('--titlebar-height', '0px');
    doc.body.className = document.body.className;
  };
  // Copy only styles. Lazy views add their own CSS after the window opens.
  const styles = new Map<Element, Element>();
  const sync = () => {
    for (const [source, clone] of styles) {
      if (!source.isConnected) { clone.remove(); styles.delete(source); }
    }
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const clone = styles.get(node);
      if (clone && clone.isEqualNode(node)) continue;
      const next = node.cloneNode(true) as Element;
      styles.set(node, next);
      if (clone) clone.replaceWith(next);
      else doc.head.append(next);
    }
  };
  theme();
  sync();
  const palette = new MutationObserver(theme);
  palette.observe(document.documentElement, { attributes: true });
  palette.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const sheets = new MutationObserver(sync);
  sheets.observe(document.head, { subtree: true, childList: true, characterData: true });
  return () => { palette.disconnect(); sheets.disconnect(); };
}
