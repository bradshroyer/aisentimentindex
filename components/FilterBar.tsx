"use client";

import { useState, useRef, useEffect, useCallback, useMemo, useId } from "react";

interface FilterBarProps {
  sources: string[];
  selectedSource: string;
  onSourceChange: (source: string) => void;
  ranges: readonly { label: string; days: number }[];
  selectedRange: number;
  onRangeChange: (days: number) => void;
}

export function FilterBar({
  sources,
  selectedSource,
  onSourceChange,
  ranges,
  selectedRange,
  onRangeChange,
}: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [focusIndex, setFocusIndex] = useState(-1);

  const allOptions = useMemo(() => ["All", ...sources], [sources]);
  const id = useId();
  const optionId = (i: number) => `${id}-opt-${i}`;

  // Close on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Reset focus index when opening. Track prev open in state so we can
  // adjust focusIndex during render (cheaper than an effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      const idx = allOptions.indexOf(selectedSource);
      setFocusIndex(idx >= 0 ? idx : 0);
    }
  }

  // Scroll focused item into view
  useEffect(() => {
    if (open && listRef.current && focusIndex >= 0) {
      const items = listRef.current.querySelectorAll("[role='option']");
      items[focusIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [focusIndex, open]);

  const selectOption = useCallback((value: string) => {
    onSourceChange(value);
    setOpen(false);
  }, [onSourceChange]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    switch (e.key) {
      case "Enter":
      case " ":
        e.preventDefault();
        if (open && focusIndex >= 0) {
          selectOption(allOptions[focusIndex]);
        } else {
          setOpen(true);
        }
        break;
      case "ArrowDown":
        e.preventDefault();
        if (!open) {
          setOpen(true);
        } else {
          setFocusIndex((i) => Math.min(i + 1, allOptions.length - 1));
        }
        break;
      case "ArrowUp":
        e.preventDefault();
        if (open) {
          setFocusIndex((i) => Math.max(i - 1, 0));
        }
        break;
      case "Escape":
        e.preventDefault();
        setOpen(false);
        break;
    }
  }, [open, focusIndex, allOptions, selectOption]);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex items-center gap-2">
        <span id={`${id}-label`} className="text-xs text-text-tertiary font-mono uppercase tracking-widest">
          Source
        </span>
        <div
          ref={ref}
          className="relative"
          onBlur={(e) => {
            // Tabbing (or clicking) out of the control closes the list.
            if (!ref.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
          }}
        >
          <button
            type="button"
            onClick={() => setOpen(!open)}
            onKeyDown={handleKeyDown}
            aria-expanded={open}
            aria-haspopup="listbox"
            aria-controls={open ? `${id}-list` : undefined}
            aria-labelledby={`${id}-label ${id}-value`}
            aria-activedescendant={open && focusIndex >= 0 ? optionId(focusIndex) : undefined}
            className="flex items-center gap-2 px-3 py-1.5 border border-border rounded-lg text-xs font-mono
                       bg-card text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent
                       focus:border-accent cursor-pointer min-w-[140px]"
          >
            <span id={`${id}-value`} className="flex-1 text-left">
              {selectedSource === "All" ? "All Sources" : selectedSource}
            </span>
            <svg
              aria-hidden="true"
              className={`w-3 h-3 text-text-tertiary transition-transform ${open ? "rotate-180" : ""}`}
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M2 4l4 4 4-4" />
            </svg>
          </button>
          {open && (
            <div
              ref={listRef}
              id={`${id}-list`}
              role="listbox"
              // Scrollable, so Chrome would otherwise give it a tab stop;
              // focus stays on the trigger (aria-activedescendant).
              tabIndex={-1}
              // Keep focus on the trigger while an option is pressed: Safari
              // and Firefox don't focus buttons on mousedown, so the blur
              // handler would otherwise close the list before the click.
              onMouseDown={(e) => e.preventDefault()}
              aria-labelledby={`${id}-label`}
              className="absolute z-50 mt-1 w-56 max-h-64 overflow-y-auto bg-white dark:bg-[#1C1917] border border-border
                         rounded-lg shadow-lg py-1"
            >
              {allOptions.map((s, i) => (
                <button
                  key={s}
                  id={optionId(i)}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={selectedSource === s}
                  onClick={() => selectOption(s)}
                  className={`w-full text-left px-3 py-1.5 text-xs font-mono cursor-pointer transition-colors
                    ${selectedSource === s
                      ? "bg-accent/10 text-accent"
                      : i === focusIndex
                        ? "bg-surface-alt text-text-primary"
                        : "text-text-primary hover:bg-surface-alt"}
                    ${i === focusIndex ? "ring-1 ring-inset ring-accent" : ""}`}
                >
                  {s === "All" ? "All Sources" : s}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex gap-1 sm:ml-auto bg-surface-alt/50 rounded-lg p-1">
        {ranges.map((r) => (
          <button
            key={r.label}
            type="button"
            onClick={() => onRangeChange(r.days)}
            aria-pressed={selectedRange === r.days}
            className={`px-3 py-1 rounded-md text-xs font-mono transition-colors cursor-pointer btn-glow
              ${
                selectedRange === r.days
                  ? "bg-accent text-on-accent"
                  : "text-text-secondary hover:text-accent"
              }`}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}
