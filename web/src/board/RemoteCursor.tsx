/**
 * RemoteCursor Component
 * Renders a remote user's cursor with name label
 * Position is in CANVAS coordinates (transformed by Board's pan/zoom)
 */

import React from 'react';

interface RemoteCursorProps {
  x: number;
  y: number;
  name: string;
  color: string;
  lightColor: string; // Kept for API consistency, used for label background
  scale?: number;
}

export const RemoteCursor: React.FC<RemoteCursorProps> = ({
  x,
  y,
  name,
  color,
  lightColor: _lightColor,
  scale = 1,
}) => {
  const invScale = 1 / Math.max(0.1, scale);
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
          fill={color}
          stroke="#fff"
          strokeWidth="1.5"
          style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))' }}
        />
        {/* Name label */}
        <text
          x={14}
          y={4}
          fontSize="11"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight={500}
          fill={color}
          style={{ whiteSpace: 'nowrap' }}
        >
          <tspan
            x="14"
            y="4"
            fill="white"
            stroke={color}
            strokeWidth="3"
            paintOrder="stroke"
          >
            {name}
          </tspan>
          {name}
        </text>
      </g>
    </g>
  );
};

/**
 * RemoteSelectionHighlight Component
 * Renders a highlight around an object that another user has selected
 */
interface RemoteSelectionHighlightProps {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  name: string;
  scale?: number;
}

export const RemoteSelectionHighlight: React.FC<RemoteSelectionHighlightProps> = ({
  x,
  y,
  width,
  height,
  color,
  name,
  scale = 1,
}) => {
  const invScale = 1 / Math.max(0.1, scale);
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
        stroke={color}
        strokeWidth={2 * invScale}
        strokeDasharray={`${6 * invScale},${4 * invScale}`}
        style={{
          filter: 'drop-shadow(0 0 4px currentColor)',
          opacity: 0.8,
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
          fill={color}
        >
          <tspan
            fill="white"
            stroke={color}
            strokeWidth="2"
            paintOrder="stroke"
          >
            {name} selected
          </tspan>
          {name} selected
        </text>
      </g>
    </g>
  );
};