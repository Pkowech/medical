'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { FaSearch } from 'react-icons/fa';
import { AiOutlineLoading3Quarters } from 'react-icons/ai';
import { useSearch } from '@/features/search/hooks/useSearch';
import { searchHistoryService } from '@/features/search/services/searchHistoryService';
import { isRetryableError, matchesKeyboardShortcut } from '@/features/search/utils/searchUtils';
import { SEARCH_CONFIG } from '@/features/search/config/searchConfig';
import { Clock, RotateCcw, AlertCircle } from 'lucide-react';
import { getSearchResultHref } from '@/features/search/utils/searchRoutes';
import { useAuthStore } from '@/features/auth/store/useAuthStore';

export default function SearchBar() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const submittedQueryRef = useRef<string | null>(null);
  const recordedQueryRef = useRef<string | null>(null);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const { results, loading, search, clearSearch, error, retry } = useSearch();
  const isRetryable = error && isRetryableError(error.code);
  const recentSearches = searchHistoryService.getRecentSearches(userId, 5);

  // Keyboard shortcut to focus
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (matchesKeyboardShortcut(e, SEARCH_CONFIG.KEYBOARD_SHORTCUTS.OPEN_SEARCH)) {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Debounce search effect
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query.trim().length >= 2) {
        submittedQueryRef.current = query;
        void search(query);
      } else {
        submittedQueryRef.current = null;
        clearSearch();
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [query, search, clearSearch]);

  useEffect(() => {
    if (
      userId &&
      !loading &&
      !error &&
      submittedQueryRef.current === query &&
      recordedQueryRef.current !== query
    ) {
      searchHistoryService.addToHistory(userId, query, 'all', results.length);
      recordedQueryRef.current = query;
    }
  }, [error, loading, query, results.length, userId]);

  useEffect(() => {
    submittedQueryRef.current = null;
    recordedQueryRef.current = null;
    setQuery('');
    setIsOpen(false);
    clearSearch();
  }, [clearSearch, userId]);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    setIsOpen(true);
  };

  const handleSelectFromHistory = (historyQuery: string) => {
    setQuery(historyQuery);
    search(historyQuery);
    setIsOpen(false);
  };

  const getBadgeColor = (type: string) => {
    switch (type) {
      case 'course': return 'bg-blue-100 text-blue-700';
      case 'quiz': return 'bg-purple-100 text-purple-700';
      case 'material': return 'bg-orange-100 text-orange-700';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  return (
    <div className="relative w-full max-w-2xl" ref={dropdownRef}>
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(true)}
          maxLength={SEARCH_CONFIG.MAX_QUERY_LENGTH}
          placeholder="Search by course name, subject, or year... (Cmd+K)"
          className="min-h-11 w-full rounded-lg border border-border bg-card px-4 py-3 pl-12 shadow-sm transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
        />
        <div className="absolute left-4 top-1/2 transform -translate-y-1/2">
          {loading ? (
            <AiOutlineLoading3Quarters className="animate-spin text-blue-500 h-4 w-4" />
          ) : (
            <FaSearch className="text-muted-foreground h-4 w-4" />
          )}
        </div>
      </div>

      {isOpen && (
        <div className="absolute mt-2 w-full max-h-[min(24rem,60vh)] overscroll-contain overflow-y-auto rounded-xl border border-border bg-card py-2 shadow-2xl z-50">
          {/* Search History Section */}
          {!query && recentSearches.length > 0 && (
            <>
              <div className="px-4 py-2 bg-background border-b border-border sticky top-0 flex items-center gap-2">
                <Clock className="h-3 w-3 text-muted-foreground" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Recent Searches</span>
              </div>
              {recentSearches.map((item) => (
                <button
                  key={item.query}
                  onClick={() => handleSelectFromHistory(item.query)}
                  className="min-h-11 w-full px-4 py-3 text-left hover:bg-blue-50 flex items-center justify-between group transition-colors border-b border-border last:border-0 text-sm text-muted-foreground"
                >
                  <span>{item.query}</span>
                  {item.resultCount !== undefined && (
                    <span className="text-xs text-muted-foreground">{item.resultCount} results</span>
                  )}
                </button>
              ))}
              <div className="h-1 bg-muted" />
            </>
          )}

          {/* Error Section */}
          {error && (
            <div className="px-4 py-3 bg-red-50 border-b border-red-100 flex items-start gap-3">
              <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm text-red-800 font-medium">{error.message}</p>
                {isRetryable && (
                  <button
                    onClick={() => retry()}
                    className="mt-1 inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 font-medium"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Retry
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Results Section */}
          {results.length > 0 ? (
            results.map((result) => {
              const href = getSearchResultHref(result);
              if (!href) return null;
              return (
              <button
                key={`${result.type}-${result.id}`}
                onClick={() => {
                  router.push(href);
                  setIsOpen(false);
                }}
                className="min-h-11 w-full px-4 py-3 text-left hover:bg-blue-50 flex items-center justify-between group transition-colors border-b border-border last:border-0"
              >
                <div className="flex-1 min-w-0 pr-4">
                  <div className="font-semibold text-foreground truncate group-hover:text-blue-700 transition-colors">
                    {result.title}
                  </div>
                  {result.description && (
                    <div className="text-xs text-muted-foreground truncate mt-0.5">
                      {result.description}
                    </div>
                  )}
                </div>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full ${getBadgeColor(result.type)}`}>
                  {result.type}
                </span>
              </button>
              );
            })
          ) : query.length >= 2 && !loading && !error ? (
            <div className="px-4 py-8 text-center">
              <div className="text-muted-foreground mb-1">No results found for "{query}"</div>
              <div className="text-xs text-muted-foreground italic">Try different keywords or check spelling</div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
