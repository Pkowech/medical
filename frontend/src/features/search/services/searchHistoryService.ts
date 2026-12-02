/**
 * Search History Management Service
 * Manages local search history with localStorage
 */

import { SEARCH_CONFIG } from '../config/searchConfig';

export interface SearchHistoryItem {
  query: string;
  timestamp: number;
  type?: string;
  resultCount?: number;
}

class SearchHistoryService {
  private readonly legacyStorageKey = 'medical_search_history';
  private readonly storageKeyPrefix = 'medical_search_history:';
  private readonly maxItems = SEARCH_CONFIG.MAX_SEARCH_HISTORY_ITEMS;

  private getStorageKey(userId: string | null | undefined): string | null {
    if (!userId) return null;
    return `${this.storageKeyPrefix}${encodeURIComponent(userId)}`;
  }

  /**
   * Get search history from localStorage
   */
  getHistory(userId: string | null | undefined): SearchHistoryItem[] {
    const storageKey = this.getStorageKey(userId);
    if (!storageKey || typeof window === 'undefined') return [];
    try {
      localStorage.removeItem(this.legacyStorageKey);
      const stored = localStorage.getItem(storageKey);
      if (!stored) return [];
      const history = JSON.parse(stored) as SearchHistoryItem[];
      // Validate and filter expired entries
      return Array.isArray(history)
        ? history.filter(item => typeof item?.query === 'string' && item.query.length > 0)
        : [];
    } catch (error) {
      console.error('Failed to get search history:', error);
      return [];
    }
  }

  /**
   * Add item to search history
   */
  addToHistory(
    userId: string | null | undefined,
    query: string,
    type?: string,
    resultCount?: number,
  ): void {
    const storageKey = this.getStorageKey(userId);
    if (
      !storageKey ||
      typeof window === 'undefined' ||
      !query ||
      query.trim().length === 0
    ) return;

    try {
      let history = this.getHistory(userId);

      // Remove duplicate (most recent version should be at top)
      history = history.filter(item => item.query.toLowerCase() !== query.toLowerCase());

      // Add new item at the beginning
      history.unshift({
        query,
        timestamp: Date.now(),
        type,
        resultCount,
      });

      // Limit to max items
      history = history.slice(0, this.maxItems);

      localStorage.setItem(storageKey, JSON.stringify(history));
    } catch (error) {
      console.error('Failed to add to search history:', error);
    }
  }

  /**
   * Remove item from history
   */
  removeFromHistory(userId: string | null | undefined, query: string): void {
    const storageKey = this.getStorageKey(userId);
    if (!storageKey) return;
    try {
      const history = this.getHistory(userId).filter(
        item => item.query.toLowerCase() !== query.toLowerCase()
      );
      localStorage.setItem(storageKey, JSON.stringify(history));
    } catch (error) {
      console.error('Failed to remove from search history:', error);
    }
  }

  /**
   * Clear all search history
   */
  clearHistory(userId: string | null | undefined): void {
    const storageKey = this.getStorageKey(userId);
    if (!storageKey) return;
    try {
      localStorage.removeItem(storageKey);
    } catch (error) {
      console.error('Failed to clear search history:', error);
    }
  }

  /**
   * Get recent searches
   */
  getRecentSearches(userId: string | null | undefined, limit: number = 5): SearchHistoryItem[] {
    return this.getHistory(userId).slice(0, limit);
  }

  /**
   * Search history items by query (case-insensitive)
   */
  searchHistory(userId: string | null | undefined, query: string): SearchHistoryItem[] {
    const lowerQuery = query.toLowerCase();
    return this.getHistory(userId).filter(item =>
      item.query.toLowerCase().includes(lowerQuery)
    );
  }
}

export const searchHistoryService = new SearchHistoryService();
