import {
  centeredOrigin,
  explicitWindowBox,
  hasExplicitWindowSize,
  isSidebarPopoutId,
  managesWindow,
  MODULE_ID,
  sheetKeepsSize,
} from "./logic.js";

const COLLAPSED_STORAGE_KEY = "frenchy-enhancements.collapsedPositions";
const MINIMIZED_Z = 25;
const TOKEN_HUD_MODULE_ID = "token-action-hud-core";

/** Fallback when the theme has not defined --z-index-tooltip. Tooltips stay one above the action bar. */
const HUB_Z_FALLBACK = 9998;

/** Expanded positions last for this page load only. A reload opens sheets in the center. */
const expandedPositions = new Map();
const placedApps = new WeakSet();

/** Popped-out sidebar geometry lasts for this page load only. */
const popoutBoxes = new Map();
const restoredPopouts = new WeakSet();

/** Actor and item sheets receive their saved size once, before the first placement. */
const primedSheets = new WeakSet();

let collapsedPositions = {};
let collapsedLoaded = false;

function collapsedStorageKey() {
  const userId = globalThis.game?.userId;
  return userId ? `${COLLAPSED_STORAGE_KEY}.${userId}` : "";
}

function readCollapsedStore(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};

    return parsed;
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not read collapsed window positions.`, error);
    return {};
  }
}

function ensureCollapsedLoaded() {
  if (collapsedLoaded)
    return;

  const key = collapsedStorageKey();
  if (!key)
    return;

  collapsedPositions = readCollapsedStore(key);
  collapsedLoaded = true;
}

function persistCollapsed() {
  const key = collapsedStorageKey();
  if (!key)
    return;

  ensureCollapsedLoaded();
  try {
    localStorage.setItem(key, JSON.stringify(collapsedPositions));
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not save collapsed window positions.`, error);
  }
}

function positionsEnabled() {
  return game.settings.get(MODULE_ID, "separateWindowPositions");
}

function hubEnabled() {
  return game.settings.get(MODULE_ID, "hubLayering");
}

function tokenHudModuleActive() {
  return Boolean(game.modules?.get(TOKEN_HUD_MODULE_ID)?.active);
}

function tokenHudEnabled() {
  return tokenHudModuleActive() && game.settings.get(MODULE_ID, "tokenHudLayering");
}

function popoutSizeEnabled() {
  try {
    return game.settings.get(MODULE_ID, "sidebarPopoutSize");
  } catch {
    return false;
  }
}

function isSidebarPopout(app) {
  const classes = app?.options?.classes;
  return isSidebarPopoutId(windowId(app)) && Array.isArray(classes) && classes.includes("sidebar-popout");
}

function appElement(app) {
  const element = app?.element;
  if (!element)
    return null;

  if (element instanceof HTMLElement)
    return element;

  if (element[0] instanceof HTMLElement)
    return element[0];

  return null;
}

function windowId(app) {
  return String(app?.id || app?.options?.id || app?.constructor?.name || "");
}

function isMinimized(app) {
  if (app?.minimized === true || app?._minimized === true)
    return true;

  return Boolean(appElement(app)?.classList.contains("minimized"));
}

function isCoreUi(app) {
  if (!app || typeof ui === "undefined") return false;
  for (const key of ["sidebar", "nav", "controls", "players", "hotbar", "notifications", "menu", "webrtc", "pause"]) {
    if (ui[key] === app) return true;
  }
  return /^(controls|sidebar|navigation|players|hotbar|notifications|menu)$/.test(windowId(app));
}

export function isManagedWindow(app) {
  return managesWindow(app?.options, windowId(app), isCoreUi(app));
}

function keepsSheetSize(app) {
  const documentName = app?.document?.documentName ?? app?.object?.documentName;
  return sheetKeepsSize(app?.options?.baseApplication, documentName);
}

function hubCeiling() {
  const raw = getComputedStyle(document.body).getPropertyValue("--z-index-tooltip");
  const tooltip = Number.parseInt(raw, 10);
  return Number.isFinite(tooltip) ? tooltip - 1 : HUB_Z_FALLBACK;
}

