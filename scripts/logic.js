/**
 * Pure decision helpers for Frenchy's Enhancements.
 * No Foundry globals, so the rules can be tested outside the client.
 */

export const MODULE_ID = "frenchy-enhancements";

/** Highest priority first. The first exact modifier match wins. */
export const ACTION_ORDER = Object.freeze([
  "preciseRotate",
  "snapRotate",
  "panHorizontal",
  "pan",
  "zoom",
]);

export const MODIFIERS = Object.freeze(["shift", "ctrl", "alt", "meta"]);

/**
 * Foundry's own wheel: zoom with no modifier, Ctrl for the small rotation,
 * Shift for the snapped rotation. Pan is not a Foundry wheel action, so those
 * rows start off. Their modifiers stay free of the three Foundry bindings.
 * Pinch gestures are handled separately and always count as zoom.
 */
export const DEFAULT_SCROLL_ACTIONS = Object.freeze({
  preciseRotate: Object.freeze({ enabled: true, shift: false, ctrl: true, alt: false, meta: false }),
  snapRotate: Object.freeze({ enabled: true, shift: true, ctrl: false, alt: false, meta: false }),
  panHorizontal: Object.freeze({ enabled: false, shift: false, ctrl: false, alt: true, meta: false }),
  pan: Object.freeze({ enabled: false, shift: true, ctrl: false, alt: true, meta: false }),
  zoom: Object.freeze({ enabled: true, shift: false, ctrl: false, alt: false, meta: false }),
});

export const DOM_DELTA_PIXEL = 0;
export const DOM_DELTA_LINE = 1;
export const DOM_DELTA_PAGE = 2;

/**
 * @param {object|null|undefined} value
 * @returns {Record<string, {enabled: boolean, shift: boolean, ctrl: boolean, alt: boolean, meta: boolean}>}
 */
export function normalizeActions(value) {
  const source = value && typeof value === "object" ? value : {};
  const normalized = {};
  for (const id of ACTION_ORDER) {
    const defaults = DEFAULT_SCROLL_ACTIONS[id];
    const current = source[id] && typeof source[id] === "object" ? source[id] : {};
    normalized[id] = {
      enabled: Boolean(current.enabled ?? defaults.enabled),
      shift: Boolean(current.shift ?? defaults.shift),
      ctrl: Boolean(current.ctrl ?? defaults.ctrl),
      alt: Boolean(current.alt ?? defaults.alt),
      meta: Boolean(current.meta ?? defaults.meta),
    };
  }
  return normalized;
}

/**
 * Exact modifier signature. Unchecked modifiers must be up.
 * @param {{shift?: boolean, ctrl?: boolean, alt?: boolean, meta?: boolean}} flags
 */
export function modifierSignature(flags) {
  return MODIFIERS.filter((key) => Boolean(flags?.[key])).join("+");
}

/**
 * @param {ReturnType<typeof normalizeActions>} actions
 * @param {{shift?: boolean, ctrl?: boolean, alt?: boolean, meta?: boolean}} held
 * @returns {string|null}
 */
export function findMatchingAction(actions, held) {
  const heldSignature = modifierSignature(held);
  for (const id of ACTION_ORDER) {
    const action = actions[id];
    if (!action?.enabled)
      continue;

    if (modifierSignature(action) === heldSignature)
      return id;
  }

  return null;
}

/**
 * Enabled actions that share one exact modifier signature.
 * @param {ReturnType<typeof normalizeActions>} actions
 * @returns {{signature: string, ids: string[]}[]}
 */
export function findConflicts(actions) {
  const groups = new Map();
  for (const id of ACTION_ORDER) {
    const action = actions[id];
    if (!action?.enabled)
      continue;

    const signature = modifierSignature(action);
    const list = groups.get(signature);
    if (list)
      list.push(id);
    else
      groups.set(signature, [id]);
  }

  const conflicts = [];
  for (const [signature, ids] of groups) {
    if (ids.length > 1)
      conflicts.push({ signature, ids });
  }

  return conflicts;
}

/**
 * A trackpad pinch sets ctrlKey on the wheel event without the Control key being down.
 * @param {boolean} eventCtrlKey
 * @param {boolean} keyboardControl
 */
