import {
  accumulateSnapSteps,
  ACTION_ORDER,
  dominantWheelNotches,
  findConflicts,
  findMatchingAction,
  horizontalPanDistance,
  isPinchGesture,
  MODULE_ID,
  nextSnapRotation,
  nextZoomScale,
  normalizeActions,
  panDistance,
  pivotKeepingCursor,
  snapRotationDelta,
  wheelNotches,
} from "./logic.js";

const ACTION_LABELS = {
  preciseRotate: "FRENCHY.actions.preciseRotate",
  snapRotate: "FRENCHY.actions.snapRotate",
  panHorizontal: "FRENCHY.actions.panHorizontal",
  pan: "FRENCHY.actions.pan",
  zoom: "FRENCHY.actions.zoom",
};

let snapAccumulator = 0;
let lastConflictKey = "";

function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

function actions() {
  return normalizeActions(setting("scrollActions"));
}

// Foundry's CONTROL modifier includes Command and the Windows key, and it has
// no Meta entry. Read those codes directly so the Meta checkbox stays distinct.
const CONTROL_CODES = ["ControlLeft", "ControlRight"];
const META_CODES = ["MetaLeft", "MetaRight", "Meta", "OsLeft", "OsRight"];

function codeDown(codes) {
  const down = game.keyboard?.downKeys;
  if (!down)
    return false;

  return codes.some((code) => down.has(code));
}

function heldModifiers() {
  const keyboard = game.keyboard;
  return {
    shift: Boolean(keyboard?.isModifierActive("SHIFT")),
    ctrl: codeDown(CONTROL_CODES),
    alt: Boolean(keyboard?.isModifierActive("ALT")),
    meta: codeDown(META_CODES),
  };
}

function label(actionId) {
  return game.i18n.localize(ACTION_LABELS[actionId] ?? actionId);
}

export function describeSignature(signature) {
  if (!signature)
    return game.i18n.localize("FRENCHY.scroll.none");

  return signature
    .split("+")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" + ");
}

export function conflictText(conflicts) {
  return conflicts.map((conflict) => {
    const names = conflict.ids.map(label).join(", ");
    return game.i18n.format("FRENCHY.scroll.conflict", { actions: names });
  });
}

export function warnAboutConflicts(conflicts, { force = false } = {}) {
  const key = JSON.stringify(conflicts);
  if (!force && key === lastConflictKey)
    return;

  lastConflictKey = key;
  if (!conflicts.length || !ui.notifications)
    return;

  for (const conflict of conflicts) {
    const names = conflict.ids.map(label);
    ui.notifications.warn(game.i18n.format("FRENCHY.notify.conflict", {
      actions: names.join(", "),
      signature: describeSignature(conflict.signature),
      winner: names[0],
    }));
  }
}

function overBoard(event) {
  if (!canvas?.ready)
    return false;

  const hover = document.elementFromPoint(event.clientX, event.clientY);
  return Boolean(hover && hover.id === "board");
}

function dragOrMeasureInProgress() {
  const tokens = canvas.tokens?.placeables ?? [];
  if (tokens.some((token) => token.isDragged))
    return true;

  const ruler = canvas.controls?.ruler;
  return Boolean(ruler?.active);
}

function onWheel(event) {
  if (!setting("scrollActionsEnabled"))
    return;

  if (!overBoard(event))
    return;

  // Elevation and measurement keep the core wheel behavior.
  if (dragOrMeasureInProgress())
    return;

  event.preventDefault();
  event.stopImmediatePropagation();

  const held = heldModifiers();
  const configured = actions();
  const pinch = isPinchGesture(event.ctrlKey, held.ctrl);
  // A pinch is not a Ctrl keypress. It zooms only when Zoom is enabled.
  const actionId = pinch
    ? (configured.zoom?.enabled ? "zoom" : null)
    : findMatchingAction(configured, held);
  if (actionId !== "snapRotate")
    commandedSnapAngles.clear();
  if (!actionId)
    return;

  try {
    if (actionId === "snapRotate")
      performSnapRotate(event);
    else {
      snapAccumulator = 0;
      if (actionId === "preciseRotate")
        performPreciseRotate(event);
      else if (actionId === "panHorizontal")
        performHorizontalPan(event);
      else if (actionId === "pan")
        performPan(event);
      else if (actionId === "zoom")
        performZoom(event);
    }
  } catch (error) {
    console.error(`${MODULE_ID} | Scroll action "${actionId}" failed.`, error);
  }
}