function pointOf(app) {
  const position = app?.position ?? {};
  const left = Number(position.left);
  const top = Number(position.top);
  if (!Number.isFinite(left) || !Number.isFinite(top))
    return null;

  return { left, top }
}

function remember(app) {
  ensureCollapsedLoaded();
  // Foundry restores its own single position before the first render hook.
  // Ignore that write so a new session still opens the sheet in the center.
  if (!placedApps.has(app))
    return;

  const id = windowId(app);
  const point = pointOf(app);
  if (!id || !point || app._frenchyApplying)
    return;

  if (isMinimized(app)) {
    collapsedPositions[id] = point;
    persistCollapsed();
    return;
  }

  const stored = { ...point };
  if (keepsSheetSize(app)) {
    const box = explicitWindowBox(app.position);
    if (box) {
      stored.width = box.width;
      stored.height = box.height;
    }
  }

  expandedPositions.set(id, stored);
}

function applyPoint(app, point) {
  if (!point)
    return;

  const position = { left: point.left, top: point.top };
  if (!isMinimized(app) && Number.isFinite(point.width) && Number.isFinite(point.height)) {
    position.width = point.width;
    position.height = point.height;
  }

  app._frenchyApplying = true;
  try {
    app.setPosition(position);
  } finally {
    app._frenchyApplying = false;
  }
}

/**
 * The first placement of a reopened actor or item sheet still carries Foundry's
 * default width and height. Copy the session size onto that position first.
 * @param {object} app
 * @param {object|undefined} requested
 */
function primeSheetSize(app, requested) {
  if (primedSheets.has(app) || !positionsEnabled() || !keepsSheetSize(app) || isMinimized(app))
    return;

  primedSheets.add(app);
  // ApplicationV2 writes position through a proxy. The saved box is applied after render.
  if (app.options?.window)
    return;

  const stored = expandedPositions.get(windowId(app));
  if (!stored || !Number.isFinite(stored.width) || !Number.isFinite(stored.height))
    return;

  const position = requested && typeof requested === "object" ? requested : app.position;
  if (!position)
    return;

  position.width = stored.width;
  position.height = stored.height;
  if (Number.isFinite(stored.left))
    position.left = stored.left;
  if (Number.isFinite(stored.top))
    position.top = stored.top;
}

function center(app) {
  const element = appElement(app);
  if (!element)
    return;

  const rect = element.getBoundingClientRect();
  const point = centeredOrigin(rect.width, rect.height, window.innerWidth, window.innerHeight);
  applyPoint(app, point);
  expandedPositions.set(windowId(app), point);
}

function placeInitial(app) {
  ensureCollapsedLoaded();
  if (!positionsEnabled() || !isManagedWindow(app) || placedApps.has(app))
    return;

  placedApps.add(app);
  if (isMinimized(app)) {
    const collapsed = collapsedPositions[windowId(app)];
    if (collapsed)
      applyPoint(app, collapsed);

    capMinimized(app);
    return;
  }

  const expanded = expandedPositions.get(windowId(app));
  if (expanded)
    applyPoint(app, expanded);
  else
    center(app)
}

function capMinimized(app) {
  if (!hubEnabled())
    return;

  const element = appElement(app);
  if (!element || !isMinimized(app))
    return;

  element.style.setProperty("z-index", String(MINIMIZED_Z), "important")
}

function releaseStacking(app) {
  const element = appElement(app);
  if (!element)
    return;

  element.style.removeProperty("z-index");
}

/**
 * Windows climb toward 99999 as they are focused. The token action bar sits
 * just under tooltips, so a window that would pass it is held underneath.
 * @param {object} app
 */
function capBelowHub(app) {
  if (!tokenHudEnabled() || isMinimized(app))
    return;

  const element = appElement(app);
  if (!element || element.id === "token-action-hud-app")
    return;

  const z = Number.parseInt(element.style.zIndex, 10);
  const ceiling = hubCeiling();
  if (!Number.isFinite(z) || z < ceiling)
    return;

  const cap = ceiling - 1;
  if (app.position && Object.prototype.hasOwnProperty.call(app.position, "zIndex"))
    app.position.zIndex = cap;

  element.style.zIndex = String(cap);
  const ApplicationV2 = foundry.applications?.api?.ApplicationV2;
  if (ApplicationV2 && ApplicationV2._maxZ > cap)
    ApplicationV2._maxZ = cap;
}

