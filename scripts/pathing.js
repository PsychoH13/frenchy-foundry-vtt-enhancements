import { MODULE_ID } from "./logic.js";

const PATH_ACTIONS = Object.freeze(["placeWaypoint", "removeWaypoint", "cancelPath"]);
const KEYBINDING_MODIFIERS = new Set(["Control", "Shift", "Alt"]);

/** Editable defaults. A missing list means "use these"; an empty list means the binding was cleared. */
export const DEFAULT_PATH_BINDINGS = Object.freeze({
  placeWaypoint: Object.freeze([Object.freeze({ key: "KeyG", modifiers: Object.freeze([]) })]),
  removeWaypoint: Object.freeze([Object.freeze({ key: "KeyV", modifiers: Object.freeze([]) })]),
  cancelPath: Object.freeze([Object.freeze({ key: "Escape", modifiers: Object.freeze([]) })]),
});

let warnedUnsupported = false;
let applyingPathBindings = false;
let pathBindingsHooked = false;
let pathBindingSave = Promise.resolve();

function keysEnabled() {
  return game.settings.get(MODULE_ID, "pathKeys");
}

function draggedToken() {
  const layer = canvas.tokens;
  if (!layer)
    return null;

  if (layer._draggedToken?.isDragged)
    return layer._draggedToken;

  return layer.controlled?.find((token) => token.isDragged)
    ?? layer.placeables?.find((token) => token.isDragged)
    ?? null;
}

function cursorPoint() {
  if (canvas.mousePosition)
    return canvas.mousePosition;

  const pointer = canvas.app?.renderer?.events?.pointer;
  if (!pointer || !canvas.stage?.worldTransform)
    return null;

  return canvas.stage.worldTransform.applyInverse(pointer.global);
}

function shiftDown() {
  const key = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS.SHIFT;
  return game.keyboard.isModifierActive(key);
}

function unsupported(token, method) {
  if (typeof token?.[method] === "function")
    return false;

  if (!warnedUnsupported && ui.notifications) {
    warnedUnsupported = true;
    ui.notifications.warn(game.i18n.localize("FRENCHY.notify.pathUnsupported"));
  }

  return true;
}

function runPathChange(token, method, invoke) {
  if (unsupported(token, method))
    return true;

  try {
    invoke();
    return true;
  } catch (error) {
    console.error(`${MODULE_ID} | ${method} failed.`, error);
    return true;
  }
}

function placeWaypoint() {
  if (!keysEnabled())
    return false;

  const token = draggedToken();
  if (!token)
    return false;

  const point = cursorPoint();
  if (!point)
    return false;

  return runPathChange(token, "_addDragWaypoint", () => {
    token._addDragWaypoint(point, { snap: !shiftDown() });
  });
}

function removeWaypoint() {
  if (!keysEnabled())
    return false;

  const token = draggedToken();
  if (!token)
    return false;

  return runPathChange(token, "_removeDragWaypoint", () => {
    token._removeDragWaypoint();
  });
}

function cancelPath() {
  if (!keysEnabled())
    return false;

  const token = draggedToken();
  if (!token)
    return false;

  // This build's cancel method takes no event. A keyboard event has no
  // interactionData, so the drag-cancel handler cannot be reused here.
  if (typeof token._triggerDragLeftCancel !== "function")
    return false;

  return runPathChange(token, "_triggerDragLeftCancel", () => {
    token._triggerDragLeftCancel();
  });
}

/**
 * @param {unknown} binding
 * @returns {{key: string, modifiers: string[]}|null}
 */
function normalizeBinding(binding) {
  if (!binding || typeof binding !== "object" || typeof binding.key !== "string" || !binding.key)
    return null;

  const modifiers = Array.isArray(binding.modifiers)
    ? binding.modifiers.filter((modifier) => KEYBINDING_MODIFIERS.has(modifier))
    : [];
  return { key: binding.key, modifiers };
}

/**
 * Fill any missing action from the module defaults. An empty array is kept, so a cleared binding stays cleared.
 * @param {unknown} value
 * @returns {Record<string, {key: string, modifiers: string[]}[]>}
 */
export function normalizePathBindings(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const result = {};
  for (const action of PATH_ACTIONS) {
    const raw = source[action];
    if (!Array.isArray(raw)) {
      result[action] = DEFAULT_PATH_BINDINGS[action].map((binding) => ({
        key: binding.key,
        modifiers: [...binding.modifiers],
      }));
      continue;
    }

    result[action] = raw.flatMap((binding) => {
      const normalized = normalizeBinding(binding);
      return normalized ? [normalized] : [];
    });
  }
  return result;
}

/**
 * Read the three module actions out of Foundry's client keybinding map.
 * A missing entry uses the module default. An empty array stays empty.
 * @param {unknown} mapping
 */