const SNAP_DEGREES = 45;

let queuedDelta = 0;
let queuedSnap = 0;
let rotateTimer = 0;

// The facing we last told a token to snap to. Foundry applies that update
// asynchronously, so the document can still show the previous facing.
const commandedSnapAngles = new Map();

function rotationTargets() {
  const layer = canvas.activeLayer;
  if (!layer || layer.options?.rotatableObjects === false)
    return [];

  const locked = (object) => Boolean(object?.document?.locked);
  if (layer.options?.controllableObjects && layer.controlled?.length)
    return layer.controlled.filter((object) => !locked(object));

  if (layer.hover && !locked(layer.hover))
    return [layer.hover];

  return [];
}

function writesDirection(object) {
  const schema = object?.document?.schema;
  return Boolean(schema?.has?.("direction") && !schema.has("rotation"));
}

function currentAngle(object) {
  const document = object?.document;
  if (writesDirection(object))
    return document?.direction ?? 0;

  return document?.rotation ?? 0;
}

function watchRotation(pending) {
  pending?.catch?.((error) => {
    console.error(`${MODULE_ID} | Rotation failed.`, error);
  });
}

function rotateIndividuals(targets, delta, snap) {
  for (const object of targets) {
    if (typeof object.rotate !== "function")
      continue;

    watchRotation(object.rotate(currentAngle(object) + delta, snap));
  }
}

function rotateTargets(targets, delta, snap) {
  const layer = canvas.activeLayer;
  if (!targets.length || !layer)
    return;

  const individual = targets.filter(writesDirection);
  const grouped = targets.filter((object) => !writesDirection(object));
  if (grouped.length && typeof layer.rotateMany === "function") {
    watchRotation(layer.rotateMany({
      delta,
      snap,
      ids: grouped.map((object) => object.id),
    }));
  } else {
    rotateIndividuals(grouped, delta, snap);
  }

  rotateIndividuals(individual, delta, snap);
}

function normalizeDegrees(degrees) {
  if (typeof Math.normalizeDegrees === "function")
    return Math.normalizeDegrees(degrees);

  return ((degrees % 360) + 360) % 360;
}

function foundryWheelEvent(event, signedDelta, shiftKey) {
  const sign = Math.sign(signedDelta) || 0;
  const delta = sign * (Math.abs(event.deltaY) || 1);
  return {
    delta,
    deltaX: event.deltaX,
    deltaY: delta,
    deltaMode: event.deltaMode,
    shiftKey: Boolean(shiftKey),
    altKey: Boolean(event.altKey),
    ctrlKey: false,
    metaKey: Boolean(event.metaKey),
    clientX: event.clientX,
    clientY: event.clientY,
    preventDefault() {},
    stopPropagation() {},
  };
}

