import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useId, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { PopoverSurface } from './PopoverSurface';
import s from './Select.module.scss';

/** Ограниченный набор цветов бейджа — каждый берётся из CSS-переменной. */
export type BadgeColor = 'success' | 'error' | 'info' | 'warning';

/** Бейдж для option: если нет icon — рисуется текст в квадратных скобках. */
export type SelectBadge = {
  /** Текст бейджа (для title, а при отсутствии icon — для отображения в [скобках]) */
  text: string;
  /** Цвет. По умолчанию 'success' */
  color?: BadgeColor;
  /** Кастомная иконка. Если не передана — рисуется [text] */
  icon?: ReactNode;
};

/** Optional model meta shown as a compact row under the hint. */
export type SelectOptionMeta = {
  /** Intelligence level 1..3 — rendered as filled squares scale. */
  intel?: 1 | 2 | 3;
  /** Measured generation speed (tokens/sec) — rendered as an exact number. */
  speedTps?: number;
  /** Speed level 1..3 — rendered as squares (used when token display is off). */
  speed?: 1 | 2 | 3;
  /** Price tier 1..3 — rendered as $ / $$ / $$$. */
  price?: 1 | 2 | 3;
};

export type SelectOption = {
  group?: string;
  value: string;
  label: string;
  hint?: string;
  searchText?: string;
  badge?: SelectBadge;
  meta?: SelectOptionMeta;
  disabled?: boolean;
};

export type SelectProps = {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  displayLabel?: string;
  disabled?: boolean;
  searchable?: boolean;
  maxVisibleItems?: number;
  inline?: boolean;
  floating?: boolean;
  floatingMinWidth?: number;
  compact?: boolean;
  className?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
};

type SelectControlProps = SelectProps & {
  translate?: (key: string) => string;
};

const defaultStrings: Record<string, string> = {
  'common.selectPlaceholder': 'Select…',
  'common.searchPlaceholder': 'Search…',
  'common.nothingFound': 'Nothing found',
  'chat.model.meta.intel.label': 'Intelligence',
  'chat.model.meta.speed.label': 'Speed',
  'chat.model.meta.price.label': 'Price',
  'chat.model.meta.intel.low': 'Low',
  'chat.model.meta.intel.mid': 'Medium',
  'chat.model.meta.intel.high': 'High',
  'chat.model.meta.speed.low': 'Low',
  'chat.model.meta.speed.mid': 'Medium',
  'chat.model.meta.speed.high': 'High',
  'chat.model.meta.price.low': 'Low',
  'chat.model.meta.price.mid': 'Medium',
  'chat.model.meta.price.high': 'High',
};

export function Select(props: SelectProps) {
  const { t } = useTranslation();
  return <SelectControl {...props} translate={t} />;
}

