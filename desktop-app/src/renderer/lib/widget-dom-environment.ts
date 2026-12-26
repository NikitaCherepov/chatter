const intrinsicBlockValues: Record<string, string> = {
  "height": "auto",
  "block-size": "auto",
  "min-height": "0px",
  "min-block-size": "0px",
  "max-height": "none",
  "max-block-size": "none",
};
const viewportLength = /(?:\d|\))(?:(?:s|l|d)?v[hwib]|(?:s|l|d)?v(?:min|max)|cq[hwib]|cq(?:min|max))\b/i;

type WidgetContentSize = { width: number; height: number };
type ContentMeasureOptions = {
  enabled: boolean;
  onContentHeight?: (height: number) => void;
  onContentSize?: (size: WidgetContentSize) => void;
};

/** Measure the live tree without changing its query viewport or remounting the widget. */
export function observeWidgetContentSize(
  host: HTMLElement,
  shadow: ShadowRoot,
  body: HTMLElement,
  options: () => ContentMeasureOptions,
) {
  let frame = 0;
  let lastHeight: number | undefined;
  let lastSize: WidgetContentSize | undefined;
  const schedule = () => {
    const { enabled, onContentHeight, onContentSize } = options();
    if (!enabled || !onContentHeight) lastHeight = undefined;
    if (!enabled || !onContentSize) lastSize = undefined;
    if (enabled && (onContentHeight || onContentSize) && !frame)
      frame = requestAnimationFrame(measure);
  };
  const mutations = new MutationObserver(schedule);
  const observeMutations = () => mutations.observe(shadow, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  function measure() {
    frame = 0;
    const { enabled, onContentHeight, onContentSize } = options();
    if (!enabled || (!onContentHeight && !onContentSize) || !host.clientWidth || !body.hasChildNodes()) return;
    const inlineOverrides: { node: HTMLElement | SVGElement; style: string }[] = [];
    let height: number;
    let width: number | undefined;
    // Exclude transient inline overrides from DOM observation.
    mutations.disconnect();
    try {
      for (const node of body.querySelectorAll("[style]")) {
        if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue;
        const style = node.getAttribute("style")!;
        const properties = Object.entries(intrinsicBlockValues).filter(([property]) =>
          viewportLength.test(node.style.getPropertyValue(property)));
        if (!properties.length) continue;
        inlineOverrides.push({ node, style });
        for (const [property, value] of properties) node.style.setProperty(property, value, "important");
      }
      host.setAttribute("data-measuring-content", "height");
      height = body.offsetHeight;
      if (onContentSize) {
        host.setAttribute("data-measuring-content", "size");
        width = body.offsetWidth;
      }
    } finally {
      host.removeAttribute("data-measuring-content");
      for (const { node, style } of inlineOverrides) node.setAttribute("style", style);
      observeMutations();
    }
    if (onContentHeight && height !== lastHeight) {
      lastHeight = height;
      onContentHeight(height);
    }
    if (onContentSize && width !== undefined && (lastSize?.width !== width || lastSize.height !== height)) {
      lastSize = { width, height };
      onContentSize({ ...lastSize });
    }
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(body);
  observer.observe(host);
  observeMutations();
  shadow.addEventListener("load", schedule, true);
  document.fonts.addEventListener("loadingdone", schedule);
  return {
    schedule,
    close() {
      observer.disconnect();
      mutations.disconnect();
      cancelAnimationFrame(frame);
      shadow.removeEventListener("load", schedule, true);
      document.fonts.removeEventListener("loadingdone", schedule);
    },
  };
}

/** Presentation scoping, not a JavaScript security boundary. Widgets are trusted local code. */
export function widgetCss(source: string, intrinsic = false): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(source);
  const rules = (items: CSSRuleList): string =>
    [...items]
      .map((rule) => {
        if (rule.type === CSSRule.STYLE_RULE) {
          const style = rule as CSSStyleRule;
          const selectors = style.selectorText
            .replace(
              /(^|[\s>+~,(])(html|:root|body)(?=$|[\s>+~.#:[,)\]])/g,
              (_all, prefix, name) =>
                prefix + (name === "body" ? ".widget-body" : ":host"),
            )
            .replace(/:host\s+:host/g, ":host");
          for (const property of intrinsic ? Object.keys(intrinsicBlockValues) : []) {
            const value = style.style.getPropertyValue(property);
            if (viewportLength.test(value)) {
              style.style.setProperty(property, "var(--widget-intrinsic-" + property + ", " + value + ")",
                style.style.getPropertyPriority(property));
            }
          }
          return selectors + "{" + style.style.cssText + "}";
        }
        if (rule.type === CSSRule.MEDIA_RULE) {
          const media = rule as CSSMediaRule;
          // Old isolated widgets used viewport media queries. Here their viewport is
          // the named size container, not the whole Chatter window.
          if (
            /\b(?:min-|max-)?(?:width|height)\s*:/.test(media.conditionText) &&
            !/prefers-|orientation|resolution/.test(media.conditionText)
          )
            return (
              "@container widgetViewport " +
              media.conditionText.replace(/\bscreen\s+and\s*/g, "") +
              "{" +
              rules(media.cssRules) +
              "}"
            );
          return (
            "@media " + media.conditionText + "{" + rules(media.cssRules) + "}"
          );
        }
        if ("cssRules" in rule && "conditionText" in rule)
          return (
            rule.cssText.slice(0, rule.cssText.indexOf("{") + 1) +
            rules((rule as unknown as CSSGroupingRule).cssRules) +
            "}"
          );
        return rule.cssText;
      })
      .join("\n");
  return rules(sheet.cssRules);
}

export function createWidgetEnvironment(
  host: HTMLElement,
  shadow: ShadowRoot,
  body: HTMLElement,
  url: string,
  assets: Record<string, string>,
  fail: (error: unknown) => void,
  intrinsic = false,
  hostSize?: { width: number; height: number },
) {
  const cleanups: (() => void)[] = [],
    timeouts = new Set<number>(),
    intervals = new Set<number>(),
    frames = new Set<number>();
  const events = new EventTarget();
  const listeners: {
    target: EventTarget;
    type: string;
    callback: any;
    listener: EventListener;
    options?: any;
  }[] = [];
  const listen = (
    target: EventTarget,
    type: string,
    callback: any,
    options?: any,
  ) => {
    const listener = guard(
      typeof callback === "function"
        ? callback
        : (event: Event) => callback.handleEvent(event),
    );
    target.addEventListener(type, listener, options);
    listeners.push({ target, type, callback, listener, options });
  };
  const unlisten = (target: EventTarget, type: string, callback: any) => {
    for (let i = listeners.length - 1; i >= 0; i--) {
      const item = listeners[i];
      if (
        item.target === target &&
        item.type === type &&
        item.callback === callback
      ) {
        target.removeEventListener(type, item.listener, item.options);
        listeners.splice(i, 1);
      }
    }
  };
  let disposed = false;
  const guard =
    (callback: (...args: any[]) => any) =>
    (...args: any[]) => {
      if (disposed) return;
      try {
        return callback(...args);
      } catch (error) {
        fail(error);
      }
    };
  const style = (text: string) => {
    const node = document.createElement("style");
    node.textContent = widgetCss(text, intrinsic);
    shadow.append(node);
    return node;
  };
  const append = (node: Node) => {
    if (node instanceof HTMLStyleElement)
      node.textContent = widgetCss(node.textContent ?? "", intrinsic);
    shadow.append(node);
    return node;
  };
  const head = {
    append: (...nodes: Node[]) => nodes.forEach(append),
    appendChild: append,
  };
  const metadata = document.createElement("script");
  metadata.id = "theme-assets";
  metadata.type = "application/json";
  metadata.textContent = JSON.stringify(Object.keys(assets));
  shadow.append(metadata);
  const scopedDocument = new Proxy(document, {
    get(target, key) {
      if (key === "head") return head;
      if (key === "body") return body;
      if (key === "documentElement") return host;
      if (key === "activeElement") return shadow.activeElement;
      if (key === "getElementById")
        return (id: string) => shadow.getElementById(id);
      if (key === "querySelector")
        return (selector: string) =>
          selector === "body"
            ? body
            : selector === "html" || selector === ":root"
              ? host
              : shadow.querySelector(selector);
      if (key === "querySelectorAll")
        return shadow.querySelectorAll.bind(shadow);
      if (key === "addEventListener")
        return (type: string, callback: any, options: any) =>
          listen(shadow, type, callback, options);
      if (key === "removeEventListener")
        return (type: string, callback: any) =>
          unlisten(shadow, type, callback);
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const locals: Record<PropertyKey, any> = {
    document: scopedDocument,
    location: new URL(url),
    innerWidth: hostSize?.width ?? body.clientWidth,
    innerHeight: hostSize?.height ?? body.clientHeight,
    setTimeout: (
      callback: (...args: any[]) => void,
      delay?: number,
      ...args: any[]
    ) => {
      const id = window.setTimeout(() => {
        timeouts.delete(id);
        guard(callback)(...args);
      }, delay);
      timeouts.add(id);
      return id;
    },
    clearTimeout: (id: number) => {
      timeouts.delete(id);
      window.clearTimeout(id);
    },
    setInterval: (
      callback: (...args: any[]) => void,
      delay?: number,
      ...args: any[]
    ) => {
      const id = window.setInterval(
        guard(() => callback(...args)),
        delay,
      );
      intervals.add(id);
      return id;
    },
    clearInterval: (id: number) => {
      intervals.delete(id);
      window.clearInterval(id);
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = window.requestAnimationFrame((time) => {
        frames.delete(id);
        guard(callback)(time);
      });
      frames.add(id);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      frames.delete(id);
      window.cancelAnimationFrame(id);
    },
    addEventListener: (
      type: string,
      callback: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      const target = [
        "error",
        "unhandledrejection",
        "pagehide",
        "resize",
        "load",
      ].includes(type)
        ? events
        : shadow;
      listen(target, type, callback, options);
    },
    removeEventListener: (type: string, callback: any) => {
      unlisten(events, type, callback);
      unlisten(shadow, type, callback);
    },
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    matchMedia: (query: string) => {
      const media = window.matchMedia(query);
      return {
        get matches() {
          return media.matches;
        },
        media: query,
        addEventListener: (_type: string, callback: EventListener) => {
          media.addEventListener("change", callback);
          cleanups.push(() => media.removeEventListener("change", callback));
        },
        removeEventListener: (_type: string, callback: EventListener) =>
          media.removeEventListener("change", callback),
      };
    },
  };
  const scopedWindow = new Proxy(locals, {
    get(target, key) {
      if (key === "window" || key === "self" || key === "parent")
        return scopedWindow;
      if (key === 'electronAPI') return undefined;
      if (key in target) return target[key];
      const value = (window as any)[key];
      return typeof value === "function" ? value.bind(window) : value;
    },
  });
  const resize = ({ width, height }: { width: number; height: number }) => {
    if (hostSize && width === locals.innerWidth && height === locals.innerHeight) return;
    locals.innerWidth = width;
    locals.innerHeight = height;
    events.dispatchEvent(new Event("resize"));
  };
  // Only free-sized content needs a local observer. The workspace already measures
  // its viewport in the right document when a live widget changes windows.
  const observer = hostSize ? undefined : new ResizeObserver(() =>
    resize({ width: body.clientWidth, height: body.clientHeight }));
  observer?.observe(body);
  style(
    ":host([data-measuring-content]){" + Object.entries(intrinsicBlockValues).map(([property, value]) => "--widget-intrinsic-" + property + ":" + value).join(";") + "}" +
    ":host([data-measuring-content]) .widget-body{height:auto!important;min-height:0!important;max-height:none!important}" +
    ":host([data-measuring-content=\"size\"]) .widget-body{width:max-content!important;min-width:0!important;max-width:none!important}" +
    ":host{display:block;width:100%;height:100%;min-width:0;min-height:0;container:widgetViewport / size;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain}.widget-body{height:100%;min-width:0;box-sizing:border-box;font:var(--font-ui,14px/1.5 system-ui);color:var(--text-primary);background:var(--bg-primary)}*,*::before,*::after{box-sizing:border-box}button,input,textarea,select{font:inherit}:host([data-fit-content]) .widget-body{height:auto;min-height:0;display:flow-root}:host([data-fill-shape]) .widget-body > :only-child{min-block-size:100%}",
  );
  return {
    resize,
    window: scopedWindow as any,
    document: scopedDocument,
    style,
    dispose() {
      events.dispatchEvent(new Event("pagehide"));
      disposed = true;
      observer?.disconnect();
      cleanups.forEach((close) => close());
      listeners.forEach((item) =>
        item.target.removeEventListener(item.type, item.listener, item.options),
      );
      listeners.length = 0;
      timeouts.forEach((id) => window.clearTimeout(id));
      intervals.forEach((id) => window.clearInterval(id));
      frames.forEach((id) => window.cancelAnimationFrame(id));
    },
  };
}