function rotateTokenPlacement(layer, event, delta, snap) {
  const placement = layer?._placementContext;
  if (!placement?.previews)
    return false;

  const { previews, index, allowRotation, onRotate, onChange } = placement;
  if (!allowRotation) {
    if (!placement.rotationNotification && ui.notifications) {
      ui.notifications.warn("TOKEN.NOTIFICATIONS.PlacedTokenRotationNotAllowed", { localize: true });
      placement.rotationNotification = true;
    }
    return true;
  }

  const preview = previews[index];
  const document = preview?.document;
  if (!document?.updateSource)
    return true;

  const count = previews.length;
  const source = document._source ?? {};
  const prior = {
    x: source.x,
    y: source.y,
    elevation: source.elevation,
    width: source.width,
    height: source.height,
    depth: source.depth,
    shape: source.shape,
    level: source.level,
    rotation: source.rotation,
  };
  const precise = snap <= 0;
  const allow = !onRotate || onRotate({ event, preview, document, index, count, precise }) !== false;
  if (allow) {
    const steps = snap > 0 ? (Math.trunc(delta / snap) || Math.sign(delta)) : 0;
    const next = snap > 0
      ? nextSnapRotation(document.rotation ?? 0, steps, snap)
      : (document.rotation ?? 0) + delta;
    document.updateSource({ rotation: normalizeDegrees(next) });
    preview.renderFlags?.set({ refreshRotation: true });
  }

  const TokenDocument = document.constructor;
  const moved = typeof TokenDocument.arePositionsEqual === "function"
    && !TokenDocument.arePositionsEqual(document._source, prior);
  if (onChange && (moved || document._source?.rotation !== prior.rotation))
    onChange({ preview, document, index, count });

  return true;
}

function delegateRegionPlacement(layer, event, delta, shiftKey) {
  const regions = canvas.regions;
  if (layer !== canvas.tokens || !regions?._placementContext)
    return false;

  if (typeof regions._onMouseWheel !== "function")
    return false;

  regions._onMouseWheel(foundryWheelEvent(event, delta, shiftKey));
  return true;
}

function delegateShapeWheel(layer, event, delta, shiftKey) {
  // Drawings, tiles, lights, sounds, and regions rotate a hovered shape through
  // a preview. rotateMany would write a rotation field those documents do not use.
  if (typeof layer?._updateMouseWheelShape !== "function")
    return false;

  if (typeof layer._onMouseWheel !== "function")
    return false;

  layer._onMouseWheel(foundryWheelEvent(event, delta, shiftKey));
  return true;
}

function rotationLayerReady() {
  const layer = canvas.activeLayer;
  if (!layer || layer.options?.rotatableObjects === false || layer.preview?.children?.length)
    return null;

  return layer;
}

function flushRotate() {
  if (rotateTimer) {
    window.clearTimeout(rotateTimer);
    rotateTimer = 0;
  }

  const delta = queuedDelta;
  const snap = queuedSnap;
  queuedDelta = 0;
  if (!delta || !rotationLayerReady())
    return;

  try {
    rotateTargets(rotationTargets(), delta, snap);
  } catch (error) {
    console.error(`${MODULE_ID} | Scroll rotation failed.`, error);
  }
}

function queueRotate(delta, snap) {
  if (!delta)
    return;

  if (rotateTimer && queuedSnap !== snap && queuedDelta)
    flushRotate();

  queuedDelta += delta;
  queuedSnap = snap;
  if (rotateTimer)
    return;

  flushRotate();
  rotateTimer = window.setTimeout(() => {
    rotateTimer = 0;
    flushRotate();
  }, 100);
}

function snapOrigin(object) {
  const commanded = commandedSnapAngles.get(object.id);
  if (Number.isFinite(commanded))
    return commanded;

  return normalizeDegrees(currentAngle(object));
}

function applySnapSteps(steps) {
  const layer = canvas.activeLayer;
  const targets = rotationTargets();
  if (!steps || !targets.length || !layer)
    return;

  const rotations = [];
  const directional = [];
  for (const object of targets) {
    const next = nextSnapRotation(snapOrigin(object), steps, SNAP_DEGREES);
    commandedSnapAngles.set(object.id, next);
    if (writesDirection(object))
      directional.push([object, next]);
    else if (object.id)
      rotations.push({ _id: object.id, rotation: next });
  }

  // Skip Foundry's rotation tween. While that tween runs it writes the
  // in-between angle back onto the token, and the next wheel notch then
  // aims at the same increment instead of the following one.
  const context = { animate: false };
  if (rotations.length && canvas.scene?.updateEmbeddedDocuments) {
    watchRotation(canvas.scene.updateEmbeddedDocuments(
      layer.constructor.documentName,
      rotations,
      context,
    ));
  }

  for (const [object, direction] of directional) {
    if (typeof object.document?.update === "function")
      watchRotation(object.document.update({ direction }, context));
  }
}

