import { useIsPresent } from "framer-motion";
import { PopoverSurface } from "./PopoverSurface";
import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { widgetPlacementOptions, type WidgetPlacementOption } from "../lib/widget-arrangement";
import s from "./TextContextMenu.module.scss";
import { WIDGET_SHAPES, type WidgetShape } from "../../main/widget-shape";

export type WidgetMenuAnchor = { x: number; y: number; target: HTMLElement };

export function WidgetPlacementMenu({ anchor, placement, shape, onChange, onDock, onShape, onSettings, onRemove, onClose }: {
  anchor: WidgetMenuAnchor;
  placement: string;
  shape: WidgetShape;
  onShape: (shape: WidgetShape) => void;
  onChange: (placement: WidgetPlacementOption) => void;
  onDock: () => void;
  onSettings: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const document = anchor.target.ownerDocument;
  const view = document.defaultView!;
  const menu = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  useLayoutEffect(() => {
    if (!present) return;
    const element = menu.current!;
    element.style.left = Math.max(8, Math.min(anchor.x, view.innerWidth - element.offsetWidth - 8)) + "px";
    element.style.top = Math.max(8, Math.min(anchor.y, view.innerHeight - element.offsetHeight - 8)) + "px";
    element.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(element)) onClose();
    };
    view.addEventListener("pointerdown", outside, true);
    view.addEventListener("resize", onClose);
    return () => {
      view.removeEventListener("pointerdown", outside, true);
      view.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose, present, view]);
  const restore = () => anchor.target.focus({ preventScroll: true });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "Escape":
      case "Tab":
        onClose();
        restore();
        if (event.key === "Escape") event.preventDefault();
        return;
      case "ArrowDown": next = (index + 1) % items.length; break;
      case "ArrowUp": next = (index + items.length - 1) % items.length; break;
      case "Enter":
      case " ":
        event.preventDefault();
        items[index]?.click();
        return;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[next].focus();
  };
  return createPortal(
    <PopoverSurface ref={menu} className={s.menu} role="menu" aria-label={t("widgets.placement")}
      data-native-overlay onKeyDown={onKeyDown} onContextMenu={event => event.preventDefault()}>
      <div role="group" aria-label={t("widgets.placement")}>
        <button type="button" role="menuitemradio" aria-checked={placement === 'workspace'}
          tabIndex={-1} className={s.item} onClick={() => {
            onClose();
            if (placement !== 'workspace') onDock();
          }}>
          {t('chatWindows.dockTool')}{placement === 'workspace' && <span aria-hidden="true">✓</span>}
        </button>
        {widgetPlacementOptions(window.electronAPI.platform).map(value => (
          <button key={value} type="button" role="menuitemradio" aria-checked={placement === value}
            tabIndex={-1} className={s.item} onClick={() => {
              onClose();
              if (value === placement || !["desktop", "taskbar", "tray"].includes(value)) restore();
              if (value !== placement) onChange(value);
            }}>
            {t("widgets.place." + value)}
            {placement === value && <span aria-hidden="true">✓</span>}
          </button>
        ))}
      </div>
      {placement !== "workspace" && <div role="group" aria-label={t("widgets.shape")}>
        <div className={s.separator} role="separator" />
        <div className={s.groupLabel} aria-hidden="true">{t("widgets.shape")}</div>
        {WIDGET_SHAPES.map(value => (
          <button key={value} type="button" role="menuitemradio" aria-checked={shape === value}
            tabIndex={-1} className={s.item} onClick={() => {
              onClose();
              restore();
              if (value !== shape) onShape(value);
            }}>
            {t("widgets.shapes." + value)}
            {shape === value && <span aria-hidden="true">✓</span>}
          </button>
        ))}
      </div>}
      <div className={s.separator} role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} className={s.item} onClick={() => {
        onClose();
        onSettings();
      }}>{t("widgets.configure")}</button>
      <div className={s.separator} role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} className={s.item} onClick={() => {
        onClose();
        onRemove();
      }}>{t("widgets.remove")}</button>
    </PopoverSurface>,
    document.body,
  );
}
