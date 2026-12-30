import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizePathBindings,
  pathBindingsFromCore,
  samePathBindings,
} from "../scripts/pathing.js";

test("missing path bindings fall back to G, V, and Escape", () => {
  const bindings = normalizePathBindings(null);
  assert.deepEqual(bindings.placeWaypoint, [{ key: "KeyG", modifiers: [] }]);
  assert.deepEqual(bindings.removeWaypoint, [{ key: "KeyV", modifiers: [] }]);
  assert.deepEqual(bindings.cancelPath, [{ key: "Escape", modifiers: [] }]);
});

test("a cleared path binding stays empty and invalid entries are dropped", () => {
  const bindings = normalizePathBindings({
    placeWaypoint: [],
    removeWaypoint: [{ key: "" }, { key: "KeyB", modifiers: ["Shift", "Meta"] }, null],
    cancelPath: "Escape",
  });
  assert.deepEqual(bindings.placeWaypoint, []);
  assert.deepEqual(bindings.removeWaypoint, [{ key: "KeyB", modifiers: ["Shift"] }]);
  assert.deepEqual(bindings.cancelPath, [{ key: "Escape", modifiers: [] }]);
});

test("core keybindings keep an explicit empty list and default a missing one", () => {
  const bindings = pathBindingsFromCore({
    "frenchy-enhancements.placeWaypoint": [],
    "core.dismiss": [{ key: "Escape", modifiers: [] }],
  });
  assert.deepEqual(bindings.placeWaypoint, []);
  assert.deepEqual(bindings.removeWaypoint, [{ key: "KeyV", modifiers: [] }]);
  assert.equal(samePathBindings(bindings, normalizePathBindings({
    placeWaypoint: [],
    removeWaypoint: [{ key: "KeyV", modifiers: ["Shift", "Control"] }],
  })), false);
  assert.equal(samePathBindings(bindings, normalizePathBindings({
    placeWaypoint: [],
    removeWaypoint: [{ key: "KeyV", modifiers: [] }],
    cancelPath: [{ key: "Escape", modifiers: [] }],
  })), true);
});
