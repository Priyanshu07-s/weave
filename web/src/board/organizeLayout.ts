/**
 * Pure layout & viewport-fitting utilities for "Organize with AI".
 * Zero side effects, no Y.Doc or DOM dependencies.
 */

export interface LayoutNoteInput {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutColumnInput {
  title: string;
  noteIds: string[];
}

export interface PositionedNote {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PositionedColumn {
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  titleBox: LayoutRect;
  notes: PositionedNote[];
}

export interface OrganizeLayoutResult {
  columns: PositionedColumn[];
  notePositions: Map<string, LayoutRect>;
  bounds: LayoutRect;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CanvasTransform {
  x: number;
  y: number;
  scale: number;
}

export const LAYOUT_CONSTANTS = {
  COLUMN_GAP: 40,
  COLUMN_PADDING: 20,
  NOTE_GAP: 20,
  TITLE_HEIGHT: 44,
  MIN_FIT_SCALE: 0.25,
  MAX_FIT_SCALE: 1.0,
  FIT_PADDING: 80,
} as const;

/**
 * Compute deterministic, non-overlapping column layout anchored to the
 * top-left of the input notes' bounding box using each note's real w/h.
 */
export function computeOrganizeLayout(
  notes: readonly LayoutNoteInput[],
  columns: readonly LayoutColumnInput[]
): OrganizeLayoutResult {
  const noteMap = new Map<string, LayoutNoteInput>();
  for (const note of notes) {
    noteMap.set(note.id, note);
  }

  // Anchor to the top-left of the current notes' bounding box
  const anchorX = notes.length > 0 ? Math.min(...notes.map((n) => n.x)) : 0;
  const anchorY = notes.length > 0 ? Math.min(...notes.map((n) => n.y)) : 0;

  const {
    COLUMN_GAP,
    COLUMN_PADDING,
    NOTE_GAP,
    TITLE_HEIGHT,
  } = LAYOUT_CONSTANTS;

  const seenNoteIds = new Set<string>();
  const positionedColumns: PositionedColumn[] = [];
  const notePositions = new Map<string, LayoutRect>();

  let currentX = anchorX;
  let maxColumnHeight = 0;

  for (const col of columns) {
    const colNotes: LayoutNoteInput[] = [];
    for (const id of col.noteIds) {
      if (seenNoteIds.has(id)) continue;
      const note = noteMap.get(id);
      if (note) {
        seenNoteIds.add(id);
        colNotes.push(note);
      }
    }

    if (colNotes.length === 0) continue;

    const widestNote = Math.max(...colNotes.map((n) => n.w), 0);
    const columnWidth = widestNote + COLUMN_PADDING * 2;

    const titleBox: LayoutRect = {
      x: currentX,
      y: anchorY,
      w: columnWidth,
      h: TITLE_HEIGHT,
    };

    let currentY = anchorY + TITLE_HEIGHT + NOTE_GAP;
    const positionedNotes: PositionedNote[] = [];

    for (const note of colNotes) {
      const rect: LayoutRect = {
        x: currentX + COLUMN_PADDING,
        y: currentY,
        w: note.w,
        h: note.h,
      };
      positionedNotes.push({ id: note.id, ...rect });
      notePositions.set(note.id, rect);
      currentY += note.h + NOTE_GAP;
    }

    const columnHeight = currentY - NOTE_GAP + COLUMN_PADDING - anchorY;
    maxColumnHeight = Math.max(maxColumnHeight, columnHeight);

    positionedColumns.push({
      title: col.title,
      x: currentX,
      y: anchorY,
      w: columnWidth,
      h: columnHeight,
      titleBox,
      notes: positionedNotes,
    });

    currentX += columnWidth + COLUMN_GAP;
  }

  const totalWidth =
    positionedColumns.length > 0
      ? currentX - COLUMN_GAP - anchorX
      : 0;

  return {
    columns: positionedColumns,
    notePositions,
    bounds: {
      x: anchorX,
      y: anchorY,
      w: totalWidth,
      h: maxColumnHeight,
    },
  };
}

/**
 * Compute canvas pan/zoom transform so `bounds` fits inside `viewport`
 * with `padding`, clamping zoom between 25% and 100%.
 */
export function computeFitTransform(
  bounds: LayoutRect,
  viewport: ViewportSize,
  padding: number = LAYOUT_CONSTANTS.FIT_PADDING
): CanvasTransform {
  if (bounds.w <= 0 || bounds.h <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return {
      x: padding - bounds.x,
      y: padding - bounds.y,
      scale: 1,
    };
  }

  const availW = Math.max(1, viewport.width - padding * 2);
  const availH = Math.max(1, viewport.height - padding * 2);
  const rawScale = Math.min(availW / bounds.w, availH / bounds.h);
  const scale = Math.max(
    LAYOUT_CONSTANTS.MIN_FIT_SCALE,
    Math.min(LAYOUT_CONSTANTS.MAX_FIT_SCALE, rawScale)
  );

  const boundsCenterX = bounds.x + bounds.w / 2;
  const boundsCenterY = bounds.y + bounds.h / 2;

  return {
    x: viewport.width / 2 - boundsCenterX * scale,
    y: viewport.height / 2 - boundsCenterY * scale,
    scale,
  };
}