export function isPinchGesture(eventCtrlKey, keyboardControl) {
  return Boolean(eventCtrlKey) && !keyboardControl;
}

/**
 * Convert a wheel delta into mouse-notch units.
 * Chrome mice report pixels (about 100 per notch). Firefox mice report lines.
 * @param {number} delta
 * @param {number} deltaMode
 */
export function wheelNotches(delta, deltaMode) {
  if (!delta)
    return 0;

  if (deltaMode === DOM_DELTA_LINE)
    return delta;

  if (deltaMode === DOM_DELTA_PAGE)
    return Math.sign(delta);

  return delta / 100;
}

/**
 * Convert a wheel delta into screen pixels for panning.
 * @param {number} delta
 * @param {number} deltaMode
 */
export function panDistance(delta, deltaMode) {
  if (!delta)
    return 0;
  if (deltaMode === DOM_DELTA_LINE)
    return delta * 100;

  if (deltaMode === DOM_DELTA_PAGE)
    return Math.sign(delta) * 800;

  return delta;
}

/**
 * Vertical wheel input used by the horizontal-pan action.
 * A pure vertical wheel (a mouse) is remapped onto X. A mostly-horizontal
 * wheel keeps its own X delta.
 * @param {number} deltaX
 * @param {number} deltaY
 * @param {number} deltaMode
 */
export function horizontalPanDistance(deltaX, deltaY, deltaMode) {
  const dx = panDistance(deltaX, deltaMode);
  const dy = panDistance(deltaY, deltaMode);
  if (Math.abs(dx) < 1)
    return dy;

  if (Math.abs(dx) >= Math.abs(dy))
    return dx;

  return dy;
}

/**
 * @param {number} current
 * @param {number} notches Positive notches zoom out, matching the wheel's deltaY sign.
 * @param {number} speed
 * @param {number} min
 * @param {number} max
 */
export function nextZoomScale(current, notches, speed, min, max) {
  const ratio = 1.05 ** (-notches * speed);
  const target = current * ratio;
  return Math.min(max, Math.max(min, target));
}

/**
 * New canvas pivot that keeps the world point under the cursor fixed.
 * @param {{x: number, y: number}} pivot
 * @param {{x: number, y: number}} cursor
 * @param {number} currentScale
 * @param {number} targetScale
 */
export function pivotKeepingCursor(pivot, cursor, currentScale, targetScale) {
  if (!currentScale || targetScale === currentScale) {
    return {
      x: pivot.x,
      y: pivot.y,
    };
  }

  const factor = currentScale / targetScale;
  return {
    x: cursor.x - (cursor.x - pivot.x) * factor,
    y: cursor.y - (cursor.y - pivot.y) * factor,
  };
}

/**
 * Sidebar tabs popped out with a right-click use an id such as "chat-popout".
 * A single chat-message window uses an id such as "chat-popout-abc" and is not one of these.
 * @param {string} id
 */
export function isSidebarPopoutId(id) {
  return typeof id === "string" && id.endsWith("-popout");
}

/**
 * True for a window whose collapsed and expanded positions should be tracked.
 * Application v2 windows opt in with `options.window`. Actor sheets, item sheets,
 * and other Application v1 pop-outs have no `window` block; they opt in with
 * `popOut` and `minimizable`. Frameless bars, such as the token action HUD, do not.
 * @param {object|null|undefined} options
 * @param {string} id
 * @param {boolean} [core=false] Core shells such as the sidebar and hotbar.
 */
export function managesWindow(options, id, core = false) {
  if (core || !id)
    return false;

  const windowOptions = options?.window;
  if (windowOptions) {
    if (!windowOptions.positioned)
      return false;

    if (windowOptions.minimizable === false)
      return false;

    if (windowOptions.frame === false)
      return false;

    return true;
  }

  if (!options || options.popOut === false || options.minimizable === false)
    return false;

  return true;
}

/**
 * Actor and item sheets should reopen at the size set during this page load.
 * @param {string|undefined} baseApplication
 * @param {string|undefined} documentName
 */
