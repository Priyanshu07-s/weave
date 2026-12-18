/**
 * Board Object Types
 * Defines the shape of objects stored in the Yjs document
 */

export type BoardObjectType = 'sticky' | 'rectangle' | 'ellipse' | 'text' | 'connector';

export interface BaseBoardObject {
  id: string;
  type: BoardObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  zIndex: number;
  createdBy: string; // user ID
  createdAt: number; // timestamp
  aiGenerated?: boolean;
}

// Input type for creating objects (without id and createdAt)
export interface BoardObjectInput extends Omit<BaseBoardObject, 'id' | 'createdAt'> {
  // Common optional properties for all object types
  text?: string;
  strokeWidth?: number;
  fill?: string | 'transparent';
  fontSize?: number;
  fontFamily?: string;
  fromId?: string;
  toId?: string;
  fromPoint?: { x: number; y: number };
  toPoint?: { x: number; y: number };
  strokeStyle?: 'solid' | 'dashed';
  arrowhead?: 'none' | 'arrow' | 'circle';
}

export interface StickyNote extends BaseBoardObject {
  type: 'sticky';
  text: string;
}

export interface Rectangle extends BaseBoardObject {
  type: 'rectangle';
  strokeWidth: number;
  fill: string | 'transparent';
}

export interface Ellipse extends BaseBoardObject {
  type: 'ellipse';
  strokeWidth: number;
  fill: string | 'transparent';
}

export interface TextObject extends BaseBoardObject {
  type: 'text';
  text: string;
  fontSize: number;
  fontFamily: string;
}

export interface Connector extends BaseBoardObject {
  type: 'connector';
  fromId: string;
  toId: string;
  fromPoint: { x: number; y: number };
  toPoint: { x: number; y: number };
  strokeWidth: number;
  strokeStyle: 'solid' | 'dashed';
  arrowhead: 'none' | 'arrow' | 'circle';
}

export type BoardObject =
  | StickyNote
  | Rectangle
  | Ellipse
  | TextObject
  | Connector;

/**
 * Type guards for narrowing
 */
export function isStickyNote(obj: BoardObject): obj is StickyNote {
  return obj.type === 'sticky';
}

export function isRectangle(obj: BoardObject): obj is Rectangle {
  return obj.type === 'rectangle';
}

export function isEllipse(obj: BoardObject): obj is Ellipse {
  return obj.type === 'ellipse';
}

export function isTextObject(obj: BoardObject): obj is TextObject {
  return obj.type === 'text';
}

export function isConnector(obj: BoardObject): obj is Connector {
  return obj.type === 'connector';
}

/**
 * Default colors for sticky notes
 */
export const STICKY_COLORS = [
  '#FFF9B0', // yellow
  '#FFD6A5', // peach
  '#A0D2EB', // blue
  '#B5EAD7', // mint
  '#FFB5BA', // pink
  '#C7CEEA', // lavender
];

export const DEFAULT_STICKY_COLOR = STICKY_COLORS[0];
