import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassPanel, Icon } from '@/common/components';
import type { SectorSearchModel } from '../hooks/useSectorSearch';

interface SectorSearchControlProps {
    search: SectorSearchModel;
    sectorName?: string;
    cellId: string;
}

export function SectorSearchControl({ search, sectorName, cellId }: SectorSearchControlProps) {
    const { t } = useTranslation();
    const listId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const activeOptionRef = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const nameCounts = new Map<string, number>();
    for (const match of search.matches)
        nameCounts.set(match.names.default, (nameCounts.get(match.names.default) ?? 0) + 1);
    const active = Math.min(activeIndex, Math.max(0, search.matches.length - 1));
    const expanded = open && search.isPlaceSearch;
    const canGo = Boolean(
        search.coordinates || (search.status === 'ready' && search.matches.length)
    );

    useEffect(() => {
        if (expanded) activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
    }, [active, expanded]);

    const clear = () => {
        search.setQuery('');
        setActiveIndex(0);
        setOpen(false);
        inputRef.current?.focus();
    };
    const go = () => {
        if (search.coordinates) search.goToCoordinates();
        else if (search.matches[active]) search.select(search.matches[active]);
        setOpen(false);
    };

    return (
        <div
            className="relative"
            data-testid="viewer-sector-search"
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }}
        >
            <GlassPanel className="flex h-[76px] flex-col gap-1.5">
                <div className="flex items-center justify-center gap-2">
                    {sectorName && (
                        <span className="text-sm font-medium text-neon-amber">{sectorName}</span>
                    )}
                    <span className="font-medium text-sm text-white/60">{cellId}</span>
                </div>
                <div className="flex gap-2">
                    <div className="relative w-[clamp(10rem,calc(100vw-10rem),12rem)]">
                        <input
                            ref={inputRef}
                            type="text"
                            role="combobox"
                            autoComplete="off"
                            aria-label={t('search.sectorSearchLabel')}
                            aria-autocomplete="list"
                            aria-expanded={expanded}
                            aria-controls={expanded ? listId : undefined}
                            aria-activedescendant={
                                expanded && search.matches.length
                                    ? `${listId}-${active}`
                                    : undefined
                            }
                            value={search.query}
                            placeholder={t('search.sectorPlaceholder')}
                            onFocus={() => setOpen(true)}
                            onChange={(event) => {
                                search.setQuery(event.target.value);
                                setActiveIndex(0);
                                setOpen(true);
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    clear();
                                }
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    if (canGo) go();
                                }
                                if (
                                    (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
                                    search.isPlaceSearch
                                ) {
                                    event.preventDefault();
                                    setOpen(true);
                                    const direction = event.key === 'ArrowDown' ? 1 : -1;
                                    setActiveIndex((current) =>
                                        Math.max(
                                            0,
                                            Math.min(search.matches.length - 1, current + direction)
                                        )
                                    );
                                }
                            }}
                            className={`w-full rounded border border-white/20 bg-black/80 px-1.5 py-1.5 text-sm text-white placeholder-gray-500 sm:px-3 transition-colors focus:border-neon-cyan focus:outline-none focus:ring-1 focus:ring-neon-cyan/30 ${search.query ? 'pr-8 sm:pr-8' : ''}`}
                        />
                        {search.query && (
                            <button
                                type="button"
                                onClick={clear}
                                aria-label={t('search.clearSearch')}
                                className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded text-white/60 hover:text-white focus-visible:outline focus-visible:outline-neon-amber"
                            >
                                <Icon name="close" size={14} />
                            </button>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={go}
                        disabled={!canGo}
                        className="theme-coordinate-go rounded border border-neon-cyan bg-neon-cyan/20 px-3 py-1.5 text-sm font-medium text-neon-cyan transition-colors hover:bg-neon-cyan/40 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/5 disabled:text-white/30"
                    >
                        {t('search.go')}
                    </button>
                </div>
            </GlassPanel>
            {expanded && (
                <div
                    className="absolute inset-x-0 bottom-full mb-2 overflow-hidden rounded-lg border border-white/20 bg-black/95 text-white shadow-lg"
                    data-testid="viewer-search-results"
                >
                    <div role="status" className="px-3 py-2 text-xs text-white/70">
                        {search.status === 'loading'
                            ? t('search.searching')
                            : search.status === 'error'
                              ? t('search.sectorSearchError')
                              : search.matches.length
                                ? t('search.sectorMatchCount', { count: search.matches.length })
                                : t('search.noSectorMatches')}
                    </div>
                    {search.status === 'error' && (
                        <button
                            type="button"
                            onClick={search.retry}
                            className="mx-3 mb-2 rounded px-2 py-1 text-sm text-neon-amber focus-visible:outline"
                        >
                            {t('search.retry')}
                        </button>
                    )}
                    <div
                        id={listId}
                        role="listbox"
                        aria-label={t('search.sectorSearchLabel')}
                        className="max-h-[min(40svh,240px)] overflow-y-auto overscroll-contain"
                    >
                        {search.matches.map((candidate, index) => (
                            <button
                                key={candidate.id}
                                id={`${listId}-${index}`}
                                ref={index === active ? activeOptionRef : undefined}
                                type="button"
                                role="option"
                                aria-selected={index === active}
                                onPointerDown={(event) => event.preventDefault()}
                                onClick={() => {
                                    search.select(candidate);
                                    inputRef.current?.focus();
                                    setOpen(false);
                                }}
                                className={`block w-full px-3 py-2 text-left text-sm hover:bg-white/10 focus-visible:outline focus-visible:outline-neon-amber ${index === active ? 'bg-white/10 text-neon-amber' : ''}`}
                            >
                                <span className="block">{candidate.names.default}</span>
                                {(nameCounts.get(candidate.names.default) ?? 0) > 1 && (
                                    <span className="block text-xs text-white/50">
                                        {candidate.position.map(Math.round).join(', ')}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
