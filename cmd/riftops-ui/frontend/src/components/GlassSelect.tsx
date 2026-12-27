import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface GlassSelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  description?: string;
  group?: string;
  accentColor?: string;
  meter?: number;
  spanFull?: boolean;
  disabled?: boolean;
}

export interface GlassSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: GlassSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  menuTitle?: string;
  prefix?: string;
  layout?: 'list' | 'grid';
  columns?: 2 | 3;
  active?: boolean;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  variant?: 'toolbar' | 'field';
  className?: string;
  menuClassName?: string;
  minMenuWidth?: number;
}

interface MenuPosition {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
  openUpward: boolean;
}

export default function GlassSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  menuTitle,
  prefix,
  layout = 'list',
  columns = 2,
  active = false,
  disabled = false,
  searchable,
  searchPlaceholder = 'Filter options…',
  variant = 'toolbar',
  className = '',
  menuClassName = '',
  minMenuWidth,
}: GlassSelectProps) {
  const generatedId = useId();
  const listboxId = `${generatedId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);

  const isSearchable = searchable ?? options.length >= 10;
  const resolvedMinMenuWidth = minMenuWidth ?? (layout === 'grid' ? (columns === 3 ? 370 : 304) : 236);
  const headerLabel = menuTitle || ariaLabel || placeholder;
  const showFooter = isSearchable || layout === 'grid';

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const visibleOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)) ||
        (opt.group && opt.group.toLowerCase().includes(q)) ||
        (opt.badge !== undefined && String(opt.badge).toLowerCase().includes(q)),
    );
  }, [options, query]);

  const computePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetWidth = Math.min(Math.max(rect.width, resolvedMinMenuWidth), vw - 16);
    const left = Math.max(8, Math.min(rect.left, vw - targetWidth - 8));

    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUpward = spaceBelow < 250 && spaceAbove > spaceBelow;
    const chromeHeight = 36 + (isSearchable ? 48 : 0) + (showFooter ? 32 : 0) + 12;
    const rawSpace = (openUpward ? spaceAbove : spaceBelow) - chromeHeight;
    const maxHeight = Math.max(150, Math.min(430, rawSpace));

    setMenuPos({
      top: openUpward ? rect.top - 7 : rect.bottom + 7,
      left,
      minWidth: targetWidth,
      maxHeight,
      openUpward,
    });
  }, [resolvedMinMenuWidth, isSearchable, showFooter]);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    const selectedIdx = visibleOptions.findIndex((opt) => opt.value === value && !opt.disabled);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, computePosition, value, visibleOptions]);

  useEffect(() => {
    if (!open) return;
    const onViewportChange = () => computePosition();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setQuery('');
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);

    if (isSearchable) {
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }

    return () => {
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, computePosition, isSearchable]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const closeMenu = () => {
    setOpen(false);
    setQuery('');
  };

  const commitOption = (option: GlassSelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    closeMenu();
    triggerRef.current?.focus();
  };

  const moveFocus = (delta: number) => {
    if (visibleOptions.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < visibleOptions.length; i += 1) {
      next = (next + delta + visibleOptions.length) % visibleOptions.length;
      if (!visibleOptions[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        moveFocus(event.key === 'ArrowDown' ? 1 : -1);
      }
    } else if (layout === 'grid' && open && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      moveFocus(event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (!open) {
        event.preventDefault();
        setOpen(true);
      } else if (visibleOptions[activeIndex]) {
        event.preventDefault();
        commitOption(visibleOptions[activeIndex]);
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setActiveIndex(Math.max(0, visibleOptions.length - 1));
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(layout === 'grid' ? columns : 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(layout === 'grid' ? -columns : -1);
    } else if (layout === 'grid' && event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocus(1);
    } else if (layout === 'grid' && event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocus(-1);
    } else if (event.key === 'Enter') {
      const targetOption = visibleOptions[activeIndex];
      if (targetOption) {
        event.preventDefault();
        commitOption(targetOption);
      }
    } else if (event.key === 'Tab') {
      closeMenu();
    }
  };

  const hasGroups = useMemo(() => visibleOptions.some((opt) => Boolean(opt.group)), [visibleOptions]);

  const sections = useMemo(() => {
    if (!hasGroups) return [{ group: '', items: visibleOptions.map((opt, idx) => ({ opt, idx })) }];
    const grouped: Array<{ group: string; items: Array<{ opt: GlassSelectOption; idx: number }> }> = [];
    for (let i = 0; i < visibleOptions.length; i += 1) {
      const opt = visibleOptions[i];
      const g = opt.group || '';
      const last = grouped[grouped.length - 1];
      if (!last || last.group !== g) {
        grouped.push({ group: g, items: [{ opt, idx: i }] });
      } else {
        last.items.push({ opt, idx: i });
      }
    }
    return grouped;
  }, [hasGroups, visibleOptions]);

  const isTriggerActive = active || (selectedOption?.accentColor !== undefined && selectedOption.value !== 'all' && selectedOption.value !== '');

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => {
          if (!disabled) {
            if (open) closeMenu();
            else setOpen(true);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`ro-glass-select__trigger ro-glass-select__trigger--${variant} ${
          open ? 'is-open' : ''
        } ${isTriggerActive ? 'is-filtered' : ''} ${className}`.trim()}
      >
        <span className="ro-glass-select__value">
          {selectedOption?.icon && (
            <span
              className="ro-glass-select__trigger-icon"
              aria-hidden="true"
              style={
                selectedOption.accentColor
                  ? {
                      borderColor: `${selectedOption.accentColor}55`,
                      background: `${selectedOption.accentColor}1c`,
                    }
                  : undefined
              }
            >
              {selectedOption.icon}
            </span>
          )}
          <span className="ro-glass-select__trigger-text">
            {prefix && <span className="ro-glass-select__prefix">{prefix}</span>}
            <span className="ro-glass-select__label">
              {selectedOption ? selectedOption.label : placeholder}
            </span>
          </span>
          {selectedOption?.badge !== undefined && selectedOption.badge !== '' && (
            <span className="ro-glass-select__trigger-badge">{selectedOption.badge}</span>
          )}
        </span>
        <span className="ro-glass-select__chevron" aria-hidden="true">
          <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel || placeholder}
            onKeyDown={handleMenuKeyDown}
            className={`ro-glass-select__menu ${menuPos.openUpward ? 'is-upward' : ''} ${menuClassName}`.trim()}
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              minWidth: menuPos.minWidth,
              maxWidth: 'min(480px, calc(100vw - 16px))',
              transform: menuPos.openUpward ? 'translateY(-100%)' : undefined,
              zIndex: 140,
            }}
          >
            <div className="ro-glass-select__header">
              <span className="ro-glass-select__header-title">{headerLabel}</span>
              <span className="ro-glass-select__header-count">
                {query.trim() ? `${visibleOptions.length}/${options.length}` : `${options.length}`}
              </span>
            </div>

            {isSearchable && (
              <div className="ro-glass-select__search">
                <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setActiveIndex(0);
                      searchRef.current?.focus();
                    }}
                    aria-label="Clear filter"
                    className="ro-glass-select__search-clear"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <div className="ro-glass-select__list" style={{ maxHeight: menuPos.maxHeight }}>
              {visibleOptions.length === 0 ? (
                <div className="ro-glass-select__empty">No matching options</div>
              ) : (
                sections.map((section, sIdx) => (
                  <div key={`${section.group}-${sIdx}`} className="ro-glass-select__section">
                    {section.group && <div className="ro-glass-select__group">{section.group}</div>}
                    <div
                      className={layout === 'grid' ? 'ro-glass-select__grid' : 'ro-glass-select__stack'}
                      style={
                        layout === 'grid'
                          ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
                          : undefined
                      }
                    >
                      {section.items.map(({ opt, idx }, itemIdx) => {
                        const isSelected = opt.value === value;
                        const isActive = idx === activeIndex;
                        const isHeroReset =
                          Boolean(opt.spanFull) ||
                          (layout === 'grid' &&
                            sIdx === 0 &&
                            itemIdx === 0 &&
                            (opt.value === 'all' || opt.value === '') &&
                            section.items.length % columns === 1);
                        const meterPct =
                          opt.meter !== undefined
                            ? Math.max(0, Math.min(100, Math.round(opt.meter * 100)))
                            : null;

                        return (
                          <button
                            key={`${opt.value}-${idx}`}
                            ref={(el) => {
                              optionRefs.current[idx] = el;
                            }}
                            type="button"
                            role="option"
                            disabled={opt.disabled}
                            aria-selected={isSelected}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => commitOption(opt)}
                            className={`ro-glass-select__option ${
                              layout === 'grid' ? 'ro-glass-select__option--tile' : ''
                            } ${isHeroReset ? 'is-span-full' : ''} ${
                              isSelected ? 'is-selected' : ''
                            } ${isActive ? 'is-highlighted' : ''}`}
                          >
                            <div className="ro-glass-select__option-row">
                              <span className="ro-glass-select__option-lead">
                                {opt.icon && (
                                  <span
                                    className="ro-glass-select__option-well"
                                    aria-hidden="true"
                                    style={
                                      opt.accentColor
                                        ? {
                                            borderColor: `${opt.accentColor}48`,
                                            background: `${opt.accentColor}16`,
                                          }
                                        : undefined
                                    }
                                  >
                                    {opt.icon}
                                  </span>
                                )}
                                <span className="min-w-0 flex-1 text-left">
                                  <span className="ro-glass-select__option-label">{opt.label}</span>
                                  {opt.description && (
                                    <span className="ro-glass-select__option-desc">{opt.description}</span>
                                  )}
                                </span>
                              </span>
                              <span className="ro-glass-select__option-tail">
                                {opt.badge !== undefined && opt.badge !== '' && (
                                  <span className="ro-glass-select__badge">{opt.badge}</span>
                                )}
                                {isSelected && (
                                  <span className="ro-glass-select__check" aria-hidden="true">
                                    <Check className="w-3 h-3" />
                                  </span>
                                )}
                              </span>
                            </div>
                            {meterPct !== null && (
                              <span className="ro-glass-select__meter" aria-hidden="true">
                                <span
                                  className="ro-glass-select__meter-fill"
                                  style={{
                                    width: `${meterPct}%`,
                                    background: opt.accentColor || '#22d3ee',
                                  }}
                                />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {showFooter && (
              <div className="ro-glass-select__footer" aria-hidden="true">
                <span>{layout === 'grid' ? '←↑↓→ Navigate' : '↑↓ Navigate'}</span>
                <span>↵ Apply · Esc Close</span>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
