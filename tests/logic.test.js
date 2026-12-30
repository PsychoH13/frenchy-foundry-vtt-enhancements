import assert from "node:assert/strict";
import test from "node:test";
import {
  accumulateSnapSteps,
  centeredOrigin,
  explicitWindowBox,
  hasExplicitWindowSize,
  isSidebarPopoutId,
  managesWindow,
  sheetKeepsSize,
  DEFAULT_SCROLL_ACTIONS,
  findConflicts,
  findMatchingAction,
  horizontalPanDistance,
  isPinchGesture,
  modifierSignature,
  nextZoomScale,
  normalizeActions,
  panDistance,
  dominantWheelNotches,
  nextSnapRotation,
  pivotKeepingCursor,
  snapRotationDelta,
  wheelNotches,
} from "../scripts/logic.js";

test("defaults match Foundry: zoom, Ctrl rotate, Shift snap, and pan stays off", () => {
  const actions = normalizeActions(DEFAULT_SCROLL_ACTIONS);
  assert.deepEqual(findConflicts(actions), []);
  assert.equal(findMatchingAction(actions, {}), "zoom");
  assert.equal(findMatchingAction(actions, { ctrl: true }), "preciseRotate");
  assert.equal(findMatchingAction(actions, { shift: true }), "snapRotate");
  assert.equal(findMatchingAction(actions, { alt: true }), null);
  assert.equal(findMatchingAction(actions, { alt: true, shift: true }), null);
  assert.equal(actions.pan.enabled, false);
  assert.equal(actions.panHorizontal.enabled, false);
});

test("modifier match is exact: extra or missing modifiers do nothing", () => {
  const actions = normalizeActions(DEFAULT_SCROLL_ACTIONS);
  assert.equal(findMatchingAction(actions, { alt: true, ctrl: true }), null);
  assert.equal(findMatchingAction(actions, { meta: true }), null);
  assert.equal(findMatchingAction(actions, { ctrl: true, shift: true }), null);
});

test("a disabled action does not match, and priority picks the first remaining clash", () => {
  const actions = normalizeActions({
    preciseRotate: { enabled: false, shift: false, ctrl: false, alt: false, meta: false },
    snapRotate: { enabled: true, shift: false, ctrl: false, alt: false, meta: false },
    panHorizontal: { enabled: false, shift: true, ctrl: false, alt: false, meta: false },
    pan: { enabled: true, shift: false, ctrl: false, alt: false, meta: false },
    zoom: { enabled: true, shift: false, ctrl: true, alt: false, meta: false },
  });
  assert.equal(findMatchingAction(actions, {}), "snapRotate");
  const conflicts = findConflicts(actions);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].ids, ["snapRotate", "pan"]);
  assert.equal(conflicts[0].signature, "");
});

test("partial saved settings fall back per field without erasing an explicit false", () => {
  const actions = normalizeActions({ zoom: { enabled: false } });
  assert.equal(actions.zoom.enabled, false);
  assert.equal(actions.zoom.ctrl, false);
  assert.equal(actions.preciseRotate.enabled, true);
  assert.equal(actions.preciseRotate.ctrl, true);
  assert.equal(actions.pan.enabled, false);
  assert.equal(modifierSignature(actions.zoom), "");
  assert.equal(modifierSignature(actions.preciseRotate), "ctrl");
});

test("pinch is ctrlKey without the Control key held", () => {
  assert.equal(isPinchGesture(true, false), true);
  assert.equal(isPinchGesture(true, true), false);
  assert.equal(isPinchGesture(false, false), false);
});

test("wheel notches normalize mouse pixels and firefox lines", () => {
  assert.equal(wheelNotches(100, 0), 1);
  assert.equal(wheelNotches(-120, 0), -1.2);
  assert.equal(wheelNotches(-1, 1), -1);
  assert.equal(wheelNotches(1, 2), 1);
  assert.equal(wheelNotches(0, 0), 0);
});

test("pan distance keeps pixel deltas and scales line mode to one notch", () => {
  assert.equal(panDistance(40, 0), 40);
  assert.equal(panDistance(1, 1), 100);
  assert.equal(panDistance(-1, 2), -800);
});

test("horizontal pan remaps a pure vertical wheel and keeps a horizontal wheel", () => {
  assert.equal(horizontalPanDistance(0, 100, 0), 100);
  assert.equal(horizontalPanDistance(80, 10, 0), 80);
  assert.equal(horizontalPanDistance(10, 90, 0), 90);
});

test("zoom scale is symmetric per notch and stays inside the limits", () => {
  const zoomedIn = nextZoomScale(1, -1, 1, 0.1, 3);
  const roundTrip = nextZoomScale(zoomedIn, 1, 1, 0.1, 3);
  assert.ok(Math.abs(zoomedIn - 1.05) < 1e-10);
  assert.ok(Math.abs(roundTrip - 1) < 1e-10);
  assert.equal(nextZoomScale(2.9, -1, 1, 0.1, 3), 3);
  assert.equal(nextZoomScale(0.1, 1, 1, 0.1, 3), 0.1);
});

