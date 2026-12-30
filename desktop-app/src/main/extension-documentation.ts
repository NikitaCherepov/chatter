// Shared by the guides returned by get_theme_docs, get_shell_docs and get_widget_docs.
export const DESIGN_FROM_BRIEF = `Choose the composition and interactions from the brief before opening examples. Borrow only the API technique unless the user requests visual reuse. For a radical redesign, change the layout and hierarchy, preserve requested behavior and verify the result in inspect_ui.`;

export const EXTENSION_CHOICES = `Choose by what the user wants to change in Settings → Extensions.
- Themes (get_theme_docs) style Chatter's existing UI, including chat backgrounds and theme effects.
- Shells (get_shell_docs) replace the workspace with a custom interface.
- Widgets (get_widget_docs) run independently of the theme. They can be cards, panes or interactive objects without a card.
- Live wallpapers (get_theme_docs, docs/live-wallpapers.md) decorate the Windows desktop behind its icons, independently of the chat.
- Permissions lets users review and revoke extension access. Check this page for a denied request.

For a heavy one-off calculation use useWorkerTask from @chatter/ui. For continuous computation use useComputeWorker. Both work in effects.tsx, named widget effect layers or defineWidget.controller(). Never call it in a shell App.tsx or widget view(). Pass computed JSON to view(). See docs/native-effects.md#background-computation.

If “wallpaper” is ambiguous, ask whether they mean the chat, the desktop or both. For a character or scene, clarify whether it belongs to a theme or should work with any theme.`;

export const DESKTOP_LAYERS = `For requested desktop effects, choose how other windows cover the drawing.
- For a meter or character the user can drag, use <SpatialObject draggable depth="auto" elevation="auto">. Dragging defaults to false. Export the same view as WindowOverlay and DesktopOverlay. The SDK lifts it during a drag. Dropping on a window attaches it there. Dropping on empty desktop lets windows cover it.
- A decoration tied to one window uses AttachedWindow with that window's id. A whole interactive scene behind apps uses <AttachedWindow windowId="desktop"> inside DesktopOverlay. For a small object that must stay behind windows use <SpatialObject depth="desktop" elevation="attached">. With elevation="auto", hovering over the exposed part can raise the whole object.
- A passive background behind icons uses DesktopWallpaper. Read docs/live-wallpapers.md.
- Raw elements in DesktopOverlay paint over apps. Reserve unmasked drawings, depth="topmost", elevation="floating" and bringToFront() for explicit requests to stay above other windows. Desktop access alone does not imply this. Never use them to fix a disappearing object.`;

export const IMAGE_GENERATION_RULE = 'For images, use files the user provided for this task or search the web for existing images. Do not use generate_image or any other image generator unless the user explicitly asks you to generate images. A request to add a wallpaper or illustration alone does not count. If the search fails, ask before generating.';

