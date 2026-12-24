/**
 * User Identity & Presence Utilities
 * Handles display names, colors, and user IDs
 * Per-tab identity via sessionStorage; name prefilled from localStorage
 */

// Generate a consistent color from a string (user ID)
export function stringToColor(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 65%, 45%)`;
}

// Generate a lighter version for cursor background
export function stringToLightColor(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 65%, 85%)`;
}

// Generate a unique user ID per tab (sessionStorage)
export function getOrCreateUserId(): string {
  if (typeof window === 'undefined') {
    return `user-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  let userId = sessionStorage.getItem('weave-user-id');
  if (!userId) {
    userId = `user-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem('weave-user-id', userId);
  }
  return userId;
}

// Get or prompt for display name (inline modal, not browser prompt)
// Name is prefilled from localStorage but stored per-tab in sessionStorage
export function getOrPromptDisplayName(): string {
  if (typeof window === 'undefined') {
    return 'Anonymous';
  }

  let name = sessionStorage.getItem('weave-display-name');
  if (!name) {
    // Prefill from localStorage (shared across tabs)
    const savedName = localStorage.getItem('weave-display-name');
    name = savedName || 'Anonymous';
    sessionStorage.setItem('weave-display-name', name);
  }
  return name;
}

// Show inline name modal (call from component, not during module init)
export function showNameModal(
  currentName: string,
  onSave: (name: string) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  // Create modal overlay
  const overlay = document.createElement('div');
  overlay.style.cssText = `
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: var(--bg-overlay, rgba(0, 0, 0, 0.5));
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10000;
    font-family: system-ui, -apple-system, sans-serif;
  `;

  const modal = document.createElement('div');
  modal.style.cssText = `
    background: var(--bg-surface-elevated, white);
    color: var(--text-primary, #1f2937);
    border: 1px solid var(--border-color, #e0e0e0);
    padding: 24px;
    border-radius: 12px;
    box-shadow: var(--shadow-lg, 0 20px 40px rgba(0,0,0,0.2));
    min-width: 320px;
    max-width: 90vw;
  `;

  modal.innerHTML = `
    <h2 style="margin: 0 0 16px; font-size: 18px; font-weight: 600; color: var(--text-primary, #1f2937);">Enter your display name</h2>
    <input
      type="text"
      id="weave-name-input"
      value="${currentName}"
      style="
        width: 100%;
        padding: 10px 12px;
        font-size: 16px;
        background: var(--input-bg, white);
        color: var(--text-primary, #1f2937);
        caret-color: var(--text-primary, #1f2937);
        border: 1px solid var(--border-input, #ddd);
        border-radius: 8px;
        box-sizing: border-box;
        outline: none;
      "
      placeholder="Your name"
      autocomplete="off"
    />
    <div style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px;">
      <button
        id="weave-name-save"
        style="
          padding: 10px 20px;
          background: var(--accent-bg, #157a67);
          color: var(--accent-on-bg, white);
          border: none;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 500;
          cursor: pointer;
        "
      >
        Continue
      </button>
    </div>
  `;

  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  const input = modal.querySelector<HTMLInputElement>('#weave-name-input')!;
  const saveBtn = modal.querySelector<HTMLButtonElement>('#weave-name-save')!;

  // Focus and select
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });

  const handleSave = () => {
    const name = input.value.trim() || 'Anonymous';
    sessionStorage.setItem('weave-display-name', name);
    localStorage.setItem('weave-display-name', name); // Also update shared
    onSave(name);
    cleanup();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') handleSave();
    if (e.key === 'Escape') cleanup();
  };

  const cleanup = () => {
    document.removeEventListener('keydown', handleKeyDown);
    overlay.remove();
  };

  saveBtn.addEventListener('click', handleSave);
  document.addEventListener('keydown', handleKeyDown);

  // Click outside to close (but save)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handleSave();
  });

  return cleanup;
}

// Clear user identity (for testing)
export function clearUserIdentity(): void {
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem('weave-user-id');
    sessionStorage.removeItem('weave-display-name');
    localStorage.removeItem('weave-display-name');
  }
}

// Get user's color
export function getUserColor(): string {
  const userId = getOrCreateUserId();
  return stringToColor(userId);
}

// Get user's light color
export function getUserLightColor(): string {
  const userId = getOrCreateUserId();
  return stringToLightColor(userId);
}

// Get current user's presence data
export function getLocalPresence(): {
  userId: string;
  name: string;
  color: string;
  lightColor: string;
} {
  const userId = getOrCreateUserId();
  const name = getOrPromptDisplayName();
  return {
    userId,
    name,
    color: stringToColor(userId),
    lightColor: stringToLightColor(userId),
  };
}