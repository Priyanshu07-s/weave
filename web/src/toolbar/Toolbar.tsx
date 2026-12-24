/**
 * Toolbar Component
 * Tools: Select, Sticky Note, Rectangle, Ellipse, Text
 * Actions: Undo, Redo, Color Picker, Organize with AI
 */

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTheme, type Theme } from '../theme';

export type Tool = 'select' | 'sticky' | 'rectangle' | 'ellipse' | 'text';

interface ToolButtonProps {
  // tool: Tool; // unused but kept for potential future use
  label: string;
  icon: ReactNode;
  shortcut?: string;
  isActive: boolean;
  onClick: () => void;
}

function ToolButton({ label, icon, shortcut, isActive, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={`tool-button ${isActive ? 'active' : ''}`}
      onClick={onClick}
      title={`${label}${shortcut ? ` (${shortcut})` : ''}`}
      aria-pressed={isActive}
      aria-label={label}
    >
      <span className="tool-icon">{icon}</span>
      <span className="tool-label">{label}</span>
      {shortcut && <span className="tool-shortcut">{shortcut}</span>}
    </button>
  );
}

const toolIcons: Record<Tool, React.ReactNode> = {
  select: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />
      <path d="M13 13l6 6" />
    </svg>
  ),
  sticky: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 1-2 2H6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </svg>
  ),
  rectangle: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </svg>
  ),
  ellipse: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <ellipse cx="12" cy="12" rx="9" ry="9" />
    </svg>
  ),
  text: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 7V4h16v3" />
      <path d="M9 20h6" />
      <path d="M12 4v16" />
    </svg>
  ),
};

const toolLabels: Record<Tool, string> = {
  select: 'Select',
  sticky: 'Sticky Note',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  text: 'Text',
};

const toolShortcuts: Record<Tool, string> = {
  select: 'V',
  sticky: 'S',
  rectangle: 'R',
  ellipse: 'O',
  text: 'T',
};

// AI organize button icon
const aiIcon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2-2z" />
    <path d="M8 14h8" />
    <path d="M10 10h4" />
    <path d="M10 18h4" />
  </svg>
);

function getContrastStrokeForHex(color: string | undefined): string {
  if (!color || !color.startsWith('#')) return '#ffffff';
  const raw = color.slice(1);
  if (raw.length !== 6) return '#ffffff';
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.5 ? '#1f2328' : '#ffffff';
}

// Color palette for quick selection
const COLOR_PALETTE = [
  '#1F9A83', // teal
  '#FFF9B0', // yellow
  '#FFD6A5', // peach
  '#A0D2EB', // blue
  '#B5EAD7', // mint
  '#FFB5BA', // pink
  '#C7CEEA', // lavender
  '#FF6B6B', // red
  '#4ECDC4', // cyan
  '#45B7D1', // sky blue
  '#96CEB4', // green
  '#FFEEAD', // cream
  '#D4A5A5', // mauve
  '#9B59B6', // purple
  '#F39C12', // orange
  '#2C3E50', // dark
];