function rotateWheel(event, delta, snap) {
  const layer = canvas.activeLayer;
  if (!layer || !delta)
    return;

  if (rotateTokenPlacement(layer, event, delta, snap))
    return;

  if (delegateRegionPlacement(layer, event, delta, snap > 0))
    return;

  if (delegateShapeWheel(layer, event, delta, snap > 0))
    return;

  // A placement or drag preview is not a saved document.
  if (layer.preview?.children?.length)
    return;

  if (layer.options?.rotatableObjects === false)
    return;

  queueRotate(delta, snap);
}

function performPreciseRotate(event) {
  const notches = wheelNotches(event.deltaY, event.deltaMode);
  if (!notches)
    return;

  const step = Number(setting("preciseRotateStep")) || 5;
  rotateWheel(event, notches * step, 0);
}

function performSnapRotate(event) {
  // Shift turns a vertical wheel into deltaX. Use whichever axis carried the gesture.
  const notches = dominantWheelNotches(event.deltaX, event.deltaY, event.deltaMode);
  const accumulated = accumulateSnapSteps(snapAccumulator, notches);
  snapAccumulator = accumulated.accumulator;
  if (!accumulated.steps)
    return;

  const layer = canvas.activeLayer;
  if (!layer)
    return;

  const delta = accumulated.steps * SNAP_DEGREES;
  if (rotateTokenPlacement(layer, event, delta, SNAP_DEGREES)) {
    commandedSnapAngles.clear();
    return;
  }

  if (delegateRegionPlacement(layer, event, delta, true))
    return;

  if (delegateShapeWheel(layer, event, delta, true))
    return;

  if (layer.preview?.children?.length || layer.options?.rotatableObjects === false)
    return;

  applySnapSteps(accumulated.steps);
}

function panCanvas(deltaX, deltaY) {
  if (!deltaX && !deltaY) return;
  const speed = Number(setting("panSpeed")) || 1;
  const scale = canvas.stage?.scale?.x || 1;
  const distance = speed / scale;
  canvas.pan({
    x: canvas.stage.pivot.x + deltaX * distance,
    y: canvas.stage.pivot.y + deltaY * distance,
  });
}

function performPan(event) {
  const invert = setting("invertVerticalPan") ? -1 : 1;
  panCanvas(
    panDistance(event.deltaX, event.deltaMode),
    panDistance(event.deltaY, event.deltaMode) * invert,
  );
}

function performHorizontalPan(event) {
  panCanvas(horizontalPanDistance(event.deltaX, event.deltaY, event.deltaMode), 0);
}

function performZoom(event) {
  const notches = wheelNotches(event.deltaY, event.deltaMode);
  if (!notches)
    return;

  const current = canvas.stage?.scale?.x;
  if (!current)
    return;

  const limits = canvas.dimensions?.scale ?? {};
  const min = limits.min ?? CONFIG.Canvas?.minZoom ?? 0.1;
  const max = limits.max ?? CONFIG.Canvas?.maxZoom ?? 3;
  const speed = Number(setting("zoomSpeed")) || 1;
  const target = nextZoomScale(current, notches, speed, min, max);
  if (target === current)
    return;

  if (!setting("zoomAroundCursor")) {
    canvas.pan({ scale: target });
    return;
  }

  const cursor = canvas.stage.worldTransform.applyInverse({ x: event.clientX, y: event.clientY });
  const pivot = pivotKeepingCursor(canvas.stage.pivot, cursor, current, target);
  canvas.pan({ x: pivot.x, y: pivot.y, scale: target });
}

