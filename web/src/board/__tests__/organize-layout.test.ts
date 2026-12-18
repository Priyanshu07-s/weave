/**
 * Tests for Organize with AI layout, viewport fit, preview, replace/undo, and observeDeep sync.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as Y from 'yjs';
import { getBoard } from '../doc';
import { applyOrganizeLayout } from '../aiClient';
import { AIOrganizeActionBar, AIOrganizePreview } from '../AIOrganizePreview';
import {
  computeFitTransform,
  computeOrganizeLayout,
  LAYOUT_CONSTANTS,
  type LayoutNoteInput,
  type LayoutRect,
} from '../organizeLayout';
import type { BoardObject, StickyNote, TextObject } from '../types';

function rectsOverlap(a: LayoutRect, b: LayoutRect): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function makeVariedNotes(count: number, offsetX = 400, offsetY = 250): LayoutNoteInput[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `note-${i + 1}`,
    x: offsetX + (i % 5) * 260,
    y: offsetY + Math.floor(i / 5) * 210,
    w: 150 + ((i * 47) % 190), // 150..339
    h: 100 + ((i * 53) % 160), // 100..259
  }));
}

function makeColumns(notes: LayoutNoteInput[], numCols: number) {
  const cols = Array.from({ length: numCols }, (_, c) => ({
    title: `Column ${c + 1} With Long Descriptive Name`,
    noteIds: [] as string[],
  }));
  notes.forEach((n, idx) => {
    cols[idx % numCols].noteIds.push(n.id);
  });
  return cols;
}

describe('computeOrganizeLayout (pure layout)', () => {
  it.each([
    { count: 2, numCols: 2 },
    { count: 8, numCols: 3 },
    { count: 25, numCols: 4 },
  ])(
    'produces non-overlapping notes and titles anchored to notes bbox for $count notes',
    ({ count, numCols }) => {
      const notes = makeVariedNotes(count, 420, 310);
      const cols = makeColumns(notes, numCols);
      const layout = computeOrganizeLayout(notes, cols);

      const expectedAnchorX = Math.min(...notes.map((n) => n.x));
      const expectedAnchorY = Math.min(...notes.map((n) => n.y));
      expect(layout.bounds.x).toBe(expectedAnchorX);
      expect(layout.bounds.y).toBe(expectedAnchorY);

      const allPlacedNotes = layout.columns.flatMap((c) => c.notes);
      expect(allPlacedNotes).toHaveLength(count);

      // Verify no two notes overlap and each keeps its real w/h
      const inputMap = new Map(notes.map((n) => [n.id, n]));
      for (let i = 0; i < allPlacedNotes.length; i++) {
        const a = allPlacedNotes[i];
        const orig = inputMap.get(a.id)!;
        expect(a.w).toBe(orig.w);
        expect(a.h).toBe(orig.h);

        for (let j = i + 1; j < allPlacedNotes.length; j++) {
          expect(rectsOverlap(a, allPlacedNotes[j])).toBe(false);
        }
      }

      // Verify every note sits inside its column, and every title sits above its column
      for (const col of layout.columns) {
        const widest = Math.max(...col.notes.map((n) => n.w));
        expect(col.w).toBe(widest + LAYOUT_CONSTANTS.COLUMN_PADDING * 2);
        expect(col.titleBox.w).toBe(col.w);
        expect(col.titleBox.x).toBe(col.x);
        expect(col.titleBox.y).toBe(col.y);

        for (const note of col.notes) {
          expect(note.x).toBeGreaterThanOrEqual(col.x);
          expect(note.x + note.w).toBeLessThanOrEqual(col.x + col.w);
          expect(note.y).toBeGreaterThanOrEqual(col.titleBox.y + col.titleBox.h);
          expect(note.y + note.h).toBeLessThanOrEqual(col.y + col.h);
          expect(rectsOverlap(col.titleBox, note)).toBe(false);
        }
      }

      // Verify column titles do not overlap each other
      for (let i = 0; i < layout.columns.length; i++) {
        for (let j = i + 1; j < layout.columns.length; j++) {
          expect(
            rectsOverlap(layout.columns[i].titleBox, layout.columns[j].titleBox)
          ).toBe(false);
          expect(rectsOverlap(layout.columns[i], layout.columns[j])).toBe(false);
        }
      }
    }
  );
});

describe('computeFitTransform (preview viewport fit)', () => {
  it('fits preview bounding box inside visible viewport with padding and clamps scale to [0.25, 1]', () => {
    const viewport = { width: 1280, height: 720 };
    const notes = makeVariedNotes(15, 1500, -800);
    const cols = makeColumns(notes, 4);
    const layout = computeOrganizeLayout(notes, cols);

    const transform = computeFitTransform(layout.bounds, viewport);
    expect(transform.scale).toBeGreaterThanOrEqual(0.25);
    expect(transform.scale).toBeLessThanOrEqual(1.0);

    const screenLeft = layout.bounds.x * transform.scale + transform.x;
    const screenRight = (layout.bounds.x + layout.bounds.w) * transform.scale + transform.x;
    const screenTop = layout.bounds.y * transform.scale + transform.y;
    const screenBottom = (layout.bounds.y + layout.bounds.h) * transform.scale + transform.y;

    expect(screenLeft).toBeGreaterThanOrEqual(0);
    expect(screenTop).toBeGreaterThanOrEqual(0);
    expect(screenRight).toBeLessThanOrEqual(viewport.width);
    expect(screenBottom).toBeLessThanOrEqual(viewport.height);
  });

  it('never zooms above 100% for small layouts or below 25% for huge layouts', () => {
    const viewport = { width: 1200, height: 800 };

    const smallFit = computeFitTransform({ x: 100, y: 100, w: 300, h: 250 }, viewport);
    expect(smallFit.scale).toBe(1);

    const hugeFit = computeFitTransform({ x: 0, y: 0, w: 10000, h: 6000 }, viewport);
    expect(hugeFit.scale).toBe(0.25);
  });
});

describe('AIOrganizePreview and AIOrganizeActionBar', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let prevActEnv: unknown;

  beforeEach(() => {
    prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    container.remove();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  });

  it('renders ghost preview in canvas coordinates and screen-fixed Accept/Discard bar', () => {
    const stickyNotes: StickyNote[] = [
      {
        id: 's1',
        type: 'sticky',
        x: 500,
        y: 300,
        w: 200,
        h: 160,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'u1',
        createdAt: 1,
        text: 'Alpha',
      },
      {
        id: 's2',
        type: 'sticky',
        x: 800,
        y: 450,
        w: 240,
        h: 180,
        color: '#A0D2EB',
        zIndex: 2,
        createdBy: 'u1',
        createdAt: 2,
        text: 'Beta',
      },
    ];
    const layout = computeOrganizeLayout(stickyNotes, [
      { title: 'Now', noteIds: ['s1'] },
      { title: 'Next', noteIds: ['s2'] },
    ]);
    const onAccept = vi.fn();
    const onDiscard = vi.fn();

    root = createRoot(container);
    act(() => {
      root!.render(
        React.createElement(
          'div',
          null,
          React.createElement(
            'svg',
            null,
            React.createElement(
              'g',
              { transform: 'translate(10, 20) scale(0.8)' },
              React.createElement(AIOrganizePreview, {
                layout,
                stickyNotes,
                onDiscard,
              })
            )
          ),
          React.createElement(AIOrganizeActionBar, {
            onAccept,
            onDiscard,
          })
        )
      );
    });

    const actionBar = container.querySelector('.ai-organize-action-bar') as HTMLElement | null;
    expect(actionBar).not.toBeNull();
    expect(actionBar!.style.position).toBe('fixed');
    expect(container.querySelector('.ai-organize-preview')).not.toBeNull();
    expect(container.textContent).toContain('Now');
    expect(container.textContent).toContain('Next');
    expect(container.textContent).toContain('Accept');
    expect(container.textContent).toContain('Discard');
  });
});

describe('Double Organize, Single Undo, and Remote observeDeep Sync', () => {
  it('replaces AI titles on second Organize and restores first layout + titles in one undo', () => {
    const board = getBoard(`organize-twice-undo-${Date.now()}-${Math.random()}`);

    const n1 = board.addObject({
      type: 'sticky',
      x: 100,
      y: 120,
      w: 200,
      h: 150,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'u1',
      text: 'Note 1',
    });
    const n2 = board.addObject({
      type: 'sticky',
      x: 350,
      y: 220,
      w: 220,
      h: 160,
      color: '#FFF9B0',
      zIndex: 2,
      createdBy: 'u1',
      text: 'Note 2',
    });
    const userTextId = board.addObject({
      type: 'text',
      x: 50,
      y: 50,
      w: 180,
      h: 40,
      color: '#1F9A83',
      zIndex: 3,
      createdBy: 'u1',
      text: 'User Heading',
      fontSize: 16,
      fontFamily: 'system-ui',
    });

    const stickyInputs = () =>
      board
        .getAllObjects()
        .filter((o): o is StickyNote => o.type === 'sticky')
        .map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));

    // Run 1
    const layout1 = computeOrganizeLayout(stickyInputs(), [
      { title: 'Phase 1', noteIds: [n1] },
      { title: 'Phase 2', noteIds: [n2] },
    ]);
    applyOrganizeLayout(board, layout1);

    const afterFirst = board.getAllObjects();
    const firstAiTitles = afterFirst.filter(
      (o): o is TextObject => o.type === 'text' && o.aiGenerated === true
    );
    expect(firstAiTitles.map((t) => t.text)).toEqual(['Phase 1', 'Phase 2']);
    expect(afterFirst.some((o) => o.id === userTextId)).toBe(true);

    const posAfterFirst = new Map(
      afterFirst
        .filter((o): o is StickyNote => o.type === 'sticky')
        .map((n) => [n.id, { x: n.x, y: n.y }])
    );

    // Run 2
    const layout2 = computeOrganizeLayout(stickyInputs(), [
      { title: 'All Together', noteIds: [n2, n1] },
    ]);
    applyOrganizeLayout(board, layout2);

    const afterSecond = board.getAllObjects();
    const secondAiTitles = afterSecond.filter(
      (o): o is TextObject => o.type === 'text' && o.aiGenerated === true
    );
    // Exactly one set of AI titles (from run 2 only)
    expect(secondAiTitles).toHaveLength(1);
    expect(secondAiTitles[0].text).toBe('All Together');
    // Non-AI text object untouched
    expect(afterSecond.some((o) => o.id === userTextId)).toBe(true);

    // Single undo reverts run 2 completely and restores run 1 titles & positions
    board.undo();

    const afterUndo = board.getAllObjects();
    const restoredAiTitles = afterUndo.filter(
      (o): o is TextObject => o.type === 'text' && o.aiGenerated === true
    );
    expect(restoredAiTitles.map((t) => t.text).sort()).toEqual(['Phase 1', 'Phase 2']);
    expect(afterUndo.some((o) => o.id === userTextId)).toBe(true);

    const n1Restored = afterUndo.find((o) => o.id === n1)!;
    const n2Restored = afterUndo.find((o) => o.id === n2)!;
    expect({ x: n1Restored.x, y: n1Restored.y }).toEqual(posAfterFirst.get(n1));
    expect({ x: n2Restored.x, y: n2Restored.y }).toEqual(posAfterFirst.get(n2));
  });

  it('fires board.subscribe (observeDeep) for local and remote nested note position updates', () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const boardA = getBoard(`remote-a-${suffix}`);
    const boardB = getBoard(`remote-b-${suffix}`);

    const n1 = boardA.addObject({
      type: 'sticky',
      x: 100,
      y: 100,
      w: 200,
      h: 150,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'a',
      text: 'A1',
    });
    const n2 = boardA.addObject({
      type: 'sticky',
      x: 350,
      y: 150,
      w: 200,
      h: 150,
      color: '#FFF9B0',
      zIndex: 2,
      createdBy: 'a',
      text: 'A2',
    });

    // Initial sync A -> B
    Y.applyUpdate(boardB.doc, Y.encodeStateAsUpdate(boardA.doc));

    let latestOnB: BoardObject[] = [];
    const subCalls = vi.fn((objs: BoardObject[]) => {
      latestOnB = objs;
    });
    const unsubscribe = boardB.subscribe(subCalls);
    subCalls.mockClear();

    // Board A applies AI layout (mutates nested Y.Map x/y + adds aiGenerated titles)
    const stickyInputs = boardA
      .getAllObjects()
      .filter((o): o is StickyNote => o.type === 'sticky')
      .map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
    const layout = computeOrganizeLayout(stickyInputs, [
      { title: 'Col 1', noteIds: [n1] },
      { title: 'Col 2', noteIds: [n2] },
    ]);
    applyOrganizeLayout(boardA, layout);

    // Sync update A -> B
    Y.applyUpdate(boardB.doc, Y.encodeStateAsUpdate(boardA.doc));

    expect(subCalls).toHaveBeenCalled();
    const bNote2 = latestOnB.find((o) => o.id === n2)!;
    const expectedPos2 = layout.notePositions.get(n2)!;
    expect(bNote2.x).toBe(expectedPos2.x);
    expect(bNote2.y).toBe(expectedPos2.y);
    expect(
      latestOnB.filter((o) => o.type === 'text' && o.aiGenerated === true)
    ).toHaveLength(2);

    unsubscribe();
  });
});
