import { MODULE_ID } from "./logic.js";
import { activatePathKeybindings, registerPathKeybindings, registerPathSettings } from "./pathing.js";
import { activateScrollActions, registerScrollSettings } from "./scroll.js";
import { activateWindowBehavior, registerWindowSettings, registerWindowWrappers } from "./windows.js";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Initializing`);
  registerScrollSettings();
  registerWindowSettings();
  registerPathSettings();
  registerPathKeybindings();
});

Hooks.once("setup", () => {
  if (typeof libWrapper !== "function" && typeof libWrapper?.register !== "function") {
    console.error(`${MODULE_ID} | libWrapper is required and was not found.`);
    return;
  }

  registerWindowWrappers();
});

Hooks.once("ready", () => {
  activatePathKeybindings();
  activateScrollActions();
  activateWindowBehavior();
  console.log(`${MODULE_ID} | Ready`);
});