export const WALLPAPER_GUIDE = `# Live wallpapers · Settings → Extensions → Live wallpapers

Use get_theme_docs for a standalone desktop background. For a chat background follow docs/appearance.md. For a movable or clickable companion follow get_widget_docs. If the background itself should react to the companion, put both in the same widget or theme. Separate projects do not share publish/useShared.

${IMAGE_GENERATION_RULE}

## Standalone project

For a desktop wallpaper, call list_monitors if available. Each monitor has logical bounds, physical pixel_size and scale_factor. desktop_bounds includes negative origins. No screenshot is needed. Use read_file for these local docs. Do not pass paths to read_skill.
In Live wallpapers users select mirror, separate or span. A DesktopWallpaper view receives its full logical canvas via useScene() in each mode. In span mode all views receive the same panorama size and origin. Chatter crops automatically. Do not add monitor offsets a second time. Use SharedRuntime to share one simulation, seed and clock. Keep large canvases and filters bounded.
Use the theme workspace returned by get_theme_docs. Follow its file and asset rules. Create .drafts/<id>/theme.json with a unique id matching the folder. The wallpaper flag selects a desktop background independent of the current Chatter theme. Keep shell absent.

When editing a wallpaper, find the requested project in state.profiles or state.drafts by id and wallpaper:true. Keep its revision. An explicit state.wallpaperId identifies the selected project, which can also be a theme with a bundled wallpaper. A null value means disabled. An omitted value means automatic selection.

For a local image or silent looping video, use an asset and no effects.tsx. For example, put assets/shore.webp beside the manifest under the project and set

    {"id":"shore","name":"Shore","revision":0,"wallpaper":true,"background":{"type":"image","image":"assets/shore.webp"}}

For video use type "video" and a local MP4 or WebM asset. Use one background. Omit backgroundLight and backgroundDark. See docs/appearance.md for media limits. Users can also import media directly in Live wallpapers. Plain media needs no code permission.

For a drawn scene use

    {"id":"dusk","name":"Dusk","revision":0,"wallpaper":true}

Add effects.tsx beside theme.json. For example, draw a sky with a slow glow that stops under reduced motion.

    import React from 'react'
    import { useScene } from '@chatter/ui'

    export function DesktopWallpaper() {
      const { reducedMotion } = useScene()
      return <div style={{ position: 'absolute', inset: 0, overflow: 'hidden',
        background: 'linear-gradient(#111c40, #795891 72%, #ffb78d)' }}>
        <style>{'@keyframes tide { to { transform: translateX(18vw) } }'}</style>
        <div style={{ position: 'absolute', inset: '0 12% 0 -12%',
          background: 'radial-gradient(ellipse at 30% 65%, #ffac984d, transparent 48%)',
          animation: reducedMotion ? 'none' : 'tide 25s ease-in-out infinite alternate' }} />
      </div>
    }

DesktopWallpaper is click-through. Windows needs a compatible desktop host and the user grants desktop access for code. Use only DesktopWallpaper and optionally SharedRuntime for shared state. Use world.displays() there for display geometry and publish/useShared for a common clock or layout. Leave tools, navigation, window control and mouse capture out of wallpaper projects.

Each display renders its full area. Read width and height from useScene(). For a panorama convert local coordinates with toScreen({x,y}) to account for scale and negative display origins. Cache static scenery, limit pixel density and keep reducedMotion frames still.

Validate with suggest_appearance({id,checkOnly:true}). Inspect the standalone background with inspect_ui({action:"open",surface:"shell",id,width:1280,height:720}). Try a second aspect ratio with resize. This preview shows the wallpaper alone. Offer it with suggest_appearance({id}). The user chooses whether to save or apply it.

To verify desktop integration, check the selected wallpaper on the real displays, including behind icons and an overlapping window. Confirm that icons and windows remain clickable. Report any checks you could not run.

## Library

Live wallpapers has three tabs. Local contains projects on this device. Mine holds the user's copies on the server. Store lists published standalone wallpapers. A local proposal never uploads files. Users can back up a saved wallpaper, then explicitly publish that version. Editing a private backup leaves its public version unchanged until the user publishes again. Check the README, source and assets for personal data before sharing. ZIP transfers are limited to 256 MiB and uploads share the account quota with themes, shells and widgets.

## Bundled wallpaper

An ordinary theme can also export DesktopWallpaper from effects.tsx without the wallpaper flag. Background remains the chat view. Widgets can supply a wallpaper too. Only one source draws at a time. Automatic selection prefers the active theme's eligible wallpaper, then an eligible widget. An explicit selection in Live wallpapers takes priority. The user can switch wallpapers off independently.

## Performance and automatic pause

Live wallpapers share one frame limit across monitors (30 FPS by default, also 24, 45, 60 or unlimited). Use useFrame or requestAnimationFrame and elapsed time for motion. Chatter schedules these callbacks and running CSS keyframes for DesktopWallpaper and dedicated wallpaper controllers. No extra limiter is required. Video playback keeps its own cadence. Timers, CSS transitions and independent workers are outside the frame limit, so avoid using them as render loops.

The optional pause setting in Live wallpapers holds the last frame on all displays when any window is maximized or fullscreen. DesktopWallpaper and standalone wallpaper controllers stay mounted. Their animation frames and timers pause and resume with the same component state. Use useFrame and its dt for animation. Date.now() still reflects real time. A theme or widget sharing a controller with other layers keeps that controller running. Keep wallpaper-only animation and expensive work inside DesktopWallpaper. Keep a single simulation shared across monitors in SharedRuntime when the wallpaper is a standalone project.

For dense pixel particles or rectangles, use usePixelCanvas in DesktopWallpaper. It clips panorama drawing to the current monitor. Keep full scene coordinates. For smooth shapes or transparency use regular Canvas or WebGL. See docs/native-effects.md#performance.
For heavy math in effects.tsx use useComputeWorker from @chatter/ui (example in docs/native-effects.md). The function must be self-contained. Submit the latest inputs when free and render the last completed result while it works. Cache static drawing when the size or palette changes. Avoid starting one worker per particle or rebuilding canvases on every frame.

## Parallax and input

For cursor parallax, read useCursor() directly inside DesktopWallpaper. It returns local {x,y} or null before movement, on leave or with reduced motion. In the preview the coordinates are relative to the preview. usePointer(handler) receives only move and leave. Clicks go through to Windows. No overlay or hit target is needed.

    const { width, height } = useScene()
    const p = useCursor()
    const dx = p && width ? p.x / width - 0.5 : 0
    const dy = p && height ? p.y / height - 0.5 : 0

Shift distant scenery by dx * 8 and dy * 8 pixels and the foreground by dx * 32 and dy * 32. Leave a margin around each plane to hide its edges. The chat's parallax setting does not drive desktop layers.

For interaction with a companion, use a running theme or widget that supplies the selected wallpaper. Read Chatter input in WindowOverlay. For desktop proximity, project the same SpatialObject in WindowOverlay and DesktopOverlay with depth="desktop", proximity and onProximity only. This keeps icons clickable. Pass events to SharedRuntime with emit/useEvent, publish a small offset there and read it with useShared() in DesktopWallpaper. Default to zero before the first snapshot. Never cover the screen with a hit target. If clicks are requested, only the small interactive controls should intercept them.
`;