export function pathBindingsFromCore(mapping) {
  const source = {};
  if (mapping && typeof mapping === "object" && !Array.isArray(mapping)) {
    for (const action of PATH_ACTIONS) {
      const stored = mapping[`${MODULE_ID}.${action}`];
      if (Array.isArray(stored))
        source[action] = stored;
    }
  }
  return normalizePathBindings(source);
}

/**
 * @param {{key: string, modifiers: string[]}[]} bindings
 */
function bindingSignature(bindings) {
  return JSON.stringify(bindings.map((binding) => ({
    key: binding.key,
    modifiers: [...binding.modifiers].sort(),
  })));
}

/**
 * @param {Record<string, {key: string, modifiers: string[]}[]>} left
 * @param {Record<string, {key: string, modifiers: string[]}[]>} right
 */
export function samePathBindings(left, right) {
  return PATH_ACTIONS.every((action) => bindingSignature(left[action] ?? []) === bindingSignature(right[action] ?? []));
}

export function registerPathSettings() {
  game.settings.register(MODULE_ID, "pathKeys", {
    name: "FRENCHY.settings.pathKeys",
    hint: "FRENCHY.settings.pathKeysHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
  });

  // Foundry's Configure Controls store is per browser. This copy is per user.
  game.settings.register(MODULE_ID, "pathKeybindings", {
    scope: "user",
    config: false,
    type: Object,
    default: normalizePathBindings(null),
  });
}

export function registerPathKeybindings() {
  const precedence = CONST.KEYBINDING_PRECEDENCE.PRIORITY;
  const bindings = normalizePathBindings(null);

  game.keybindings.register(MODULE_ID, "placeWaypoint", {
    name: "FRENCHY.keys.place",
    hint: "FRENCHY.keys.placeHint",
    editable: bindings.placeWaypoint,
    precedence,
    repeat: false,
    onDown: () => placeWaypoint(),
  });

  game.keybindings.register(MODULE_ID, "removeWaypoint", {
    name: "FRENCHY.keys.remove",
    hint: "FRENCHY.keys.removeHint",
    editable: bindings.removeWaypoint,
    precedence,
    repeat: false,
    onDown: () => removeWaypoint(),
  });

  game.keybindings.register(MODULE_ID, "cancelPath", {
    name: "FRENCHY.keys.cancel",
    hint: "FRENCHY.keys.cancelHint",
    editable: bindings.cancelPath,
    precedence,
    repeat: false,
    onDown: () => cancelPath(),
  });
}

/**
 * Copy a Configure Controls edit of these three actions onto the logged-in user.
 * @param {unknown} mapping
 */
function rememberPathBindings(mapping) {
  const next = pathBindingsFromCore(mapping);
  // Configure Controls saves one action at a time. Keep the writes in order so an
  // earlier snapshot cannot land after a later one.
  pathBindingSave = pathBindingSave.then(async () => {
    const current = normalizePathBindings(game.settings.get(MODULE_ID, "pathKeybindings"));
    if (samePathBindings(next, current))
      return;

    await game.settings.set(MODULE_ID, "pathKeybindings", next);
  }).catch((error) => {
    console.error(`${MODULE_ID} | Could not store path keybindings for this user.`, error);
  });
}

/**
 * Write this user's three bindings into Foundry's client keybinding map.
 * One write reinitializes every binding, and the flag stops that write from saving back over itself.
 */
async function applyPathBindings() {
  const desired = normalizePathBindings(game.settings.get(MODULE_ID, "pathKeybindings"));
  const mapping = game.settings.get("core", "keybindings");
  if (samePathBindings(desired, pathBindingsFromCore(mapping)))
    return;

  const next = mapping && typeof mapping === "object" && !Array.isArray(mapping) ? { ...mapping } : {};
  for (const action of PATH_ACTIONS) {
    next[`${MODULE_ID}.${action}`] = desired[action].map((binding) => ({
      key: binding.key,
      modifiers: [...binding.modifiers],
    }));
  }

  applyingPathBindings = true;
  try {
    await game.settings.set("core", "keybindings", next);
  } catch (error) {
    console.error(`${MODULE_ID} | Could not apply this user's path keybindings.`, error);
  } finally {
    applyingPathBindings = false;
  }
}

/** Apply the logged-in user's waypoint keys. Call this from the ready hook. */
export function activatePathKeybindings() {
  if (!pathBindingsHooked) {
    pathBindingsHooked = true;
    Hooks.on("clientSettingChanged", (key, value) => {
      if (key !== "core.keybindings" || applyingPathBindings)
        return;

      rememberPathBindings(value);
    });
  }

  return applyPathBindings();
}
