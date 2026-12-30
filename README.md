# Frenchy's Enhancements

Quality-of-life improvements for Foundry VTT 13 and 14. The module is independent of Zoom/Pan Options.

It needs the [libWrapper](https://github.com/ruipin/fvtt-lib-wrapper) module.

## Scroll actions

Five wheel actions run while the pointer is over the canvas. Each action has an Enabled checkbox and a Shift, Ctrl, Alt, and Meta checkbox. A wheel event runs an action only when the keys you are holding are an exact match. Ctrl is the Control key. Meta is Command on macOS and the Windows key.

Priority, highest first:

1. Precise Rotate
2. Snap Rotate
3. Pan Horizontally
4. Pan
5. Zoom

If two enabled actions use the same modifiers, the higher one runs and Foundry shows a warning. If nothing matches, the wheel does nothing. Core zoom and rotate do not take over.

Each player's settings are stored on that user in the world. Remy's configuration does not change Machina's, and it is still there the next time that player joins. The waypoint keys are stored the same way. Configure Controls edits them, and the module keeps that user's bindings for the next time they join, including on a shared browser.

Defaults match Foundry's wheel. Zoom uses the wheel alone and keeps the center of the view fixed. Ctrl rotates by 15°. Shift snaps to the next 45° increment. Pan is available and turned off.

| Action | Modifiers | On |
| --- | --- | --- |
| Precise Rotate | Ctrl | yes |
| Snap Rotate | Shift | yes |
| Pan Horizontally | Alt | no |
| Pan | Alt + Shift | no |
| Zoom | none | yes |

Pan treats a vertical wheel as vertical pan, and a horizontal wheel as horizontal pan. Pan Horizontally turns a vertical wheel into sideways pan, which is the useful case for a mouse that has no horizontal wheel. Zoom toward the center of the view matches Foundry. Turn on Zoom around the cursor to keep the point under the pointer fixed. A trackpad pinch zooms whenever Zoom is enabled.

Snap Rotate moves to the next 45° increment on each wheel notch. Precise Rotate steps 15° per mouse notch, which is Foundry's Ctrl rotation on a square grid. Both apply to tokens and measured templates, and a downward wheel turns them in Foundry's direction. Drawings, tiles, lights, sounds, and regions keep Foundry's own shape rotation.

While you are dragging a token, or while the measure-distance ruler is active, the wheel is left to Foundry so elevation changes still work.

## Window positions

Collapsed and expanded positions are stored separately. Dragging one does not move the other. This includes actor sheets and item sheets.

Expanded positions last until you reload. The first time you open a sheet in a session, it opens in the center. Collapsed positions are saved for you in this browser and restored the next time that window is minimized. An actor or item sheet also reopens at the width and height you gave it, until you reload.

Scene controls, the sidebar, and the other core UI shells are left alone.

Right-click a sidebar tab to pop it out. With **Remember popped-out sidebar size** on, drag the corner to make that window shorter. The position and size last until you reload. Close it and pop it out again, and it returns to that place and height.

## Top controls

Collapsed windows are kept under the scene controls, scene navigation, player list, hotbar, and sidebar. Hovering a collapsed window that sits on those controls no longer dismisses them. The window stays clickable where a control does not cover it. Expanded windows stay above the controls.

With **Keep the token action bar above windows** on, the Token Action HUD bar stays above open windows. A character sheet or item sheet that covers the bar no longer makes the bar fade when the pointer moves onto that sheet. Tooltips still appear over the bar. A bar docked inside the sidebar column stays with that column. That option is disabled when Token Action HUD Core is not enabled.

## Token-drag path keys

These work while a token drag is in progress. Change them in Configure Controls. The keys are saved for the logged-in user, so two players on the same browser keep their own bindings.

| Action | Default |
| --- | --- |
| Place waypoint at the cursor | G |
| Remove the last waypoint | V |
| Cancel the path | Escape |

Hold Shift while placing a waypoint to skip snapping. Escape still closes windows when you are not dragging a token.

## Install

Copy or symlink this folder into your Foundry `Data/modules` directory as `frenchy-enhancements`. Enable **Frenchy's Enhancements** and **libWrapper** in Module Management, then reload.

## Development

The scroll-matching, zoom, and centering rules live in `scripts/logic.js` and do not need Foundry:

```bash
node --test
```