function buildConfigForm(current, conflicts) {
  const root = document.createElement("div");
  root.className = "frenchy-scroll-config";

  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const key of ["action", "enabled", "shift", "ctrl", "alt", "meta"]) {
    const cell = document.createElement("th");
    cell.textContent = game.i18n.localize(`FRENCHY.scroll.${key}`);
    headRow.append(cell);
  }

  head.append(headRow);
  table.append(head);

  const body = document.createElement("tbody");
  ACTION_ORDER.forEach((id, index) => {
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    const priority = document.createElement("span");
    priority.className = "priority";
    priority.textContent = `${index + 1}.`;
    nameCell.append(priority, document.createTextNode(label(id)));
    row.append(nameCell);

    for (const field of ["enabled", "shift", "ctrl", "alt", "meta"]) {
      const cell = document.createElement("td");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = `${id}.${field}`;
      input.checked = Boolean(current[id]?.[field]);
      cell.append(input);
      row.append(cell);
    }

    body.append(row);
  });
  table.append(body);
  root.append(table);

  const priorityNote = document.createElement("p");
  priorityNote.className = "hint";
  priorityNote.textContent = game.i18n.localize("FRENCHY.scroll.priority");
  root.append(priorityNote);

  const pinchNote = document.createElement("p");
  pinchNote.className = "hint";
  pinchNote.textContent = game.i18n.localize("FRENCHY.scroll.pinch");
  root.append(pinchNote);

  const modifierNote = document.createElement("p");
  modifierNote.className = "hint";
  modifierNote.textContent = game.i18n.localize("FRENCHY.scroll.modifiers");
  root.append(modifierNote);

  for (const text of conflictText(conflicts)) {
    const warning = document.createElement("p");
    warning.className = "warning";
    warning.textContent = text;
    root.append(warning);
  }

  const footer = document.createElement("footer");
  const reset = document.createElement("button");
  reset.type = "button";
  reset.innerHTML = `<i class="fa-solid fa-rotate-left"></i> ${game.i18n.localize("FRENCHY.scroll.reset")}`;
  reset.addEventListener("click", async (event) => {
    event.preventDefault();
    await game.settings.set(MODULE_ID, "scrollActions", normalizeActions(null));
    lastConflictKey = "";
    const content = reset.closest(".window-content");
    if (content)
      content.replaceChildren(buildConfigForm(actions(), findConflicts(actions())));
  });

  const save = document.createElement("button");
  save.type = "submit";
  save.innerHTML = `<i class="fa-solid fa-save"></i> ${game.i18n.localize("FRENCHY.scroll.save")}`;
  footer.append(reset, save);
  root.append(footer);
  return root;
}

function readActionsFromForm(form) {
  const next = {};
  for (const id of ACTION_ORDER) {
    next[id] = {};
    for (const field of ["enabled", "shift", "ctrl", "alt", "meta"]) {
      next[id][field] = Boolean(form.elements[`${id}.${field}`]?.checked);
    }
  }

  return normalizeActions(next)
}

let ScrollActionsConfig;

function configClass() {
  if (ScrollActionsConfig)
    return ScrollActionsConfig;

  ScrollActionsConfig = class ScrollActionsConfig extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "frenchy-scroll-actions",
      classes: ["frenchy-enhancements", "frenchy-scroll-config-app"],
      tag: "form",
      window: {
        title: "FRENCHY.scroll.title",
        icon: "fa-solid fa-computer-mouse",
        minimizable: true,
      },
      position: { width: 720, height: "auto" },
      form: {
        handler: ScrollActionsConfig.#onSubmit,
        closeOnSubmit: true,
      },
    };

    async _renderHTML() {
      const current = actions();
      return buildConfigForm(current, findConflicts(current));
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
    }

    static async #onSubmit(_event, form) {
      const next = readActionsFromForm(form);
      await game.settings.set(MODULE_ID, "scrollActions", next);
    }
  };
  return ScrollActionsConfig;
}

