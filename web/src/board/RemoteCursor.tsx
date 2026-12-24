/**
 * RemoteCursor and RemoteSelectionHighlight Components
 * Renders remote users' cursors and selection highlights in canvas coordinates
 * with readable contrast across both light and dark themes.
 */

import React from 'react';
import { getRenderObjectColor, type Theme } from '../theme';

interface RemoteCursorProps {
  x: number;
  y: number;
  name: string;
  color: string;
  lightColor: string; // Kept for API consistency
  scale?: number;
  theme?: Theme;
}

export const RemoteCursor: React.FC<RemoteCursorProps> = ({
  x,
  y,
  name,
  color,
  lightColor: _lightColor,
  scale = 1,
  theme = 'light',
}) => {
  const invScale = 1 / Math.max(0.1, scale);
  const displayColor = getRenderObjectColor(color, theme);

  return (
    <g
      transform={`translate(${x}, ${y})`}
      pointerEvents="none"
      style={{ cursor: 'default' }}
    >
      {/* Scale the entire cursor and label inversely to maintain screen size */}
      <g transform={`scale(${invScale})`}>
        {/* Cursor pointer */}
        <path
          d="M 0 0 L 0 24 L 6 18 L 10 22 L 4 16 L 8 16 L 0 0 Z"
          fill={displayColor}
          strokeWidth="1.5"
          style={{
            stroke: 'var(--cursor-halo-bg)',
            filter: 'drop-shadow(var(--shadow-cursor))',
          }}
        />
        {/* Name label with high-contrast halo */}
        <text
          x={14}
          y={14}
          fontSize="11"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight={600}
          style={{
            whiteSpace: 'nowrap',
            fill: 'var(--text-primary)',
            stroke: 'var(--cursor-halo-bg)',
            strokeWidth: '3.5px',
            strokeLinejoin: 'round',
            paintOrder: 'stroke',
          }}
        >
          {name}
        </text>
      </g>
    </g>
  );
};

interface RemoteSelectionHighlightProps {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  name: string;
  scale?: number;
  theme?: Theme;
}

export const RemoteSelectionHighlight: React.FC<RemoteSelectionHighlightProps> = ({
  x,
  y,
  width,
  height,
  color,
  name,
  scale = 1,
  theme = 'light',
}) => {
  const invScale = 1 / Math.max(0.1, scale);
  const displayColor = getRenderObjectColor(color, theme);

  return (
    <g pointerEvents="none">
      <rect
        x={x - 2}
        y={y - 2}
        width={width + 4}
        height={height + 4}
        rx={6}
        ry={6}
        fill="none"
        stroke={displayColor}
        strokeWidth={2 * invScale}
        strokeDasharray={`${6 * invScale},${4 * invScale}`}
        style={{
          filter: 'drop-shadow(0 0 4px currentColor)',
          opacity: 0.9,
        }}
      />
      <g transform={`translate(${x + width / 2}, ${y - 8}) scale(${invScale})`}>
        <text
          x={0}
          y={0}
          textAnchor="middle"
          fontSize="10"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight={600}
          style={{
            fill: 'var(--text-primary)',
            stroke: 'var(--cursor-halo-bg)',
            strokeWidth: '3px',
            strokeLinejoin: 'round',
            paintOrder: 'stroke',
          }}
        >
          {name} selected
        </text>
      </g>
    </g>
  );
};
