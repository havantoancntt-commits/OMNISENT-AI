import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CornerDownLeft,
  Globe,
  OctagonAlert,
  Radar,
  RotateCcw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { formatAssetPrice } from '../engine/symbolSearch';
import type { MarketTicker, MarketType } from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

export interface CommandPaletteViewItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  views: CommandPaletteViewItem[];
  activeView: string;
  tickers: MarketTicker[];
  selectedTicker: MarketTicker | null;
  onSelectView: (viewId: string) => void;
  onSelectMarket: (symbol: string, marketType: MarketType, exchange: string) => void;
  onSmartScan: () => void;
  onRunPipeline: () => void;
  onToggleLocale: () => void;
  onResetSession: () => void;
  onOpenEmergency: () => void;
}

interface PaletteEntry {
  key: string;
  group: 'actions' | 'views' | 'markets';
  label: string;
  sublabel?: string;
  searchText: string;
  rightText?: string;
  rightTone?: 'emerald' | 'rose' | 'cyan' | 'muted';
  icon: React.ComponentType<{ className?: string }>;
  onExecute: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  views,
  activeView,
  tickers,
  selectedTicker,
  onSelectView,
  onSelectMarket,
  onSmartScan,
  onRunPipeline,
  onToggleLocale,
  onResetSession,
  onOpenEmergency,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    const frameId = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();

    const actionItems: PaletteEntry[] = [
      {
        key: 'act-smart-scan',
        group: 'actions',
        label: t('cmdk.action.smartScan'),
        searchText: `${t('cmdk.action.smartScan')} scan market radar alpha`,
        icon: Radar,
        rightTone: 'cyan',
        onExecute: () => {
          onSmartScan();
          onClose();
        },
      },
      {
        key: 'act-run-ai',
        group: 'actions',
        label: t('cmdk.action.runAi'),
        sublabel: selectedTicker
          ? `${selectedTicker.symbol} · ${selectedTicker.exchange} · ${selectedTicker.marketType}`
          : undefined,
        searchText: `${t('cmdk.action.runAi')} ai pipeline robot 19`,
        icon: Sparkles,
        rightTone: 'cyan',
        onExecute: () => {
          onRunPipeline();
          onClose();
        },
      },
      {
        key: 'act-lang',
        group: 'actions',
        label: t('cmdk.action.toggleLang'),
        searchText: `${t('cmdk.action.toggleLang')} language english vietnamese`,
        icon: Globe,
        onExecute: () => {
          onToggleLocale();
          onClose();
        },
      },
      {
        key: 'act-reset',
        group: 'actions',
        label: t('cmdk.action.resetSession'),
        searchText: `${t('cmdk.action.resetSession')} reset paper zero 100k`,
        icon: RotateCcw,
        onExecute: () => {
          onResetSession();
          onClose();
        },
      },
      {
        key: 'act-emergency',
        group: 'actions',
        label: t('cmdk.action.emergencyStop'),
        searchText: `${t('cmdk.action.emergencyStop')} halt kill switch`,
        icon: OctagonAlert,
        rightTone: 'rose',
        onExecute: () => {
          onClose();
          onOpenEmergency();
        },
      },
    ];

    const viewItems: PaletteEntry[] = views.map((v) => ({
      key: `view-${v.id}`,
      group: 'views',
      label: v.label,
      rightText: activeView === v.id ? '●' : undefined,
      rightTone: activeView === v.id ? 'cyan' : 'muted',
      searchText: `${v.label} ${v.id}`,
      icon: v.icon,
      onExecute: () => {
        onSelectView(v.id);
        onClose();
      },
    }));

    const seenPairs = new Set<string>();
    const dedupedTickers: MarketTicker[] = [];
    for (const tk of tickers) {
      if (!(tk.lastPrice > 0)) continue;
      const pairKey = `${tk.symbol}|${tk.marketType}|${tk.exchange}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      dedupedTickers.push(tk);
    }

    const filteredMarkets = dedupedTickers
      .filter((tk) => {
        if (!q) return true;
        const hay = `${tk.symbol} ${tk.exchange} ${tk.marketType}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, q ? 12 : 8)
      .map<PaletteEntry>((tk) => {
        const up = tk.change24hPct >= 0;
        return {
          key: `mkt-${tk.symbol}-${tk.marketType}-${tk.exchange}`,
          group: 'markets',
          label: tk.symbol,
          sublabel: `${tk.exchange} · ${tk.marketType}`,
          searchText: `${tk.symbol} ${tk.exchange} ${tk.marketType}`,
          rightText: `${formatAssetPrice(tk.lastPrice)}  ${up ? '+' : ''}${tk.change24hPct.toFixed(2)}%`,
          rightTone: up ? 'emerald' : 'rose',
          icon: up ? TrendingUp : TrendingDown,
          onExecute: () => {
            onSelectMarket(tk.symbol, tk.marketType, tk.exchange);
            onClose();
          },
        };
      });

