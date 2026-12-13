// Test router wrapper — minimal test infrastructure for component tests.
// Provides a MemoryRouter-based wrapper so components using react-router
// can be tested without a full router setup.
import { MemoryRouter as Router, type MemoryRouterProps } from 'react-router-dom';
import type { ReactNode } from 'react';

export function TestMemoryRouter({ children, initialEntries, initialIndex }: { children: ReactNode; initialEntries?: string[]; initialIndex?: number }): JSX.Element {
  return <Router initialEntries={initialEntries} initialIndex={initialIndex}>{children}</Router>;
}

export function TestBrowserRouter({ children }: { children: ReactNode }): JSX.Element {
  return <Router>{children}</Router>;
}