test("zoom pivot keeps the cursor's world point fixed", () => {
  const pivot = { x: 1000, y: 500 };
  const cursor = { x: 1300, y: 200 };
  const current = 1;
  const target = 2;
  const next = pivotKeepingCursor(pivot, cursor, current, target);
  const beforeX = (cursor.x - pivot.x) * current;
  const afterX = (cursor.x - next.x) * target;
  const beforeY = (cursor.y - pivot.y) * current;
  const afterY = (cursor.y - next.y) * target;
  assert.ok(Math.abs(beforeX - afterX) < 1e-10);
  assert.ok(Math.abs(beforeY - afterY) < 1e-10);
  assert.deepEqual(pivotKeepingCursor(pivot, cursor, 1, 1), pivot);
});

test("windows center in the viewport and stay inside the margin", () => {
  assert.deepEqual(centeredOrigin(400, 200, 1000, 800), { left: 300, top: 300 });
  assert.deepEqual(centeredOrigin(2000, 2000, 1000, 800), { left: 8, top: 8 });
});

test("sidebar popout ids are the tab windows, and only an explicit box is stored", () => {
  assert.equal(isSidebarPopoutId("chat-popout"), true);
  assert.equal(isSidebarPopoutId("actors-popout"), true);
  assert.equal(isSidebarPopoutId("chat-popout-abc123"), false);
  assert.equal(isSidebarPopoutId("Compendium-4"), false);

  assert.equal(hasExplicitWindowSize({ width: "auto", height: "auto" }), false);
  assert.equal(hasExplicitWindowSize({ width: 300, height: 480 }), true);
  assert.equal(explicitWindowBox({ width: 300, height: 480 }), null);
  assert.deepEqual(
    explicitWindowBox({ left: 12.4, top: 40.2, width: 320.2, height: 500.8 }),
    { left: 12, top: 40, width: 320, height: 501 },
  );
});

test("snap rotation lands on the next 45 degree increment", () => {
  assert.equal(nextSnapRotation(0, 1, 45), 45);
  assert.equal(nextSnapRotation(45, 1, 45), 90);
  assert.equal(nextSnapRotation(10, 1, 45), 45);
  assert.equal(nextSnapRotation(10, -1, 45), 0);
  assert.equal(nextSnapRotation(0, -1, 45), 315);
  assert.equal(nextSnapRotation(350, 1, 45), 0);
  assert.equal(nextSnapRotation(0, 2, 45), 90);
  assert.equal(snapRotationDelta(10, 1, 45), 35);
  assert.equal(snapRotationDelta(10, -1, 45), -10);
  assert.equal(snapRotationDelta(350, 1, 45), 10);
  assert.equal(snapRotationDelta(0, -1, 45), -45);
  assert.equal(snapRotationDelta(46, 1, 45), 44);
});

test("a shift-swapped wheel uses the horizontal delta", () => {
  assert.equal(dominantWheelNotches(100, 0, 0), 1);
  assert.equal(dominantWheelNotches(0, -100, 0), -1);
  assert.equal(dominantWheelNotches(4, -100, 0), -1);
});

test("actor and item sheets are managed windows, and a frameless bar is not", () => {
  const actorSheet = { popOut: true, minimizable: true, resizable: true, baseApplication: "ActorSheet" };
  const itemSheet = { popOut: true, minimizable: true, baseApplication: "ItemSheet" };
  const sidebar = { window: { positioned: true, minimizable: true, frame: true } };
  const actionBar = { window: { frame: false, positioned: true } };
  const pinned = { popOut: false, minimizable: true };

  assert.equal(managesWindow(actorSheet, "ActorSheetPFCharacter-Actor-abc"), true);
  assert.equal(managesWindow(itemSheet, "ItemSheetPF-Item-def"), true);
  assert.equal(managesWindow(sidebar, "chat-popout"), true);
  assert.equal(managesWindow(actionBar, "token-action-hud-app"), false);
  assert.equal(managesWindow(pinned, "hotbar"), false);
  assert.equal(managesWindow(actorSheet, "players", true), false);
  assert.equal(sheetKeepsSize("ActorSheet", undefined), true);
  assert.equal(sheetKeepsSize("ItemSheet", undefined), true);
  assert.equal(sheetKeepsSize(undefined, "Actor"), true);
  assert.equal(sheetKeepsSize(undefined, "JournalEntry"), false);
});

test("snap rotation accumulates fractional notches into whole steps", () => {
  let accumulator = 0;
  let steps = 0;
  for (const notch of [0.4, 0.4, 0.4]) {
    const result = accumulateSnapSteps(accumulator, notch);
    accumulator = result.accumulator;
    steps += result.steps;
  }
  assert.equal(steps, 1);
  assert.ok(Math.abs(accumulator - 0.2) < 1e-10);

  const backward = accumulateSnapSteps(0, -1.5);
  assert.equal(backward.steps, -1);
  assert.ok(Math.abs(backward.accumulator + 0.5) < 1e-10);
});