const SCROLL_MENU_KEY = `${MODULE_ID}.scrollActionsMenu`;

/**
 * Foundry lists every settings menu as its own row, ahead of the checkboxes.
 * Keep the enable checkbox on its label row, and place Configure Scroll Actions
 * under that row's hint. The button stays a submenu control, so the settings app still opens it.
 * @param {HTMLElement|HTMLElement[]|null|undefined} element
 */
export function nestScrollActionsMenu(element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root?.querySelector)
    return;

  const button = root.querySelector(`button[data-key="${SCROLL_MENU_KEY}"]`);
  const checkbox = root.querySelector(`input[name="${MODULE_ID}.scrollActionsEnabled"]`);
  const group = checkbox?.closest(".form-group");
  if (!button || !group)
    return;

  const menuGroup = button.closest(".form-group");
  let slot = group.querySelector(":scope > .frenchy-scroll-menu");
  if (!slot) {
    slot = document.createElement("div");
    slot.className = "frenchy-scroll-menu";
    const hint = group.querySelector(":scope > p.hint");
    if (hint)
      hint.after(slot);
    else
      group.append(slot);
  }
  if (button.parentElement !== slot)
    slot.append(button);

  if (menuGroup && menuGroup !== group)
    menuGroup.remove();

  const category = group.parentElement;
  if (category && category.firstElementChild !== group)
    category.prepend(group);
}

export function registerScrollSettings() {
  Hooks.on("renderSettingsConfig", (_app, element) => {
    nestScrollActionsMenu(element);
  });

  game.settings.register(MODULE_ID, "scrollActionsEnabled", {
    name: "FRENCHY.settings.scrollEnabled",
    hint: "FRENCHY.settings.scrollEnabledHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: (enabled) => {
      document.body.style.overscrollBehavior = enabled ? "none" : "";
    },
  });

  game.settings.register(MODULE_ID, "scrollActions", {
    scope: "user",
    config: false,
    type: Object,
    default: normalizeActions(null),
    onChange: (value) => warnAboutConflicts(findConflicts(normalizeActions(value))),
  });

  game.settings.registerMenu(MODULE_ID, "scrollActionsMenu", {
    name: "FRENCHY.scroll.menu",
    label: "FRENCHY.scroll.menuLabel",
    hint: "FRENCHY.scroll.menuHint",
    icon: "fa-solid fa-computer-mouse",
    type: configClass(),
    restricted: false,
  });

  game.settings.register(MODULE_ID, "zoomAroundCursor", {
    name: "FRENCHY.settings.zoomAroundCursor",
    hint: "FRENCHY.settings.zoomAroundCursorHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(MODULE_ID, "zoomSpeed", {
    name: "FRENCHY.settings.zoomSpeed",
    hint: "FRENCHY.settings.zoomSpeedHint",
    scope: "user",
    config: true,
    type: Number,
    range: { min: 0.25, max: 4, step: 0.25 },
    default: 1,
  });

  game.settings.register(MODULE_ID, "panSpeed", {
    name: "FRENCHY.settings.panSpeed",
    hint: "FRENCHY.settings.panSpeedHint",
    scope: "user",
    config: true,
    type: Number,
    range: { min: 0.25, max: 4, step: 0.25 },
    default: 1,
  });

  game.settings.register(MODULE_ID, "invertVerticalPan", {
    name: "FRENCHY.settings.invertVerticalPan",
    hint: "FRENCHY.settings.invertVerticalPanHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(MODULE_ID, "preciseRotateStep", {
    name: "FRENCHY.settings.preciseStep",
    hint: "FRENCHY.settings.preciseStepHint",
    scope: "user",
    config: true,
    type: Number,
    range: { min: 1, max: 30, step: 1 },
    default: 15,
  });
}

export function activateScrollActions() {
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
  if (setting("scrollActionsEnabled"))
    document.body.style.overscrollBehavior = "none";

  warnAboutConflicts(findConflicts(actions()))
}