    const matches = (item: PaletteEntry) =>
      !q || item.searchText.toLowerCase().includes(q);

    return [
      ...actionItems.filter(matches),
      ...viewItems.filter(matches),
      ...filteredMarkets,
    ];
  }, [
    query,
    views,
    activeView,
    tickers,
    selectedTicker,
    onSelectView,
    onSelectMarket,
    onSmartScan,
    onRunPipeline,
    onToggleLocale,
    onResetSession,
    onOpenEmergency,
    onClose,
    t,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (entries.length > 0 ? (prev + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          entries.length > 0 ? (prev - 1 + entries.length) % entries.length : 0,
        );
      } else if (e.key === 'Enter' && entries[activeIndex]) {
        e.preventDefault();
        entries[activeIndex].onExecute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, entries, activeIndex, onClose]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-palette-idx="${activeIndex}"]`);
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  if (!open) return null;

  const grouped: Array<{
    group: PaletteEntry['group'];
    title: string;
    items: Array<{ entry: PaletteEntry; idx: number }>;
  }> = [];

  const order: Array<{ group: PaletteEntry['group']; title: string }> = [
    { group: 'markets', title: t('cmdk.group.markets') },
    { group: 'views', title: t('cmdk.group.views') },
    { group: 'actions', title: t('cmdk.group.actions') },
  ];

  for (const g of order) {
    const matched = entries
      .map((entry, idx) => ({ entry, idx }))
      .filter((x) => x.entry.group === g.group);
    if (matched.length > 0) {
      grouped.push({ group: g.group, title: g.title, items: matched });
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('cmdk.ariaLabel')}
      data-testid="command-palette-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-16 backdrop-blur-xs sm:pt-24"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0E1522] shadow-2xl">
        {/* Search Input Row */}
        <div className="flex items-center gap-3 border-b border-slate-800/90 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-cyan-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('cmdk.placeholder')}
            data-testid="command-palette-input"
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('app.error.dismiss')}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700/80 bg-[#070B12] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:text-slate-200"
          >
            ESC
          </button>
        </div>

        {/* Results List */}
        <div
          ref={listRef}
          className="max-h-[380px] overflow-y-auto px-2 py-2"
        >
          {grouped.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">{t('cmdk.empty')}</p>
          ) : (
            grouped.map((sec) => (
              <div key={sec.group} className="mb-2 last:mb-0">
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {sec.title}
                </p>
                <div className="space-y-0.5">
                  {sec.items.map(({ entry, idx }) => {
                    const Icon = entry.icon;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={entry.onExecute}
                        className={`flex min-h-[40px] w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                          isActive
                            ? 'bg-cyan-500/15 text-slate-50'
                            : 'text-slate-300 hover:bg-slate-800/45'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              isActive
                                ? 'text-cyan-300'
                                : entry.rightTone === 'emerald'
                                  ? 'text-emerald-400'
                                  : entry.rightTone === 'rose'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                            }`}
                          />
                          <span className="truncate font-medium">{entry.label}</span>
                          {entry.sublabel && (
                            <span className="truncate text-[11px] text-slate-400">
                              {entry.sublabel}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          {entry.rightText && (
                            <span
                              className={
                                entry.rightTone === 'emerald'
                                  ? 'text-emerald-400'
                                  : entry.rightTone === 'rose'
                                    ? 'text-rose-400'
                                    : entry.rightTone === 'cyan'
                                      ? 'text-cyan-300'
                                      : 'text-slate-400'
                              }
                            >
                              {entry.rightText}
                            </span>
                          )}
                          {isActive ? (
                            <CornerDownLeft className="h-3.5 w-3.5 text-cyan-400" />
                          ) : (
                            <ArrowRight className="h-3 w-3 text-slate-600" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Subtle Keyboard Legend Footer */}
        <div className="flex items-center justify-between border-t border-slate-800/80 bg-[#0A101B] px-4 py-2 text-[10px] text-slate-500">
          <div className="flex items-center gap-4 font-mono">
            <span>{t('cmdk.hint.navigate')}</span>
            <span>{t('cmdk.hint.select')}</span>
            <span>{t('cmdk.hint.close')}</span>
          </div>
          <span className="font-mono text-slate-400">OMNISENT AI</span>
        </div>
      </div>
    </div>
  );
};