function settleStacking(app) {
  if (isMinimized(app)) {
    capMinimized(app);
    return;
  }

  capBelowHub(app);
}

export function syncHubClass() {
  document.body.classList.toggle("frenchy-hub-layering", hubEnabled());
  document.body.classList.toggle("frenchy-token-hud-layering", tokenHudEnabled());
}

/**
 * The token-bar option does nothing without Token Action HUD Core.
 * A disabled checkbox is left out of the settings save, so the stored choice is kept.
 * @param {HTMLElement|HTMLElement[]|null|undefined} element
 */
function syncTokenHudSettingRow(element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  const input = root?.querySelector(`input[name="${MODULE_ID}.tokenHudLayering"]`);
  if (!input)
    return;

  const available = tokenHudModuleActive();
  input.disabled = !available;
  const hint = input.closest(".form-group")?.querySelector(":scope > p.hint");
  if (!hint)
    return;

  hint.textContent = game.i18n.localize(available
    ? "FRENCHY.settings.tokenHudLayeringHint"
    : "FRENCHY.settings.tokenHudLayeringUnavailable");
}

function pinPopoutSize(app, box) {
  const position = app?.options?.position;
  if (!position)
    return;

  position.width = box.width;
  position.height = box.height;
}

function applyBox(app, box) {
  app._frenchyApplying = true;
  try {
    app.setPosition({ left: box.left, top: box.top, width: box.width, height: box.height });
  } finally {
    app._frenchyApplying = false;
  }
}

function rememberSidebarPopout(app, requested) {
  if (!popoutSizeEnabled() || !isSidebarPopout(app) || app._frenchyApplying || app._frenchyInTransition)
    return;

  if (isMinimized(app) || !hasExplicitWindowSize(requested))
    return;

  const box = explicitWindowBox(app.position);
  if (!box)
    return;

  popoutBoxes.set(windowId(app), box);
  pinPopoutSize(app, box);
}

function restoreSidebarPopout(app) {
  if (!popoutSizeEnabled() || !isSidebarPopout(app) || restoredPopouts.has(app))
    return;

  restoredPopouts.add(app);
  const box = popoutBoxes.get(windowId(app));
  if (!box)
    return;

  pinPopoutSize(app, box);
  applyBox(app, box);
}

function onRender(app) {
  placeInitial(app);
  restoreSidebarPopout(app);
  if (isMinimized(app))
    capMinimized(app);
}

function syncPopoutClass() {
  document.body.classList.toggle("frenchy-popout-size", popoutSizeEnabled());
}

/**
 * Popouts are created with a fixed measurement pass and no resize handle.
 * A saved box is copied onto the options before Foundry freezes them, so the
 * next open skips the "auto" height that grows the window to the screen.
 * @param {Function} wrapped
 * @param {object} options
 */
function wrapPopoutOptions(wrapped, options) {
  const configured = wrapped(options);
  if (!popoutSizeEnabled() || !configured?.window?.frame)
    return configured;

  const id = String(configured.id ?? "");
  const classes = configured.classes;
  if (!isSidebarPopoutId(id) || !Array.isArray(classes) || !classes.includes("sidebar-popout"))
    return configured;

  configured.window.resizable = true;
  const box = popoutBoxes.get(id);
  if (!box)
    return configured;

  configured.position ??= {};
  configured.position.left = box.left;
  configured.position.top = box.top;
  configured.position.width = box.width;
  configured.position.height = box.height;
  return configured;
}

export function registerWindowSettings() {
  Hooks.on("renderSettingsConfig", (_app, element) => {
    syncTokenHudSettingRow(element);
  });

  game.settings.register(MODULE_ID, "separateWindowPositions", {
    name: "FRENCHY.settings.windowPositions",
    hint: "FRENCHY.settings.windowPositionsHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => syncHubClass(),
  });

  game.settings.register(MODULE_ID, "sidebarPopoutSize", {
    name: "FRENCHY.settings.sidebarPopoutSize",
    hint: "FRENCHY.settings.sidebarPopoutSizeHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => syncPopoutClass(),
  });

  game.settings.register(MODULE_ID, "hubLayering", {
    name: "FRENCHY.settings.hubLayering",
    hint: "FRENCHY.settings.hubLayeringHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: (enabled) => {
      syncHubClass();
      if (enabled)
        return;

      for (const element of document.querySelectorAll(".application.minimized, .app.minimized, .window-app.minimized")) {
        element.style.removeProperty("z-index");
      }
    },
  });

  game.settings.register(MODULE_ID, "tokenHudLayering", {
    name: "FRENCHY.settings.tokenHudLayering",
    hint: "FRENCHY.settings.tokenHudLayeringHint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => syncHubClass(),
  });
}

