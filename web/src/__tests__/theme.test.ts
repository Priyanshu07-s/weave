/**
 * Tests for light/dark theme helpers, localStorage/system-preference precedence,
 * <meta name="theme-color"> & <html data-theme> sync, and Toolbar toggle persistence
 * without touching Y.Doc or awareness.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import {
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyTheme,
  getInitialTheme,
  getRenderObjectColor,
  getStoredTheme,
  getSystemTheme,
  toggleThemeValue,
} from '../theme';
import { Toolbar } from '../toolbar/Toolbar';
import { getBoard } from '../board/doc';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../board/provider', () => ({
  connectToServer: vi.fn(),
  getConnectionStatus: vi.fn(() => ({ status: 'connected' })),
  getLastWsClose: vi.fn(() => null),
  getProvider: vi.fn(() => ({ isSynced: true, connect: vi.fn() })),
  onConnectionStatusChange: vi.fn(() => () => {}),
  onLastWsCloseChange: vi.fn(() => () => {}),
  reconnectIfDisconnected: vi.fn(),
  updateCursorPosition: vi.fn(),
  updateSelection: vi.fn(),
  getRemotePresence: vi.fn(() => []),
  onAwarenessChange: vi.fn(() => () => {}),
}));

vi.mock('../board/offline', () => ({
  initOfflinePersistence: vi.fn(),
  initOnlineDetection: vi.fn(),
  getOfflineState: vi.fn(() => ({ isOnline: true, isSyncing: false, lastSynced: Date.now(), pendingChanges: 0 })),
  onOfflineStateChange: vi.fn(() => () => {}),
  forceSync: vi.fn(),
}));

import { Board } from '../board/Board';

function mockMatchMedia(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('dark') ? prefersDark : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('Theme utilities', () => {
  let metaThemeColor: HTMLMetaElement;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    metaThemeColor = document.createElement('meta');
    metaThemeColor.setAttribute('name', 'theme-color');
    metaThemeColor.setAttribute('content', '#fafafa');
    document.head.appendChild(metaThemeColor);
  });

  afterEach(() => {
    metaThemeColor.remove();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    vi.restoreAllMocks();
  });

  it('derives initial theme from system prefers-color-scheme when nothing is saved', () => {
    mockMatchMedia(false);
    expect(getSystemTheme()).toBe('light');
    expect(getStoredTheme()).toBeNull();
    expect(getInitialTheme()).toBe('light');

    mockMatchMedia(true);
    expect(getSystemTheme()).toBe('dark');
    expect(getInitialTheme()).toBe('dark');
  });

  it('prefers saved localStorage choice over system preference', () => {
    mockMatchMedia(true);
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(getInitialTheme()).toBe('light');

    mockMatchMedia(false);
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(getInitialTheme()).toBe('dark');
  });

  it('updates data-theme on <html> and <meta name="theme-color"> when applying or toggling', () => {
    expect(toggleThemeValue('light')).toBe('dark');
    expect(toggleThemeValue('dark')).toBe('light');

    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(metaThemeColor.getAttribute('content')).toBe(THEME_COLORS.dark);

    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(metaThemeColor.getAttribute('content')).toBe(THEME_COLORS.light);
  });

  it('adapts dark shape/text strokes for dark mode without altering light mode colors', () => {
    expect(getRenderObjectColor('#1F9A83', 'light')).toBe('#1F9A83');
    expect(getRenderObjectColor('#2C3E50', 'light')).toBe('#2C3E50');

    expect(getRenderObjectColor('#1F9A83', 'dark')).toBe('#2ec4aa');
    const adaptedSlate = getRenderObjectColor('#2C3E50', 'dark');
    expect(adaptedSlate).not.toBe('#2C3E50');
    expect(adaptedSlate.startsWith('#')).toBe(true);
  });
});

describe('Theme toggle component & local-only persistence', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let metaThemeColor: HTMLMetaElement;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('weave-display-name', 'Tester');
    document.documentElement.removeAttribute('data-theme');
    metaThemeColor = document.createElement('meta');
    metaThemeColor.setAttribute('name', 'theme-color');
    metaThemeColor.setAttribute('content', '#fafafa');
    document.head.appendChild(metaThemeColor);

    container = document.createElement('div');
    document.body.appendChild(container);
    mockMatchMedia(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container.remove();
    metaThemeColor.remove();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('toggles data-theme on <html> and saves choice in localStorage ("weave-theme") from Toolbar', async () => {
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(Toolbar, {
          activeTool: 'select',
          onToolChange: () => {},
        })
      );
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    const toggleBtn = container.querySelector('[data-testid="theme-toggle"]') as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      toggleBtn.click();
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(metaThemeColor.getAttribute('content')).toBe('#121417');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      toggleBtn.click();
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(metaThemeColor.getAttribute('content')).toBe('#fafafa');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('toggles Board theme without mutating Y.Doc object colors or meta map', async () => {
    const boardId = `theme-board-${Date.now()}`;
    const board = getBoard(boardId);
    const stickyId = board.addObject({
      type: 'sticky',
      x: 50,
      y: 50,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'u1',
      text: 'Yellow note stays yellow in doc',
    });
    const rectId = board.addObject({
      type: 'rectangle',
      x: 300,
      y: 50,
      w: 150,
      h: 100,
      color: '#2C3E50',
      zIndex: 2,
      createdBy: 'u1',
      strokeWidth: 2,
      fill: 'transparent',
    });

    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/board/${boardId}`] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/board/:boardId',
              element: React.createElement(Board),
            })
          )
        )
      );
    });

    const toggleBtn = container.querySelector('[data-testid="theme-toggle"]') as HTMLButtonElement;
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    await act(async () => {
      toggleBtn.click();
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    // Y.Doc stored colors & meta remain untouched
    expect(board.objectsMap.get(stickyId)?.toJSON().color).toBe('#FFF9B0');
    expect(board.objectsMap.get(rectId)?.toJSON().color).toBe('#2C3E50');
    expect(board.metaMap.size).toBe(0);
    // SVG stroke adapted on screen for dark mode
    const rectEl = container.querySelector('g[transform="translate(300, 50)"] rect');
    expect(rectEl?.getAttribute('stroke')).not.toBe('#2C3E50');
  });
});
