/**
 * Toolbar Component
 * Tools: Select, Sticky Note, Rectangle, Ellipse, Text, Connector
 * Actions: Undo, Redo, Color Picker
 */

import { useState } from 'react';
import type { ReactNode } from 'react';

export type Tool = 'select' | 'sticky' | 'rectangle' | 'ellipse' | 'text' | 'connector';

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
  connector: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 3v18" />
      <path d="M3 12h18" />
    </svg>
  ),
};

const toolLabels: Record<Tool, string> = {
  select: 'Select',
  sticky: 'Sticky Note',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  text: 'Text',
  connector: 'Connector',
};

const toolShortcuts: Record<Tool, string> = {
  select: 'V',
  sticky: 'S',
  rectangle: 'R',
  ellipse: 'O',
  text: 'T',
  connector: 'C',
};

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
  children,
}: {
  activeTool: Tool;
  onToolChange: (tool: Tool) => void;
  selectedId?: string | null;
  onColorChange?: (color: string) => void;
  currentColor?: string;
  children?: ReactNode;
}) {
  const tools: Tool[] = ['select', 'sticky', 'rectangle', 'ellipse', 'text', 'connector'];
  const [showColorPicker, setShowColorPicker] = useState(false);

  return (
    <div className="toolbar" role="toolbar" aria-label="Drawing tools" style={{ display: 'flex', alignItems: 'center', height: '56px', padding: '0 16px', background: '#fff', borderBottom: '1px solid #eee' }}>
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
      <div className="toolbar-divider" style={{ width: '1px', height: '24px', background: '#e0e0e0', margin: '0 12px' }} />
      <div className="toolbar-group toolbar-actions" style={{ display: 'flex', gap: '4px', marginLeft: 'auto', alignItems: 'center' }}>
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
              style={{ padding: '8px', borderRadius: '6px', border: `2px solid ${currentColor || '#1F9A83'}`, background: currentColor || '#1F9A83' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <circle cx="12" cy="12" r="10" />
              </svg>
            </button>
            {showColorPicker && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '56px',
                  right: '0',
                  background: 'white',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  padding: '8px',
                  boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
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
                      border: currentColor === color ? '2px solid #333' : '1px solid #e0e0e0',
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
      </div>
      {children && (
        <div className="toolbar-children" style={{ marginLeft: '16px' }}>
          {children}
        </div>
      )}
    </div>
  );
}
