import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X, Check, ChevronDown } from 'lucide-react';

/**
 * SearchableSelect
 * Replaces native <select> dropdowns with an interactive search bar + filterable results list.
 *
 * Props:
 * - options: Array of items
 * - value: Selected item value (matched against getOptionValue(item))
 * - onChange: (value, item | null) => void
 * - getOptionValue: (item) => string | number (default: item => item.id)
 * - getOptionLabel: (item) => string (default: item => item.label)
 * - getOptionSublabel?: (item) => string
 * - getSearchText?: (item) => string (defaults to label + sublabel)
 * - placeholder?: string
 * - emptyMessage?: string
 * - disabled?: boolean
 * - required?: boolean
 * - id?: string
 * - className?: string
 */
const SearchableSelect = ({
    options = [],
    value = '',
    onChange,
    getOptionValue = (item) => item?.id ?? '',
    getOptionLabel = (item) => item?.label ?? '',
    getOptionSublabel,
    getSearchText,
    placeholder = 'Type to search...',
    emptyMessage = 'No matching results found',
    disabled = false,
    required = false,
    id,
    className = ''
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const containerRef = useRef(null);
    const inputRef = useRef(null);

    const selectedItem = useMemo(
        () => options.find((item) => String(getOptionValue(item)) === String(value)) || null,
        [options, value, getOptionValue]
    );

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) {
                setIsOpen(false);
                setQuery('');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filteredOptions = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return options;
        return options.filter((item) => {
            const searchable = getSearchText
                ? getSearchText(item)
                : `${getOptionLabel(item)} ${getOptionSublabel ? getOptionSublabel(item) : ''}`;
            return String(searchable || '').toLowerCase().includes(q);
        });
    }, [options, query, getSearchText, getOptionLabel, getOptionSublabel]);

    const handleSelect = (item) => {
        const val = getOptionValue(item);
        onChange?.(val, item);
        setIsOpen(false);
        setQuery('');
    };

    const handleClear = (e) => {
        e.stopPropagation();
        onChange?.('', null);
        setQuery('');
        setIsOpen(true);
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    return (
        <div ref={containerRef} className={`relative ${className}`}>
            {/* Hidden native input for HTML5 form required validation */}
            {required && (
                <input
                    tabIndex={-1}
                    aria-hidden="true"
                    value={value || ''}
                    onChange={() => {}}
                    required
                    className="sr-only"
                />
            )}

            <div
                onClick={() => {
                    if (disabled) return;
                    setIsOpen(true);
                    setTimeout(() => inputRef.current?.focus(), 0);
                }}
                className={`input-glass flex items-center gap-2.5 px-3.5 py-2.5 min-h-[44px] cursor-text transition-all ${
                    disabled ? 'opacity-50 cursor-not-allowed' : ''
                } ${isOpen ? 'border-amber-400/70 ring-2 ring-amber-400/20' : ''}`}
            >
                <Search size={15} className="text-slate-400 dark:text-slate-500 shrink-0" />

                {isOpen || !selectedItem ? (
                    <input
                        ref={inputRef}
                        id={id}
                        type="text"
                        disabled={disabled}
                        value={query}
                        onFocus={() => !disabled && setIsOpen(true)}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            if (!isOpen) setIsOpen(true);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                setIsOpen(false);
                                setQuery('');
                            } else if (e.key === 'Enter' && isOpen && filteredOptions.length === 1) {
                                e.preventDefault();
                                handleSelect(filteredOptions[0]);
                            }
                        }}
                        placeholder={selectedItem ? getOptionLabel(selectedItem) : placeholder}
                        className="w-full bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none font-medium"
                    />
                ) : (
                    <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {getOptionLabel(selectedItem)}
                        </span>
                        {getOptionSublabel && getOptionSublabel(selectedItem) && (
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0 hidden sm:inline">
                                {getOptionSublabel(selectedItem)}
                            </span>
                        )}
                    </div>
                )}

                {selectedItem && !disabled ? (
                    <button
                        type="button"
                        onClick={handleClear}
                        title="Clear selection"
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors shrink-0"
                    >
                        <X size={14} />
                    </button>
                ) : (
                    <ChevronDown
                        size={15}
                        className={`text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                )}
            </div>

            {isOpen && !disabled && (
                <div className="absolute z-50 mt-1.5 w-full max-h-64 overflow-y-auto rounded-xl bg-white dark:bg-[#12141c] border border-slate-200 dark:border-white/10 shadow-xl divide-y divide-slate-100 dark:divide-white/5">
                    {filteredOptions.length === 0 ? (
                        <div className="px-4 py-6 text-center text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {emptyMessage}
                        </div>
                    ) : (
                        filteredOptions.map((item) => {
                            const itemVal = getOptionValue(item);
                            const isSelected = String(itemVal) === String(value);
                            const sublabel = getOptionSublabel ? getOptionSublabel(item) : '';
                            return (
                                <button
                                    key={itemVal}
                                    type="button"
                                    onClick={() => handleSelect(item)}
                                    className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                                        isSelected
                                            ? 'bg-amber-400/10 text-amber-600 dark:text-primary'
                                            : 'hover:bg-slate-50 dark:hover:bg-white/5 text-slate-900 dark:text-white'
                                    }`}
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className="text-xs font-bold uppercase tracking-tight truncate">
                                            {getOptionLabel(item)}
                                        </div>
                                        {sublabel && (
                                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                                {sublabel}
                                            </div>
                                        )}
                                    </div>
                                    {isSelected && <Check size={14} className="shrink-0 text-amber-500 dark:text-primary" />}
                                </button>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
};

export default SearchableSelect;