function wrapSetPosition(wrapped, position) {
  primeSheetSize(this, position);
  const result = wrapped(position);
  if (positionsEnabled() && isManagedWindow(this) && !this._frenchyApplying && !this._frenchyInTransition) {
    remember(this);
  }

  rememberSidebarPopout(this, position);

  if (isMinimized(this))
    capMinimized(this);

  return result
}

async function wrapMinimize(wrapped, ...args) {
  ensureCollapsedLoaded();
  const managed = positionsEnabled() && isManagedWindow(this);
  if (managed && !isMinimized(this)) {
    const point = pointOf(this);
    if (point)
      expandedPositions.set(windowId(this), point);
  }

  this._frenchyInTransition = true;
  try {
    const result = await wrapped(...args);
    if (managed) {
      const collapsed = collapsedPositions[windowId(this)];
      if (collapsed)
        applyPoint(this, collapsed);
      else
        remember(this);
    }

    capMinimized(this);
    return result;
  } finally {
    this._frenchyInTransition = false;
  }
}

async function wrapMaximize(wrapped, ...args) {
  ensureCollapsedLoaded();
  const managed = positionsEnabled() && isManagedWindow(this);
  if (managed && isMinimized(this)) {
    const point = pointOf(this);
    if (point) {
      collapsedPositions[windowId(this)] = point;
      persistCollapsed();
    }
  }

  this._frenchyInTransition = true;
  try {
    const result = await wrapped(...args);
    releaseStacking(this);
    if (managed) {
      const expanded = expandedPositions.get(windowId(this));
      if (expanded)
        applyPoint(this, expanded);
      else
        center(this);
    }

    if (typeof this.bringToFront === "function")
      this.bringToFront();

    return result;
  } finally {
    this._frenchyInTransition = false;
  }
}

function wrapBringToFront(wrapped, ...args) {
  const result = wrapped(...args);
  settleStacking(this);
  return result
}

function registerWrapper(target, wrapper) {
  if (!libWrapper)
    return;

  libWrapper.register(MODULE_ID, target, wrapper, "WRAPPER")
}

export function registerWindowWrappers() {
  const v2 = "foundry.applications.api.ApplicationV2.prototype";
  registerWrapper(`${v2}.setPosition`, wrapSetPosition);
  registerWrapper(`${v2}.minimize`, wrapMinimize);
  registerWrapper(`${v2}.maximize`, wrapMaximize);
  registerWrapper(`${v2}.bringToFront`, wrapBringToFront);
  if (foundry.applications?.api?.ApplicationV2?.prototype?.bringToTop)
    registerWrapper(`${v2}.bringToTop`, wrapBringToFront);

  if (foundry.applications?.sidebar?.AbstractSidebarTab) {
    registerWrapper(
      "foundry.applications.sidebar.AbstractSidebarTab.prototype._initializeApplicationOptions",
      wrapPopoutOptions,
    );
  }

  if (foundry.appv1?.api?.Application) {
    const v1 = "foundry.appv1.api.Application.prototype";
    registerWrapper(`${v1}.setPosition`, wrapSetPosition);
    registerWrapper(`${v1}.minimize`, wrapMinimize);
    registerWrapper(`${v1}.maximize`, wrapMaximize);
    registerWrapper(`${v1}.bringToFront`, wrapBringToFront);
    registerWrapper(`${v1}.bringToTop`, wrapBringToFront);
  }

  Hooks.on("renderApplicationV2", onRender);
  Hooks.on("renderApplication", onRender);
}

export function activateWindowBehavior() {
  ensureCollapsedLoaded();
  syncHubClass();
  syncPopoutClass();
}