export function Toolbar({
  activeTool,
  onToolChange,
  selectedId,
  onColorChange,
  currentColor,
  scale = 1,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  theme: themeProp,
  onToggleTheme,
  children,
}: {
  activeTool: Tool;
  onToolChange: (tool: Tool) => void;
  selectedId?: string | null;
  onColorChange?: (color: string) => void;
  currentColor?: string;
  scale?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
  theme?: Theme;
  onToggleTheme?: () => void;
  children?: ReactNode;
}) {
  const tools: Tool[] = ['select', 'sticky', 'rectangle', 'ellipse', 'text'];
  const [showColorPicker, setShowColorPicker] = useState(false);
  const internalTheme = useTheme();
  const effectiveTheme = themeProp ?? internalTheme.theme;
  const handleToggleTheme = onToggleTheme ?? internalTheme.toggleTheme;

  return (
    <div
      className="toolbar"
      role="toolbar"
      aria-label="Drawing tools"
      style={{
        display: 'flex',
        alignItems: 'center',
        height: '56px',
        padding: '0 16px',
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        borderBottom: '1px solid var(--border-color)',
      }}
    >
      <div className="toolbar-group" style={{ display: 'flex', gap: '4px' }}>
        {tools.map((tool) => (
          <ToolButton
            key={tool}
            label={toolLabels[tool]}
            icon={toolIcons[tool]}
            shortcut={toolShortcuts[tool]}
            isActive={activeTool === tool}
            onClick={() => onToolChange(tool)}
          />
        ))}
      </div>
      <div className="toolbar-divider" style={{ width: '1px', height: '24px', background: 'var(--border-color)', margin: '0 12px' }} />
      <div className="toolbar-group toolbar-actions" style={{ display: 'flex', gap: '4px', marginLeft: 'auto', alignItems: 'center' }}>
        {/* Zoom controls */}
        {(onZoomOut || onZoomReset || onZoomIn) && (
          <div className="toolbar-zoom" style={{ display: 'flex', alignItems: 'center', gap: '2px', marginRight: '8px', paddingRight: '8px', borderRight: '1px solid var(--border-color)' }}>
            {onZoomOut && (
              <button
                type="button"
                className="tool-button action-button"
                title="Zoom Out (Ctrl+-)"
                aria-label="Zoom out"
                onClick={onZoomOut}
                style={{ padding: '6px 8px' }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            )}
            {onZoomReset && (
              <button
                type="button"
                className="tool-button action-button"
                title="Reset Zoom (Ctrl+0)"
                aria-label="Reset zoom"
                onClick={onZoomReset}
                style={{ padding: '6px 8px', minWidth: '52px', justifyContent: 'center', fontVariantNumeric: 'tabular-nums' }}
              >
                {Math.round(scale * 100)}%
              </button>
            )}
            {onZoomIn && (
              <button
                type="button"
                className="tool-button action-button"
                title="Zoom In (Ctrl++)"
                aria-label="Zoom in"
                onClick={onZoomIn}
                style={{ padding: '6px 8px' }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          className="tool-button action-button"
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          style={{ padding: '8px' }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 7v6h6" />
            <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
          </svg>
        </button>
        <button
          type="button"
          className="tool-button action-button"
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          style={{ padding: '8px' }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 7v6h-6" />
            <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l4 2.7" />
          </svg>
        </button>
        {/* Color picker for selected object */}
        {selectedId && onColorChange && (
          <div className="toolbar-color-picker" style={{ position: 'relative' }}>
            <button
              type="button"
              className="tool-button action-button"
              title="Change Color"
              aria-label="Change Color"
              aria-expanded={showColorPicker}
              onClick={() => setShowColorPicker(!showColorPicker)}
              style={{
                padding: '8px',
                borderRadius: '6px',
                border: `2px solid ${currentColor || 'var(--accent)'}`,
                background: currentColor || 'var(--accent)',
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke={getContrastStrokeForHex(currentColor)}
                strokeWidth="2.5"
              >
                <circle cx="12" cy="12" r="10" />
              </svg>
            </button>
            {showColorPicker && (
              <div
                data-testid="color-palette-popover"
                role="dialog"
                aria-label="Color palette"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: '0',
                  background: 'var(--bg-surface-elevated)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '8px',
                  boxShadow: 'var(--shadow-md)',
                  zIndex: 100,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(8, 1fr)',
                  gap: '4px',
                }}
              >
                {COLOR_PALETTE.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => {
                      onColorChange(color);
                      setShowColorPicker(false);
                    }}
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '4px',
                      border:
                        currentColor === color
                          ? '2px solid var(--text-primary)'
                          : '1px solid var(--border-input)',
                      boxShadow:
                        currentColor === color
                          ? '0 0 0 2px var(--bg-surface-elevated) inset'
                          : 'none',
                      background: color,
                      cursor: 'pointer',
                      padding: 0,
                    }}
                    aria-label={color}
                    title={color}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          className="tool-button action-button"
          data-testid="theme-toggle"
          aria-label={effectiveTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={effectiveTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-pressed={effectiveTheme === 'dark'}
          onClick={handleToggleTheme}
          style={{ padding: '8px' }}
        >
          {effectiveTheme === 'dark' ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>
      </div>
      {children && (
        <div className="toolbar-children" style={{ marginLeft: '16px' }}>
          {children}
        </div>
      )}
    </div>
  );
}

export interface OrganizeAIButtonProps {
  stickyNoteCount: number;
  onClick: () => void;
  isLoading?: boolean;
  error?: string | null;
  statusMessage?: string | null;
}

export function OrganizeAIButton({
  stickyNoteCount,
  onClick,
  isLoading = false,
  error = null,
  statusMessage = null,
}: OrganizeAIButtonProps) {
  const isEnabled = stickyNoteCount >= 2 && !isLoading;
  const hasError = !!error;

  let title = isEnabled ? 'Organize with AI (needs 2+ sticky notes)' : (isLoading ? 'Organizing...' : 'Select 2+ sticky notes to organize');
  if (hasError) {
    title = `Error: ${error}`;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
      <button
        type="button"
        className="tool-button action-button ai-button"
        onClick={onClick}
        disabled={!isEnabled}
        title={title}
        aria-label={hasError ? `Organize with AI - Error: ${error}` : 'Organize with AI'}
        aria-disabled={!isEnabled}
        style={{
          padding: '8px',
          background: hasError
            ? 'var(--danger-bg)'
            : isEnabled
              ? 'var(--accent-bg)'
              : 'var(--bg-surface-muted)',
          color: hasError || isEnabled ? 'var(--accent-on-bg)' : 'var(--text-disabled)',
          border: 'none',
          borderRadius: '6px',
          cursor: isEnabled ? 'pointer' : 'not-allowed',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '13px',
          fontWeight: 500,
          transition: 'background 0.1s',
        }}
      >
        {isLoading ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}>
            <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
            <path d="M12 2a10 10 0 0 1 10 10" strokeOpacity="1" strokeLinecap="round" />
          </svg>
        ) : hasError ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        ) : (
          aiIcon
        )}
        <span>{isLoading ? 'Organizing...' : hasError ? 'Error' : 'Organize'}</span>
        {stickyNoteCount > 0 && !hasError && (
          <span style={{
            background: isEnabled ? 'var(--badge-active-bg)' : 'var(--badge-muted-bg)',
            padding: '2px 6px',
            borderRadius: '10px',
            fontSize: '11px',
          }}>
            {stickyNoteCount}
          </span>
        )}
      </button>
      {isLoading && statusMessage && !hasError && (
        <span
          role="status"
          style={{
            fontSize: '11px',
            color: 'var(--text-secondary)',
            fontWeight: 500,
            textAlign: 'center',
            whiteSpace: 'nowrap',
          }}
        >
          {statusMessage}
        </span>
      )}
      {hasError && (
        <span style={{
          fontSize: '11px',
          color: 'var(--danger)',
          fontWeight: 500,
          maxWidth: '280px',
          textAlign: 'center',
          lineHeight: 1.25,
        }}>
          {error}
        </span>
      )}
    </div>
  );
}