/** Shared control for the native app and the independently mounted widget SDK. */
export function SelectControl({
  options,
  value,
  onChange,
  placeholder,
  ariaLabel,
  displayLabel,
  disabled = false,
  searchable = false,
  maxVisibleItems = 8,
  inline = false,
  floating = false,
  floatingMinWidth,
  compact = false,
  className,
  searchPlaceholder,
  emptyMessage,
  translate: t = key => defaultStrings[key] ?? key,
}: SelectControlProps) {
  const resolvedPlaceholder = placeholder ?? t('common.selectPlaceholder');
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const valueId = useId();
  const openDirection = useRef<'first' | 'last'>('first');

  const filtered = useMemo(() => {
    if (!searchable) return options;
    const q = search.toLowerCase().trim();
    if (!q) return options;
    return options.filter(
      (o) => [o.label,o.hint,o.searchText].some(text => text?.toLocaleLowerCase().includes(q))
    );
  }, [search, options, searchable]);

  const selectedOption = useMemo(() => {
    return options.find((o) => o.value === value) ?? null;
  }, [value, options]);

  const selectedLabel = selectedOption ? selectedOption.label : resolvedPlaceholder;

  const Dropdown = inline ? 'div' : PopoverSurface;
  const useTopLayer = floating && !inline && typeof HTMLElement.prototype.showPopover === 'function';
  const close = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    setSearch('');
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen || !rootRef.current || !dropdownRef.current) return;
    const root = rootRef.current;
    const dropdown = dropdownRef.current;
    const viewport = root.ownerDocument.defaultView;
    if (useTopLayer && viewport) {
      // Render outside clipping while keeping the menu in the same ShadowRoot and theme.
      dropdown.setAttribute('popover', 'manual');
      // A quick reopen may reuse the still-visible top-layer element.
      if (!dropdown.matches(':popover-open')) dropdown.showPopover();
      dropdown.style.cssText = '';

      const anchor = root.getBoundingClientRect();
      const gap = 4;
      const margin = 8;
      const spaceBelow = viewport.innerHeight - anchor.bottom - gap - margin;
      const spaceAbove = anchor.top - gap - margin;
      const width = Math.min(Math.max(0, viewport.innerWidth - 2 * margin), Math.max(anchor.width, floatingMinWidth ?? 176));
      const start = floatingMinWidth ? anchor.right - width : anchor.left;
      const left = Math.max(margin, Math.min(start, viewport.innerWidth - margin - width));

      dropdown.style.left = left + 'px';
      dropdown.style.width = width + 'px';
      const openAbove = dropdown.offsetHeight > spaceBelow && spaceAbove > spaceBelow;
      if (openAbove) {
        dropdown.style.transformOrigin = 'bottom center';
        dropdown.style.setProperty('--menu-offset', '3px');
        dropdown.style.bottom = viewport.innerHeight - anchor.top + gap + 'px';
      } else {
        dropdown.style.top = anchor.bottom + gap + 'px';
      }
      dropdown.style.maxHeight = Math.max(0, openAbove ? spaceAbove : spaceBelow) + 'px';
    } else if (dropdown.hasAttribute('popover')) {
      dropdown.removeAttribute('popover');
      dropdown.style.cssText = '';
    }

    const enabled = Array.from(dropdown.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const selected = enabled.find(button => button.getAttribute('aria-selected') === 'true');
    const first = openDirection.current === 'last' ? enabled[enabled.length - 1] : enabled[0];
    (searchRef.current ?? selected ?? first)?.focus({ preventScroll: true });
  }, [isOpen, useTopLayer, floatingMinWidth]);

  useEffect(() => {
    const root = rootRef.current;
    if (!isOpen || !root) return;
    const owner = root.ownerDocument;
    const viewport = owner.defaultView;
    const outside = (event: Event) => {
      if (!event.composedPath().includes(root)) close();
    };
    const scroll = (event: Event) => {
      const dropdown = dropdownRef.current;
      if (dropdown && !event.composedPath().includes(dropdown)) close();
    };
    const onResize = () => close();
    owner.addEventListener('pointerdown', outside, true);
    owner.addEventListener('focusin', outside, true);
    if (useTopLayer) {
      viewport?.addEventListener('scroll', scroll, true);
      viewport?.addEventListener('resize', onResize);
    }
    return () => {
      owner.removeEventListener('pointerdown', outside, true);
      owner.removeEventListener('focusin', outside, true);
      viewport?.removeEventListener('scroll', scroll, true);
      viewport?.removeEventListener('resize', onResize);
    };
  }, [close, isOpen, useTopLayer]);

  const handleKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Enter in a filter field must never submit the surrounding form.
    if (event.key === 'Enter' && event.target === searchRef.current && searchRef.current?.form) {
      event.preventDefault();
      if (disabled || event.nativeEvent.isComposing || !search.trim()) return;
      const match = filtered.find(o => !o.disabled && o.value === search.trim()) ?? filtered.find(o => !o.disabled);
      if (match) handleSelect(match);
      return;
    }
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
      if (event.target === triggerRef.current) {
        event.preventDefault();
        if (isOpen) close();
        else {
          openDirection.current = 'first';
          setIsOpen(true);
        }
        return;
      }
      const target = event.target;
      if (target instanceof HTMLButtonElement && target.getAttribute('role') === 'option') {
        event.preventDefault();
        const option = filtered.find(item => item.value === target.value);
        if (option) handleSelect(option);
        return;
      }
    }
    const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    const edge = event.key === 'Home' || event.key === 'End';
    const fromSearch = event.target === searchRef.current;
    if (disabled || (!arrow && (!edge || fromSearch))) return;

    if (!inline && !isOpen) {
      if (!arrow) return;
      event.preventDefault();
      openDirection.current = event.key === 'ArrowUp' ? 'last' : 'first';
      setIsOpen(true);
      return;
    }

    const buttons = Array.from(dropdownRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (!buttons.length) return;
    const current = buttons.findIndex(button => button === event.target);
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'ArrowDown') next = (current + 1) % buttons.length;
    else if (current < 0) next = buttons.length - 1;
    else if (current === 0 && searchRef.current) {
      event.preventDefault();
      searchRef.current.focus();
      return;
    } else next = (current + buttons.length - 1) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  };

  const handleSelect = (option: SelectOption) => {
    if (option.disabled) return;
    close(!inline);
    onChange(option.value);
  };

  const renderBadge = (badge: SelectBadge) => {
    const colorVar = badge.color ? `var(--color-${badge.color})` : 'var(--color-success)';
    return (
      <span
        className={s.badge}
        style={{ color: colorVar }}
        title={badge.text}
      >
        {badge.icon ?? `[${badge.text}]`}
      </span>
    );
  };

  const INTEL_LABELS = ['chat.model.meta.intel.low', 'chat.model.meta.intel.mid', 'chat.model.meta.intel.high'];
  const SPEED_LABELS = ['chat.model.meta.speed.low', 'chat.model.meta.speed.mid', 'chat.model.meta.speed.high'];
  const PRICE_LABELS = ['chat.model.meta.price.low', 'chat.model.meta.price.mid', 'chat.model.meta.price.high'];

  const renderIntel = (level: 1 | 2 | 3) => (
    <span className={s.metaItem} title={t('chat.model.meta.intel.label') + ': ' + t(INTEL_LABELS[level - 1])}>
      <span className={s.metaLabel}>{t('chat.model.meta.intel.label')}</span>
      <span className={s.metaScale}>
        {[1, 2, 3].map(i => (
          <span key={i} className={`${s.metaSquare} ${i <= level ? s.metaSquareFilled : ''}`} />
        ))}
      </span>
    </span>
  );

  // Exact number — shown when token display is enabled.
  const renderSpeedTps = (tps: number) => (
    <span className={s.metaItem} title={t('chat.model.meta.speed.label') + ': ~' + Math.round(tps) + ' t/s'}>
      <span className={s.metaLabel}>{t('chat.model.meta.speed.label')}</span>
      <span className={s.metaValue}>{Math.round(tps)} t/s</span>
    </span>
  );

  // Discrete scale — shown when token display is disabled (no exact numbers).
  const renderSpeedScale = (level: 1 | 2 | 3) => (
    <span className={s.metaItem} title={t('chat.model.meta.speed.label') + ': ' + t(SPEED_LABELS[level - 1])}>
      <span className={s.metaLabel}>{t('chat.model.meta.speed.label')}</span>
      <span className={s.metaScale}>
        {[1, 2, 3].map(i => (
          <span key={i} className={`${s.metaSquare} ${i <= level ? s.metaSquareFilled : ''}`} />
        ))}
      </span>
    </span>
  );

  const renderPrice = (tier: 1 | 2 | 3) => (
    <span className={s.metaItem} title={t('chat.model.meta.price.label') + ': ' + t(PRICE_LABELS[tier - 1])}>
      <span className={s.metaLabel}>{t('chat.model.meta.price.label')}</span>
      <span className={s.metaDollars}>{'$'.repeat(tier)}</span>
    </span>
  );

  const renderMeta = (meta: SelectOptionMeta) => {
    const hasAny = meta.intel !== undefined || meta.speedTps !== undefined || meta.speed !== undefined || meta.price !== undefined;
    if (!hasAny) return null;
    return (
      <span className={s.metaRow}>
        {meta.intel !== undefined && renderIntel(meta.intel)}
        {meta.speedTps !== undefined && renderSpeedTps(meta.speedTps)}
        {meta.speed !== undefined && renderSpeedScale(meta.speed)}
        {meta.price !== undefined && renderPrice(meta.price)}
      </span>
    );
  };

  return (
    <div className={[s.root, inline && s.inline, compact && s.compact, className].filter(Boolean).join(' ')}
      ref={rootRef} onKeyDown={handleKeys}>
      {!inline && <button
        ref={triggerRef}
        aria-label={ariaLabel}
        aria-describedby={ariaLabel ? valueId : undefined}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? optionsId : undefined}
        className={s.trigger}
        onClick={() => {
          if (isOpen) close();
          else {
            openDirection.current = 'first';
            setIsOpen(true);
          }
        }}
        disabled={disabled}
        type="button"
      >
        {selectedOption || displayLabel ? (
          <span id={valueId} className={s.triggerContent}>
            {displayLabel ?? selectedLabel}
          </span>
        ) : (
          <span id={valueId} className={s.triggerPlaceholder}>{resolvedPlaceholder}</span>
        )}
        <span className={`${s.triggerArrow} ${isOpen ? s.triggerArrowOpen : ''}`}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>
      </button>}

      <AnimatePresence>{(inline || isOpen) && (
        <Dropdown
          ref={dropdownRef}
          className={useTopLayer ? s.dropdown + ' ' + s.floatingDropdown : s.dropdown}
          data-native-overlay
        >
          {searchable && (
            <div className={s.searchWrap}>
              <input
                ref={searchRef}
                className={s.searchInput}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={searchPlaceholder ?? t('common.searchPlaceholder')}
                placeholder={searchPlaceholder ?? t('common.searchPlaceholder')}
              />
            </div>
          )}
          <div id={optionsId} role="listbox" aria-label={ariaLabel ?? selectedLabel} className={s.list} style={{ maxHeight: `${maxVisibleItems * 44}px` }}>
            {filtered.map((opt, index) => (
              <React.Fragment key={opt.value}>
                {opt.group && opt.group !== filtered[index - 1]?.group && (
                  <div className={s.optionGroup} aria-hidden="true">{opt.group}</div>
                )}
                <button
                  aria-label={opt.group ? opt.group + ' · ' + opt.label : undefined}
                  value={opt.value}
                  className={`${s.option} ${opt.value === value ? s.optionActive : ''}`}
                  onClick={() => handleSelect(opt)}
                  disabled={opt.disabled}
                  role="option"
                  aria-selected={opt.value === value}
                  tabIndex={inline ? undefined : -1}
                  type="button"
                >
                  <div className={s.optionMain}>
                    <span className={s.optionLabel}>{opt.label}</span>
                    {opt.badge && renderBadge(opt.badge)}
                  </div>
                  {opt.hint && <span className={s.optionHint}>{opt.hint}</span>}
                  {opt.meta && renderMeta(opt.meta)}
                </button>
              </React.Fragment>
            ))}

            {filtered.length === 0 && (
              <div className={s.emptyState}>{emptyMessage ?? t('common.nothingFound')}</div>
            )}
          </div>
        </Dropdown>
      )}</AnimatePresence>
    </div>
  );
}
