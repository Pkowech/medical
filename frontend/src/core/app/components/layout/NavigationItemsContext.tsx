'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { NavigationItem } from '@/shared/types/navigationInterface';

const NavigationItemsContext = createContext<NavigationItem[]>([]);

export function NavigationItemsProvider({
  items,
  children,
}: {
  items: NavigationItem[];
  children: ReactNode;
}) {
  return (
    <NavigationItemsContext.Provider value={items}>
      {children}
    </NavigationItemsContext.Provider>
  );
}

export function useNavigationItems() {
  return useContext(NavigationItemsContext);
}