export function sheetKeepsSize(baseApplication, documentName) {
  if (baseApplication === "ActorSheet" || baseApplication === "ItemSheet")
    return true;

  return documentName === "Actor" || documentName === "Item";
}

/**
 * True when a position update names a real width and height.
 * Foundry uses "auto" while it is still measuring the popout's contents.
 * @param {{width?: number|string, height?: number|string}|null|undefined} position
 */
export function hasExplicitWindowSize(position) {
  const width = Number(position?.width);
  const height = Number(position?.height);
  return Number.isFinite(width) && Number.isFinite(height) && width >= 1 && height >= 1;
}

/**
 * A complete on-screen box. Incomplete or automatic sizes are ignored.
 * @param {{left?: number, top?: number, width?: number|string, height?: number|string}|null|undefined} position
 * @returns {{left: number, top: number, width: number, height: number}|null}
 */
export function explicitWindowBox(position) {
  if (!hasExplicitWindowSize(position))
    return null;

  const left = Number(position.left);
  const top = Number(position.top);
  if (!Number.isFinite(left) || !Number.isFinite(top))
    return null;

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(Number(position.width)),
    height: Math.round(Number(position.height)),
  };
}

/**
 * Top-left of a window centered in the viewport, kept on screen by `margin`.
 */
export function centeredOrigin(width, height, viewportWidth, viewportHeight, margin = 8) {
  const safeWidth = Number.isFinite(width) ? width : 0;
  const safeHeight = Number.isFinite(height) ? height : 0;
  return {
    left: Math.max(margin, Math.round((viewportWidth - safeWidth) / 2)),
    top: Math.max(margin, Math.round((viewportHeight - safeHeight) / 2)),
  };
}

/**
 * Whole snap steps accumulated from fractional trackpad notches.
 * The remainder stays in the accumulator.
 * @param {number} accumulator
 * @param {number} notches
 * @returns {{steps: number, accumulator: number}}
 */
export function accumulateSnapSteps(accumulator, notches) {
  const total = accumulator + notches;
  if (Math.abs(total) < 1)
    return { steps: 0, accumulator: total };

  const steps = Math.trunc(total);
  return { steps, accumulator: total - steps };
}

/**
 * Notches from the wheel axis that actually moved.
 * Holding Shift makes browsers report a vertical wheel on deltaX.
 * @param {number} deltaX
 * @param {number} deltaY
 * @param {number} deltaMode
 */
export function dominantWheelNotches(deltaX, deltaY, deltaMode) {
  const horizontal = wheelNotches(deltaX, deltaMode);
  const vertical = wheelNotches(deltaY, deltaMode);
  if (Math.abs(horizontal) > Math.abs(vertical))
    return horizontal;

  return vertical;
}

function wrapDegrees(degrees) {
  return ((degrees % 360) + 360) % 360;
}

/**
 * Facing after `steps` snap increments. Positive steps turn clockwise, matching Foundry.
 * A facing that is already on an increment moves to the next one.
 * @param {number} current
 * @param {number} steps
 * @param {number} [increment]
 */
export function nextSnapRotation(current, steps, increment = 45) {
  const span = Math.abs(Number(increment)) || 45;
  const move = Math.trunc(Number(steps) || 0);
  const normalized = wrapDegrees(Number(current) || 0);
  if (!move)
    return normalized;

  const quotient = normalized / span;
  const index = move > 0
    ? Math.floor(quotient + 1e-4) + move
    : Math.ceil(quotient - 1e-4) + move;
  return wrapDegrees(index * span);
}

/**
 * Signed degree change that lands on `nextSnapRotation`.
 * The sign follows `steps`, including when the angle wraps past 0°.
 * @param {number} current
 * @param {number} steps
 * @param {number} [increment]
 */
export function snapRotationDelta(current, steps, increment = 45) {
  const move = Math.trunc(Number(steps) || 0);
  if (!move)
    return 0;

  const from = wrapDegrees(Number(current) || 0);
  const to = nextSnapRotation(from, move, increment);
  let delta = to - from;
  if (move > 0 && delta <= 0)
    delta += 360;

  if (move < 0 && delta >= 0)
    delta -= 360;

  return delta;
}
