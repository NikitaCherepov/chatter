import { DESIGN_FROM_BRIEF, DESKTOP_LAYERS, EXTENSION_CHOICES, IMAGE_GENERATION_RULE, WALLPAPER_GUIDE } from './extension-documentation';
import {THEME_NOTIFICATIONS_GUIDE} from './theme-notifications-documentation';
import {DESKTOP_SESSIONS_GUIDE} from './theme-desktop-sessions-documentation';
import {CHANNELS_GUIDE, CUSTOM_TOOLS_GUIDE, CUSTOM_TOOL_GUIDANCE} from './theme-custom-tools-documentation';
import {THEME_ROOMS_GUIDE} from './theme-room-documentation';
import {TOOL_SURFACES_GUIDE} from './theme-tool-surfaces-documentation';
import {SETTINGS_INTEGRATION_GUIDES} from './theme-settings-integrations-documentation';
import { APPEARANCE_LABEL_KEYS } from './appearance-shell-types';
import { APPEARANCE_PROJECT_LIMITS, EFFECT_MODULES } from './appearance-project';

// Handbook index and focused guides. API signatures live in chatter.d.ts.
import { SETTINGS_OPERATIONS_GUIDE } from './theme-settings-request-documentation';
import { THEME_SETTINGS_RESOURCE_EXAMPLES } from './theme-settings-resource-examples';
import { CHAT_SDK_GUIDE } from './theme-chat-sdk-documentation';
import { THEME_CHAT_EXAMPLES } from './theme-chat-sdk-examples';
import {THEME_EFFECTS_GUIDE} from './theme-effects-documentation';
import {THEME_DND_GUIDE} from './theme-dnd-documentation';
import { THEME_PACKAGES_GUIDE } from './theme-packages-documentation';
import { UI_TESTING_GUIDE } from './theme-ui-testing-documentation';
import {THEME_STORAGE_GUIDE} from './theme-storage-documentation';
import {THEME_CHARACTER_CHATS_GUIDE} from './theme-character-chats-documentation';
import {THEME_AI_GUIDE} from './theme-ai-documentation';
import {THEME_CHAT_SETTINGS_GUIDE} from './theme-chat-settings-documentation';

import { APPEARANCE_PARTS } from './appearance-styles';

const WORKSPACE_FILES = `${DESIGN_FROM_BRIEF}

Do not browse, read, copy or imitate the user's themes, shells or drafts unless the user explicitly requests it. This includes the active project.

Unless explicitly asked, never inspect Chatter's installation, processes, source or builds, even via shell commands. Creating, fixing or testing an extension grants no such access. Never reverse engineer missing docs. Report gaps or inspect_ui discrepancies with a brief expected vs actual example. Distinguish missing docs from API limits and offer documented alternatives.

${IMAGE_GENERATION_RULE}

Resolve paths from state.directory and state.draftsDirectory. Use state.profiles, state.drafts and state.incompleteDraftIds to choose an unused ID. Write new files directly in state.draftsDirectory/<id>/. For an edit, read only the requested project's files and preserve unrelated work. No directory scan or shell command is needed. Never scan .saved.`;

const APPEARANCE_GUIDE = `# Chatter themes and live wallpapers · Settings → Extensions

${EXTENSION_CHOICES}

Use read_file with the exact paths in sdk. Start with sdk.template. For a standalone desktop wallpaper read sdk.wallpaper (docs/live-wallpapers.md), then use wallpaper:true in theme.json. For a combined theme and wallpaper, omit this flag and export DesktopWallpaper alongside the theme's effects. Use sdk.nativeEffects with the relevant sdk.sections offset and limit for focused examples.

${DESKTOP_LAYERS}

${WORKSPACE_FILES}

## Style the existing Chatter interface

1. For a new theme choose an unused ID and copy template.json to .drafts/<id>/theme.json. For an edit keep the requested theme's ID and revision. If the user asks for the current theme, state.activeAppearanceId identifies it (null means standard), even under an active shell.
2. Set id to the folder name and give the theme a name. Start with light and dark palettes. Each has background, text and accent in #RRGGBB. Keep text readable. For optional settings and allowed ranges read docs/appearance.json. For a chat background use background.type "image" and background.image with an HTTPS URL or a file in assets/ (PNG, JPEG, WebP or GIF up to 8 MiB). For a silent looping chat video set background.type "video" and background.image "assets/city.mp4" (local MP4 or WebM up to 1 GiB, prefer H.264 or VP9). Use position and dim as for images. Keep the file in the project, never inline it in JSON or CSS. ZIP transfers are limited to 256 MiB. Themes, shells, widgets and wallpapers share the account storage quota. Keep unrelated settings intact.
3. Keep the shell field absent. No component, scripts, SDK imports or packages are needed. Leave .saved and .state.json to Chatter.
4. Check the sample chat with inspect_ui({action:"open",surface:"shell",id,dark:false}) and dark:true. Check reasoning, work log, streaming and final text. Close each session. See docs/testing-ui.md.
5. Validate with suggest_appearance({id,checkOnly:true}), then offer suggest_appearance({id}). The user chooses whether to save or apply. Publishing is a separate manual action.

## Day and night, layers and message animation

Keep background as the shared default. Optionally copy the entire background object to backgroundLight or backgroundDark (or both) and edit those independently. For example, use a daytime WebM and a different MP4 at night. Only the active wallpaper plays. The combined ZIP must fit 256 MiB.

For leaves, vines, snow, parallax, glowing lights or custom message reveals use native effects. See docs/native-effects.md for examples and limits. Use effects for layers, animations.userMessage for the outgoing reveal and animations.assistantMessage for particles after a reply. Keep the reply visible as it grows. Respect the user's motion settings.

## Portable fonts

Put WOFF2 (preferred), WOFF or TTF files under assets/ in the draft. Check language coverage, including Cyrillic when needed. Use one file per family alias, e.g. a variable font or separate aliases for distinct faces. The same size budgets as shell assets apply (32 MiB per file, 64 MiB total).
Add a top-level field to theme.json, for example "fonts": {"Night Type": "assets/night.woff2"}. Set typography.messageFont, uiFont or codeFont to "Night Type", or reference the exact alias in styles.css, e.g. .chat-title { font-family: "Night Type"; }. Chatter loads these files only for this appearance and includes them in the ZIP. No system installation, external URLs, @import or @font-face rules. Preserve existing mappings and files when editing.

## Custom native decorations with effects.tsx

Prefer the built-in layers above for simple effects. For custom drawing or motion tied to a message, explain that the theme includes executable code. Use effects.tsx beside theme.json as the entry point. Split complex effects into local components and helpers (docs/native-effects.md). Never embed source in theme.json. Theme cards indicate that code is present. It runs automatically when previewing or applying the theme with visual effects enabled.

Export Background for drawing behind the chat, Foreground (or default) for drawing on top. Each is an independent transparent frame per chat pane. Export WindowOverlay for one shared decoration across the native workspace in each window, even in a split layout. Use React, SVG, Canvas or WebGL. Static imports support local modules, 'react', 'three', 'gsap', 'framer-motion' and the shared subset of '@chatter/ui' in docs/shared-sdk.md. No npm installation, remote resources, unrestricted shell bridge, parent DOM or input contents. Keep text and controls clear. React and the effect hooks are globals.

Read sdk.guides.anchors for the anchor names, coordinate systems, ContentOverlay, SettingsOverlay, pointer input, frame timing and local assets. For an optional example of anchoring to a message, read sdk.examples.messageAnchor.

## Optional styles.css

For distinctive native chat styling write styles.css beside theme.json (never embed CSS in JSON). It overrides palette/material defaults. Preserve existing CSS when editing. Up to 32 KiB, 128 rules, 12 selectors per rule, 512 characters per value.

Read sdk.guides.styles before writing CSS. It lists every supported selector, property and limit. For a syntax example only, read sdk.examples.styles.
`;

export const THEME_STYLE_EXAMPLES = {
  'message-anchor.tsx': `export function ContentOverlay() {
  const cursor = useCursor();
  const messages = useAnchors('message-user');
  return <svg width="100%" height="100%">{messages.map(({id,rect}) => {
    const x = rect.x - 8, y = rect.y + 12;
    const near = cursor && Math.hypot(x - cursor.x, y - cursor.y) < 70;
    return <circle key={id} cx={x} cy={y} r={near ? 5 : 3} fill="#69a58a"/>;
  })}</svg>;
}
`,
  'selectors.css': `.reasoning, .work-log { padding: 4px 8px; border-radius: 10px; }
.composer { border-radius: 24px; transition: box-shadow 180ms ease-out; }
.composer:focus-within { box-shadow: 0 0 16px #b185ff40; }
.dark .message-user { background: linear-gradient(125deg, #332958, #252443); color: #fff; }
.chat-item.active .chat-title { font-weight: 700; }
`,
};

const SHELL_START = `# Chatter shells · Settings → Extensions → Shells

A shell replaces the workspace with a custom UI, such as a bar, a game or an interactive dashboard. For the chat background or desktop wallpaper use get_theme_docs. state.activeShellId identifies the active shell. state.activeAppearanceId is the native theme remembered underneath.

## Start here

${WORKSPACE_FILES}

1. Keep the requested ID for edits. Choose a free ID for new shells.
2. Read the React (templates/component/theme.json) or HTML (templates/html/theme.json) manifest. Set id and name. Write your own entry, layout and styles. Chatter manages revision, .saved and .state.json.
3. Read relevant APIs in chatter.d.ts and the guides below. Open examples only as needed.
4. Use shell:{version:1,language:"tsx",scope:"workspace",entry:"App.tsx"} or language:"html",entry:"index.html". Keep sources beside theme.json. Omit source, sourceFile, files and assets from the manifest.
5. Update README.md with controls, files and limitations. See docs/theme-files.md.
6. suggest_shell({id,checkOnly:true}) validates. suggest_shell({id}) offers a live preview. Only the user applies changes. Cancel keeps the draft. Publishing is a separate manual action. Test the actual shell with inspect_ui before offering it. See docs/testing-ui.md.

${CUSTOM_TOOL_GUIDANCE}

`;

const SHELL_SHORTCUTS = `## SDK shortcuts

- Chat → useConversation and MessageList. Mixed logs → VirtualList with followEnd. See examples/chat/Conversation.tsx and VirtualConsole.tsx.
- Reorder rows or cards → SortableList. See examples/dnd/SortableList.tsx.
- Tool windows → useTools, useToolWindow and ToolViewport. See examples/tools/ToolDesktop.tsx.
- Widgets in a theme → WidgetPicker for adding from the library, useWidgetLibrary for custom controls, useWidgets and WidgetViewport for live instances. Keep the picker visible even when empty. See examples/tools/WidgetDesktop.tsx and docs/tool-surfaces.md.
- Widget drafts → WIDGETS.md and useWidget. Reuse WidgetSurface for cards.
- Bundled files → assetSource. User-selected models → useLocalAsset. See examples/effects/ModelPicker.tsx.

`;

const REUSE_GUIDE = `## Build with reuse

- Prefer existing SDK state, loading, drafts, save and error handling. Read useChatterState({select:s=>s.dark}) or other fields where displayed. Keep chat subscriptions near message views.
- Compose panels and shared components. Extract repeated behavior while preserving custom markup, layouts and animation. SDK components are optional.
- MUST centralize colors and font families/sizes as CSS variables in global.css (import once). Use var(...) in components, inline styles and SVG. Reuse CSS classes. See docs/styling.md.
- Style and test text, code, links, images, galleries, attachments, errors and viewers in text-only, media-only and mixed messages.
- Provide a visible return button using useChatLibrary().openNative() or openNativeConversation(). Ctrl/Cmd+Alt+Backspace remains available for recovery.`;

const SHELL_INDEX = `## Guides

- docs/notifications.md: internal notification data, actions and custom rendering.
- docs/theme-files.md: portable sources and README.
- docs/ui-components.md: optional native controls and widget layouts.
- docs/storage.md: persistent theme variables.
- docs/packages.md: extra npm libraries.
- docs/testing-ui.md: inspect_ui checks.
- docs/effects.md: 3D, animation, assets and audio.
- docs/drag-and-drop.md: SortableList, sortable grids and custom dnd-kit interactions.
- docs/chat-sdk.md: chat, composer, models and media.
- docs/tool-surfaces.md: tool catalog and native content slots.
- docs/library.md: chat and folder menus.
- docs/runtime.md: state, navigation and isolation.
- docs/messages.md: content, streaming, workLog, tools, message actions, variants and speech.
- docs/session.md: context, models and voice.
- docs/custom-tools.md: tools callable by the model.
- docs/channels.md: direct events between widgets, shells and native themes.
- docs/desktop-sessions.md: chat/view ownership.
- docs/rooms.md: shared rooms, invitations, agents, multiplayer, useRoomSession, server.ts rules, private hands and dispatch.
- docs/chat-settings.md: per-chat preferences.
- docs/settings-sdk.md: headless settings editors.
- docs/settings.md: catalog and lower-level bridge.
- docs/settings-integrations.md: automation, connections and import.
- docs/settings-operations.md: account, memory, quotas and themes.
- docs/settings-intuition.md: intuition questions.
- docs/settings-profiles.md: prompts, personas and avatars.
- docs/character-chats.md: character binding and openings.
- docs/ai.md: streaming agents and images.
- docs/settings-instructions.md: questionnaire workflow.
- docs/settings-profile-images.md: avatar pickers and cropping.
- docs/media.md: images, viewers, documents and attachments.
- docs/confirmations.md: decisions and native fallback.
- docs/appearance.json: appearance fields and ranges.
- chatter.d.ts: bridge signatures and ThemeState. chatter-ui.d.ts: headless SDK and optional components.
- templates/component/ and templates/html/ contain shell examples.`;

const SHELL_LIMITS = `## Project rules and limits

Up to 256 runtime files, 1,500,000 source characters TOTAL including unused files. Extensions .ts/.tsx/.js/.jsx/.css/.json/.html, depth 8. Excludes theme.json, tsconfig.json, .d.ts, node_modules and hidden folders. See docs/theme-files.md.
React supports relative/index imports, JS-to-TS resolution and @/ aliases. Default-export a component. HTML uses relative scripts/styles with explicit filenames. General network access is blocked.
Backgrounds use assets/image.png (PNG/JPEG/WebP/GIF ≤8 MiB) or external HTTPS. See docs/appearance.md for native fonts and video. ZIP limits are 1024 entries, 96 MiB excluding video, 256 MiB overall. Uploads share a per-user quota.
- docs/shared-sdk.md covers activity, speech levels, storage and tool support across shells, widgets and native themes.
- docs/runtime-tools.md covers direct tool calls, live catalog, arguments and approvals for themes and widgets.
`;

// Keep the root handbook for people opening the directory and older servers with a single tool pair.
export const THEME_README = `# Local Chatter themes and shells

Native styling uses template.json and docs/appearance.md. For custom interfaces read docs/shells.md for the full SDK index. For an independent desktop background see docs/live-wallpapers.md. For standalone interactive objects use get_widget_docs. Manage access in Settings → Extensions → Permissions.
On servers without suggest_shell, use suggest_appearance for both.

${SHELL_START}
${REUSE_GUIDE}

See docs/native-effects.md for native layers and animations.
See docs/messages.md for streaming, workLog and message actions. For embedded tools see docs/tool-surfaces.md. For room sessions read docs/rooms.md.

${SHELL_LIMITS}`;

export const THEME_GUIDES: Record<string, string> = {
  'appearance.md': APPEARANCE_GUIDE,
  'theme-anchors.md': `# Effect hooks and native anchors

- useAnchors(kind?) returns visible {id,kind,rect,contentRect,hasBackground,seed}. Rects have x,y,width,height in CSS pixels from the top left of the layer. Conversation layers are clipped to the chat. Draw header ornaments in WindowOverlay.
- Export ContentOverlay for decoration attached to scrolling messages. Use the same viewport coordinates as Foreground. The browser handles scrolling between draws. Use Foreground for stationary controls such as the composer. For coordination across layers see docs/native-effects.md.
- id is a temporary React key. Use seed for deterministic variations per saved message, including after scrolling or reopening. Temporary outgoing rows may get a new seed on server acknowledgement. Do not retain offscreen messages. For a solid or translucent bubble use rect. For a transparent message prefer contentRect (approximate union of rendered content, falls back to rect for complex layouts). hasBackground describes the element's own background color/image.
- Chat kinds include message-user, message-assistant, message-streaming, avatar, message-name, message-image, reasoning, work-log, tool-call, chat-header, header-title, model-select, context-usage, cache-track, cache-fill, messages-panel, composer-panel, composer and send-button.
- Use WindowOverlay to draw on model-select (anchor.expanded follows its menu), context-usage, cache-track and cache-fill in the header. Hidden controls and a zero-width fill have no anchor.
- WindowOverlay has sidebar, sidebar-title, new-chat, chat-search, folder, chat-item, tools-panel, tools-button, tool-button, tool-content, chat-header, header-title, settings-button, settings, settings-header, settings-close, settings-nav, settings-group, settings-item and settings-content. Check anchor.active for the selected chat, open tool or current settings item and anchor.expanded for folders and panels. No names or chat IDs are exposed. Scroll or resize can remove anchors. Dialogs cover this layer. Message events and useScroll are per conversation only.
- Export SettingsOverlay to decorate the settings dialog and its surroundings after it opens. The layer spans the app window. Use useAnchors('settings')[0]?.rect for the dialog bounds. Anchor rects, cursor and usePointer events share the layer's top-left origin. Other anchors include settings-header, settings-title, settings-close, settings-nav, settings-group, settings-item (active for the selected item) and settings-content. No values, labels or field contents. Leave room for the title, close button and assistant on the left. Drawing passes clicks through. Allow for narrow margins on small windows.
- usePointer(e => {...}) reports type down/up/click/move/leave, x, y, button, vx and vy (CSS px/s). For click-only ripples check e.type === 'click' && e.button === 0. e.anchor on a press or click identifies the nearest supported part. useScroll(({top,delta}) => {...}) reports conversation scroll in CSS pixels. Call hooks at component top level.
- Runtime has world queries in window pixels and a JSON map of native destinations via ui.tree(). See docs/native-effects.md for world.waitFor and optional ui.open and ui.close navigation.
- For interactive designs see useInteraction, navigation and optional useThemeTools in docs/native-effects.md. With Runtime, use emit(name, payload, {chatId}) and useEvent for one-off commands in the calling chat. Ordinary decorations pass input through by default.
- useMessageEvents(({type,role,anchor,duration,delay}) => {...}) reports visible events. Check type. A streamed reply can emit streamStart once on its first visible text (duration and delay are zero), then complete when saved. Other new messages emit arrival. Old history never replays. Times are milliseconds.
- useArrival(({type,role,anchor,progress}) => {...}) draws only for arrival and complete, from the end of the delay through progress 1. Release temporary objects at 1. See docs/native-effects.md.
- useCursor() returns {x,y} or null. useScene() subscribes to the whole scene. getScene() reads once. Fields are width, height, palette, mode, intensity (0..1), cursor, anchors, visible and reducedMotion.
- useFrame((scene, dt) => { ... }) runs while visible. dt is seconds. For animation draw into a ref here instead of setting React state on every frame. Respect reducedMotion (draw a still frame) and intensity. The effects switch disables all layers.
- For a private map, obstacles, pixel terrain or a route inside a widget use useSpace. For a journey between maps use world.travelBetween. Use transitions for connections between anchors and build.propose for missing ones. See docs/native-effects.md for examples, collision shapes, createPhysics and createCrowd.
- For autonomous choices, interruptions and delayed reactions see useBehavior in docs/native-effects.md. Keep one decision maker in SharedRuntime.
- For local images list paths in theme.json, e.g. "effectAssets":["assets/leaf.png"], then use asset("assets/leaf.png") as an image source. PNG, JPEG, WebP or GIF only.
`,
  'theme-styles.md': `# Native styles.css reference

For distinctive native chat styling write styles.css beside theme.json (never embed CSS in JSON). It overrides palette/material defaults. Preserve existing CSS when editing. Up to 32 KiB, 128 rules, 12 selectors per rule, 512 characters per value.

Selectors: ${APPEARANCE_PARTS.map(part => '.' + part).join(', ')}.
.model-select is the button in the chat header. Its menu and account settings keep their own styles. .context-usage covers the token count and cache indicator. Style the meter with .cache-track and .cache-fill. Chatter controls the percentage and hides the indicator in narrow panels.
.reasoning and .work-log fit their visible contents up to the width of the message column. Place ornaments relative to each block and allow for changes during streaming, expansion and collapse.
.settings is the settings dialog. Use .settings-header, .settings-title, .settings-nav, .settings-group, .settings-item, .settings-item.active and .settings-content for its parts. .tool-button.active targets an open tool. Keep controls readable and unobstructed.
.message-user styles your own message bubble. .message-assistant styles the same bubble from the first token through completion. Use .message-streaming for optional overrides during generation. Keep padding and corners on .message-assistant to avoid layout shifts. .message-name and .message-time target the author and timestamp.
.reasoning covers the reasoning toggle and text. .reasoning and .work-log default to the regular theme palette without wallpaper correction. Check readability on the actual wallpaper. .work-log colors the activity summary, error count and intermediate messages. Use .work-log-error for a separate error count color. Use .tool-call for individual action cards (including :hover). Card text defaults to the card palette, independent of the summary. Set color explicitly only when it contrasts with the card background. Reasoning and activity sit on the wallpaper outside the answer bubble. Check both palettes while generating and after completion.
.message-link styles Markdown text links, excluding images and file/chat buttons. Defaults adapt to the bubble background. To override only links in one context, use e.g. .light .message-assistant .message-link { color: #8A0056; }. Also supported inside .message-user, .message-streaming, .reasoning or .work-log. Check links on the bubble and wallpaper separately.
Use .chat-item.active for the selected chat. Its title, date, menu and drag buttons, unread badge and search snippet have their own colors. Style them with .chat-item.active .chat-title, .chat-item.active .chat-time, .chat-item.active .chat-action, .chat-item.active .chat-unread and .chat-item.active .chat-snippet. Use .chat-item.active::before for the built-in selection bar (background: none to hide it). For decorative ::before and ::after use the parts in docs/native-effects.md. For hover, put :hover on the row, e.g. .chat-item.active:hover .chat-title.
Optional suffix :hover, :focus-within, :focus-visible or :disabled. Optional prefix ".light " or ".dark " to override common rules for one palette. Comma groups work. Only @keyframes and local background-image URLs as described in docs/native-effects.md are allowed. No other selectors, at-rules, variables, escapes or !important. Keep text readable in both modes. Keep focus and disabled states distinct.

- Colors: #RGB, #RGBA, #RRGGBB, #RRGGBBAA, rgb(), rgba(), hsl(), hsla(), transparent, currentColor, white, black.
- color, caret-color, background-color, background (color, none or one gradient), background-image (gradient, none or local url("assets/leaves.png")). linear-gradient with optional angle in deg or direction like to right, radial-gradient with optional circle/ellipse at X% Y%. Use 2–12 color stops with optional percentages.
- border and border-top/right/bottom/left: none, 0 or 0–4px solid/dashed/dotted/double color, also border-color and individual side colors. border-radius: 1–4 px or % values. padding: 1–4 values 0–28px on .composer, .message-user, .message-assistant, .message-streaming, .reasoning and .work-log only.
- box-shadow up to 10 layers, text-shadow up to 4. Use none or comma-separated layers. Optional inset first for boxes, x/y offsets ±24px, blur 0–48px, box spread ±8px, color.
  Use padding for inner spacing. Avoid simulating padding with box-shadow. Outer shadows take up no layout space, so two 4px spreads overlap across a 6px gap. Check the author line, reasoning, work log and reply together in preview.
- font-family: one name from docs/appearance.json fonts (Pixelify Sans is bundled with Latin and Cyrillic) or the theme's fonts map. font-size 12–22px, font-weight normal/bold/100–900, font-style normal/italic, letter-spacing -0.5–2px. text-transform uppercase/lowercase/capitalize/none on .sidebar-title, .new-chat, .folder, .chat-title, .header-title and .message-name. On .avatar use image-rendering: pixelated or auto.
- .wallpaper only accepts background-image with a gradient. On images and videos Chatter uses the gradient to choose readable chat colors and adds a neutral tint only if needed. Explicit CSS text colors override automatic colors. No states or selector groups for .wallpaper.
- transition: color, background-color, border-color, box-shadow, text-shadow or border-radius, each with duration in ms (0–999) and optional ease, ease-in, ease-out, ease-in-out or linear.
`,
  'live-wallpapers.md': WALLPAPER_GUIDE,
  'shared-sdk.md': `# Shared hooks for native themes, shells and widgets

Import named hooks from '@chatter/ui'. In effects.tsx these hooks are also globals.
Keep host subscriptions and side effects in one persistent component. Skip hooks your design does not use.

- useSdkCapabilities() reports bridge support for activity, speechLevel, storage, tools, themeTools and channels. Check support before mounting a component that needs the host. This does not grant tool permissions.
- useActivity() returns {generation, generating, streaming, speech, voice, call, muted, composerFocused, typing, lastActivityAt}. Generation progresses through idle, waiting, optional reasoning and content. generating tracks the pending response, streaming means answer text has started. Speech is idle/loading/playing/paused for message playback. Voice input is idle/requesting/recording/transcribing. Voice call is idle/connecting/listening/transcribing/thinking/speaking/muted. No transcripts are needed.
- composerFocused follows focus in Chatter's native message field, including keyboard navigation. typing starts on edits and clears on blur or after 1200 ms without edits. lastActivityAt is the last observed UI action in this view (Unix milliseconds, null before the first event). Rapid actions are grouped within 500 ms. No key names, input values or drafts are included in these signals.
- useSpeechLevel() reads post-volume playback level 0..1 or null when inactive or unavailable. It measures message playback, not microphone audio. Subscribe only where the level is used.
- useThemeStorage(key, initial) returns [value, setValue, meta]. Keep infrequent device-local JSON preferences here. Check meta.ready and meta.error. See docs/storage.md.
- useAgent(), useAgentSessions(), useImageGenerator() and useDecision() belong in the controller. Requests stay with the instance across display and layout changes.
- useClock(intervalMs) pauses while hidden. useThemeTools registers tools the bot can call. useTool, useToolCatalog and useToolResource request built-in Chatter tools. See docs/runtime-tools.md for argument schemas, result handling, cancellation and approvals.

## Native effects

These are the supported @chatter/ui exports in effects.tsx. The applied main window's Runtime connects to the live host. inspect_ui connects Runtime to disposable sample data. Release previews, detached windows and other layers can draw and use local events. Keep a visual fallback there. The activity source is the main conversation. Use per-layer useMessageEvents for pane-specific events. Persisted keys belong to this theme ID and account. Use publish for transient values and read them with useShared in drawing layers.

    import { useActivity, useSdkCapabilities } from '@chatter/ui'
    export function Runtime() {
      const caps = useSdkCapabilities()
      const { generation, speech } = useActivity()
      React.useEffect(() => {
        publish({ generation, speech, live: caps.activity })
      }, [generation, speech, caps.activity])
      return null
    }
    export function Foreground() {
      const state = useShared()
      return state?.speech === 'playing' ? <div>♫</div> : null
    }

Use tools only for requested behavior. The first service request from a theme or widget, including a catalog read, asks for session or permanent access unless already granted. Declining gives runtime_access_denied and leaves drawing enabled. Normal server checks and confirmations still apply. The default scope is the main chat. Pass {scope:'account'} for account operations. Never poll a command or repeat it on render. No raw Electron, settings, message or microphone bridge is available to effects.
`,
  'native-effects.md': `# Visual effects for themes and widgets

${DESKTOP_LAYERS}

For shared hooks, activity, playback, persistence and invoking tools from Runtime see docs/shared-sdk.md.

For an ordinary theme, merge these optional fields into a copy of template.json. Use existing project files or add your own assets first. Leave shell absent. For a standalone effect widget, keep the widget manifest from get_widget_docs and skip to effects.tsx. The preview, reduced motion and visual effects setting also apply here.

{
  "effects": [
    {"type":"image","image":"assets/trees.webp","fit":"cover","parallax":10,"opacity":0.35},
    {"type":"particles","kind":"petals","count":36,"size":[7,19],"speed":[12,42],"sway":0.8,"rotation":true,
     "interaction":"attract","strength":0.8,"radius":180,"inertia":0.85,"damping":0.96,"returnSpeed":0.15},
    {"type":"particles","kind":"fireflies","count":15,"mode":"dark"}
  ],
  "animations": {
    "userMessage":{"duration":400,"mask":{"type":"pixels","size":8,"direction":"bottom-up"}},
    "assistantMessage":{"duration":520,"particles":{"kind":"petals","motion":"gather","count":24}}
  }
}

## styles.css example for the same project

    .message-assistant::after, .message-user::after {
      content: ""; width: 96px; height: 32px; right: 6px; top: -20px;
      background-image: url("assets/vine.png");
      animation: sway 4s ease-in-out infinite alternate;
    }
    .composer { backdrop-filter: blur(12px); }
    @keyframes sway { from { transform: rotate(-4deg); } to { transform: rotate(4deg); } }

Use PNG, JPEG, WebP or GIF under assets/ for all decorations (8 MiB each). The app includes referenced files in exports. No external URLs, HTML, scripts or artwork field. Check contrast and keep decorations clear of text and actions.

## Layers

List up to 8 objects in drawing order above the wallpaper and behind the chat. Each can have mode light or dark (omit for both), parallax -60 to 60 px. An image needs image, optional opacity 0..1, fit cover/contain/stretch, position top/center/bottom, animation sway/float/pulse, speed 0..10.
For particles choose kind snow/rain/petals/fireflies/sparks, color #RRGGBB or an image. count 1..160 (32 default, 320 total). size 1..128 px, speed 0..600 px/s and opacity 0..1 take a number or [min,max]. Optional rotation boolean, wind -5..5, sway 0..5, interaction repel/attract.

### Cursor interaction

On a wallpaper particle layer, set interaction to attract or repel. Particles drift back to their natural path after the pointer moves away. Leave parallax out to keep the wallpaper still. The following optional numbers go alongside interaction in the same layer and do not apply to message animations.

- strength 0..3 controls the pull or push (default 1 for attract, 1.8 for repel, 0 disables it).
- radius 1..600 sets the reach in CSS pixels from the natural path (default 140).
- inertia 0..1 controls how slowly particles respond to changes (default 0.8). Higher values feel heavier.
- damping 0.1..1 controls how quickly oscillations settle (default 0.96). Lower values give more bounce.
- returnSpeed 0.01..1 sets the restoring force (default 0.15). Higher values bring particles back faster and keep them closer to their natural path.

## Arrivals

Outgoing messages use animations.userMessage or fall back to motion. An explicit userMessage animation in a theme with effects.tsx takes priority over the send flight while visual effects are enabled. Otherwise the user's flight preference takes priority. Use effect pixels/petals/glitch/ink/dust/scan/dissolve or combine components. duration 50..1600 ms, delay 0..800 ms. Optional keyframes names a definition in styles.css.
Optional mask types pixels, dissolve, ink, scan, image. Set image for an image mask (alpha channel), size 3..96 px for pixels, direction bottom-up/top-down/left-right/right-left for a sweep. Optional particles use kind/image, color, count, size, speed, opacity, wind, motion gather/scatter and delay in ms.

## Drawing with effects.tsx

For animation import useFrame from @chatter/ui. Call useFrame((scene, dt) => { /* draw using dt in seconds */ }) in a layer or defineWidget.controller(). On a widget card keep one simulation in the controller and pass a compact snapshot to view(). For pointer trails in a visual layer use usePointer(e => { if (e.type === 'move') addPoint(e.x, e.y) }). Under reduced motion draw a still image.

Keep the public layer and runtime exports in effects.tsx. A single file still works.
For larger themes use the same local imports as shells and widgets. Example with three files:

    // effects.tsx
    export { Background } from './layers/Sky';

    // layers/Sky.tsx
    import { sky } from '@/palette';
    export function Background() { return <div style={{ position: 'absolute', inset: 0, background: sky }} />; }

    // palette.ts
    export const sky = 'linear-gradient(#142540, #347780)';

Use static imports and re-exports with ./ or ../ inside the theme, or @/ from its root.
Local .js, .jsx, .ts, .tsx and .json modules support extensionless paths and directory indexes.
Only modules reachable from effects.tsx travel with the theme. Keep styles.css separate.
In widgets you can also import './effect.css' from the script. Visual layers load that stylesheet in their own frame. Import each stylesheet from JS/TS directly. CSS url() accepts fragments and data URLs. For project images use asset() in a component.
The entry and all modules share one budget of ${APPEARANCE_PROJECT_LIMITS.files} files and ${APPEARANCE_PROJECT_LIMITS.sourceLength} source characters.
Bundled imports: ${EFFECT_MODULES.join(', ')}. See docs/shared-sdk.md for the supported hooks.
External npm packages and dynamic imports are unsupported.

Choose the simplest drawing surface that fits the design. Background and Foreground stay in the chat viewport. ContentOverlay scrolls with the history. WindowOverlay covers the workspace below dialogs. SettingsOverlay covers the window while settings are open. Each layer gets an isolated document and module state. Keep rendering resolution bounded, reuse textures and dispose resources on unmount. Drawing hooks stop while hidden. Under reduced motion render a still image.

## Performance

Start with ordinary React and CSS for simple views. Use these hooks from @chatter/ui only where relevant.

- For an expensive calculation triggered by a button, call useWorkerTask inside defineWidget.controller() or an effect. Example inside controller():

    const { run, busy, value, error } = useWorkerTask((values: number[]) => values.reduce((a,b) => a+b, 0))
    return { busy, total: value, error, calculate() { run([1, 2, 3]) } }

  Read busy, total and error in view() and call calculate on click. Pass all inputs explicitly. The worker cannot see component variables or imports. run returns false while busy or stopped. The previous value stays available. A failed task exposes an error string. Remount to retry. Keep card data JSON-safe. For continuous updates use useComputeWorker below.
- For many hard-edged pixels in a visual effect, use one reusable batch. Example inside DesktopWallpaper():

    const ref = usePixelCanvas((p, scene, dt) => {
      p.clear(0x132034)
      p.rect(0, scene.height - 4, scene.width, 4, 0x408090)
      p.dot(scene.width / 2, scene.height / 2, 0xc2fbf8, 2)
    })
    return <canvas ref={ref} />

  Each frame starts transparent. Colours are opaque 0xRRGGBB. Use scene coordinates and integer sizes. In a panorama each display allocates only its visible rectangle (p.x, p.y, p.width, p.height). Skip objects outside it when possible. The hook clips automatically. For custom drawing scene.viewport gives the same rectangle when available. Run shared simulations once in SharedRuntime. Use Canvas or WebGL directly for gradients, blending, or smooth motion. A worker alone cannot reduce fill cost.
- With Show FPS enabled, hover the title counter. SDK fps counts frame callbacks per layer. Mean and max measure synchronous JS in the SDK frame loop only. Worker max shows the longest completed worker calculation in the sample. GPU time, custom RAF and React layout are outside this measurement.

## Background computation

For expensive particle updates, noise or geometry in a theme, widget effect or live wallpaper, import useComputeWorker from @chatter/ui. Call it in effects.tsx or a named widget effect layer. In a card's App.tsx use defineWidget.controller() and return the result to view() as JSON. The hook is unavailable in widget view() and shell App.tsx. Keep drawing on useFrame with the latest completed result. If several views need the same simulation, run it once in SharedRuntime and publish compact snapshots.

    import React from 'react'
    import { useComputeWorker, useFrame } from '@chatter/ui'

    export function Background() {
      const canvas = React.useRef<HTMLCanvasElement>(null)
      const points = React.useRef(new Float32Array(0))
      const submit = useComputeWorker((time: number) => {
        const values = new Float32Array(512)
        for (let x = 0; x < values.length; x++) values[x] = 60 + 35 * Math.sin(time + x / 30)
        return values
      }, values => { points.current = values }, error => console.warn(error))
      useFrame(scene => {
        const ctx = canvas.current?.getContext('2d')
        if (!ctx) return
        ctx.clearRect(0, 0, 512, 120)
        ctx.fillStyle = '#65a3da'
        if (scene.reducedMotion) { ctx.fillRect(0, 60, 512, 2); return }
        submit(performance.now() / 1000)
        points.current.forEach((y, x) => ctx.fillRect(x, y, 1, 2))
      })
      return <canvas ref={canvas} width={512} height={120} />
    }

- Pass a self-contained function or arrow. Only its code runs in the local worker. Pass inputs explicitly. It has no closure, imports, React, DOM, host bridge or network access. The result and error callbacks run in the layer and can use refs.
- submit(input, transfer?) starts the worker lazily and returns true for an accepted task. While busy it returns false immediately, keeping the drawing clock independent and the queue empty. For simulation time use timestamps or accumulate dt until accepted.
- Use structured-cloneable inputs and results. To move a buffer, call submit(array, [array.buffer]). Only accepted transfers detach the input. Return an ArrayBuffer, typed array or ImageBitmap directly for automatic transfer back. Close old bitmaps when replacing them.
- Unmounting the component or changing the function source terminates the worker and drops unfinished results. A worker or serialization error stops submissions and calls the optional third argument with an Error. Without a handler, the effect reports the failure. Remount to retry. Keep a still image or the last good result available.

## Coordinates and attachment

Local hooks use CSS pixels from the top left of the viewport, including in ContentOverlay. Use scene.width and scene.height for drawing, even in a long history. Chatter handles scene.scrollTop automatically. Keep only the visible anchors. Attach DOM, SVG or a small canvas to an anchor or its id. x and y are fractions of the anchor width and height, default 0. Set content to follow contentRect. Children unmount when the anchor leaves view, so keep simulation state in their parent.

    export function ContentOverlay() {
      return useAnchors('message-user').map(a =>
        <Attached key={a.id} anchor={a} x={1} y={0.5}>
          <div style={{marginLeft:4,width:6,height:6,borderRadius:6,background:'#69a58a'}}/>
        </Attached>);
    }

## Optional shared state within one window

For coordinated views export a Runtime React component. It mounts once in the WindowOverlay frame, including when no WindowOverlay component is exported. Keep persistent logic in Runtime and return null. useWorld() subscribes to visible anchors across panes and settings in window CSS pixels. getWorld() reads once. Each anchor has a surface number matching the local scene.surface. IDs and surfaces are temporary. Track disappearance and re-entry. toWindow(p) and toLocal(p) project points or rects using scene.origin. <Attached point={p}> accepts a window point directly in any layer.

Publish compact JSON on state changes from Runtime (up to 65536 characters). Each view receives the latest snapshot via useShared() or getShared(), initially null. Newly opened views pick it up too. Keep animation ticks local. State ends with the controller. By default each window has its own controller.

    export function Runtime() {
      const active = useWorld().some(a => a.kind === 'settings');
      React.useEffect(() => { publish({active}); }, [active]);
      return null;
    }
    export function WindowOverlay() {
      const state = useShared();
      return state?.active ? null : <div style={{height:2,background:'#69a58a'}}/>;
    }

## One scene across windows (optional)

Export SharedRuntime instead of Runtime for a single controller in the main window across all detached chats. WindowOverlay still renders per window. Keep simulation, channels, useThemeTools and world queries in SharedRuntime. Use publish and useShared for drawing, emit and useEvent for interaction. Untargeted events from secondary windows go back to the controller. Ordinary Runtime without DesktopOverlay keeps the per-window behavior.

In shared mode getWorld() uses global screen DIPs on the live desktop. An anchor's windowId matches the temporary id in world.windows(). Convert a local CSS point or rectangle via toScreen(p), and a screen point or rectangle via fromScreen(p) inside each view. These include zoom, window origin and scene origin. toWindow and toLocal remain local to one window. scene.view gives that projection's {id,x,y,scale} when connected. Before connection or in a standalone preview the fallback is window coordinates.

- To land on controls INSIDE another Windows app, useWorld({ externalControls: { windowId } }) in SharedRuntime while visiting that window. Pass false when leaving or when the id is unknown. Alternatively useWorld({ externalControls: true }) samples up to three frontmost visible external windows. Default is off. Requires DesktopOverlay and desktop access in an applied theme or active widget. This reads geometry only, never labels, values or clicks.
- After the first sample, use the same world APIs, e.g. world.nearestSurface({ x: feet.x, y: feet.y, kind: 'external-control', direction: 'down', maxDistance: 160, size }). To narrow by role use properties: { role: 'button' }. Roles: button, tab, toolbar, listitem, treeitem, menuitem. For nearby candidates use world.query({ kind: 'external-control', visible: true, collidable: true, near: { x, y, radius: 300 } }) and match anchor.windowId before planning. IDs are temporary. Track the anchor itself with world.attach, since controls can move within their window.
- Window motion updates between samples. Internal layout changes (e.g. scrolling) may lag by seconds. Some apps expose few or no controls, results are capped at 256 per window. If a target is missing, obscured or not ready, keep a safe position or use ordinary window edges. Never force repeated flights to an invalid target. Manual placement can favor that window until departure. Do not trap a character there unless requested.
- world.windows() returns {id,kind,rect,visible,minimized,maximized,z,widget?} entries. The primary Chatter window is 'main' and detached chats are 'chat'. Filter on visible && !minimized before starting new effects. For a specific conversation use the windowId on its composer or message anchor. world.displays() returns {id,rect,workArea,scale} in DIPs. Origins can be negative. useWorld() also refreshes on layout changes.
- For a starting position on the primary desktop, subscribe in SharedRuntime with useWorld() and read the following on render. Put origin alongside other shared state. While it is absent (preview or access off), start in WindowOverlay using toScreen({ x: 24, y: 120 }). Reuse the same object id and leave manual drag offsets to SpatialObject.

      const screens = world.displays()
      const area = world.status().desktop && (screens.find(s => s.rect.x === 0 && s.rect.y === 0) ?? screens[0])?.workArea
      const origin = area ? { x: area.x + Math.max(0, area.width - width - 24), y: area.y + Math.max(0, area.height - height - 24) } : undefined

- publish keeps the last snapshot. When a particle system empties, publish one final empty frame before skipping idle updates. If desktop access is off, leave room for the entire effect inside the window, including below the emitter.
- Export DesktopOverlay or DesktopWallpaper only for requested desktop effects. Either opts into shared mode. On Windows an applied theme or active widget requests desktop access unless permission is saved for this account and project. Permanent grants survive project updates. New permissions are requested on first use. The user can revoke access in Settings → Extensions → Permissions. Preview and refusal leave in-app drawing available. The tray can pause and resume the current session. A wallpaper alone keeps SharedRuntime running while in-app SpatialObject and WorldView stay local. For desktop projections and window-control requests, export DesktopOverlay.
- For SpatialObject, export the same view as WindowOverlay and DesktopOverlay and let the SDK choose the projection. Keep one simulation clock in SharedRuntime with useFrame and publish its state. Each view draws that state. Only raw drawings such as independent canvases need to select a rendering path with world.status().desktop.
- With permission DesktopOverlay renders once per monitor over its workArea, including over Chatter and other apps. Use a clipping owner for desktop scenes as shown below. scene.view.id is the display id there. Keep each view transparent, clip to its own viewport and pass through input. useInteraction accepts at most 8 regions up to 256 × 256 CSS px there. Never cover native controls. The main controller can keep animating while hidden. Normal visibility rules still apply to privileged hooks.
- DesktopWallpaper paints behind icons on each full display. See docs/live-wallpapers.md for a standalone project, per-monitor coordinates and source selection. A theme can pair this passive layer with Background for the chat. Each serves a separate purpose.
- Desktop mode adds widget windows and their published widget and widget-region anchors, plus up to 128 external windows on supported systems. world.status().tracking indicates whether native tracking is running. world.windowAt(x,y) returns the first visible bounding box in front-to-back order, smallest z first. This is approximate geometry. No window titles or text. Handle disappearances, minimization, overlaps and changes of monitor. Each desktop widget has its own logical windowId, rectangle and anchors, even when multiple widgets share a single monitor surface. Use the widget's peer for channels. Moving a desktop widget between monitors preserves its running instance. Changing placement can remount it. Disabling desktop effects leaves the user's desktop widgets running.

## One view across Chatter and displays

### SpatialObject

Use the same component for a theme, an effects widget, or a named overlay of a defineWidget card. Start in WindowOverlay. For desktop use, export the same view as DesktopOverlay too. The SDK chooses the projection, shares placement within this instance, handles zoom, clipping, hover and mouse capture, and retains the grab offset. For a decoration local to SettingsOverlay, pass the id of a settings anchor from useAnchors(). Its lifetime is the open dialog. No custom pointer relay or second controller is needed.

    import React from 'react'
    import { SpatialObject, useShared, useWorld, publish, useEvent, type SpatialHandle } from '@chatter/ui'
    const actor = React.createRef<SpatialHandle>()
    export function SharedRuntime() {
      const anchors = useWorld()
      const replies = anchors.filter(a => a.kind === 'message-assistant')
      const home = replies[replies.length - 1]
        ?? anchors.find(a => a.kind === 'composer')
      const header = anchors.find(a => a.kind === 'settings-header')
      React.useEffect(() => { if (home) publish({ id: home.id }) }, [home?.id])
      const visitHome = () => { if (home) void actor.current?.travelTo(home, { movement: 'fly' }) }
      useEvent('return', visitHome)
      const wasOpen = React.useRef(false)
      React.useEffect(() => {
        if (header) void actor.current?.travelTo(header, { movement: 'fly' })
        else if (wasOpen.current) visitHome()
        wasOpen.current = !!header
      }, [header?.id])
      return null
    }
    export function WindowOverlay() {
      const id = useShared<{id:number}>()?.id
      // Leave depth and elevation on auto so higher windows can cover the marker.
      return id == null ? null : <SpatialObject ref={actor} id="marker" anchor={id}
        position={{ x: 8, y: -30 }} width={30} height={30} anchorLoss="hold" draggable
        onInteraction={e => { if (e.type === 'click') actor.current?.resetPosition() }}>
        <span style={{ fontSize: 24 }}>✦</span>
      </SpatialObject>
    }
    // For desktop only when requested: export { WindowOverlay as DesktopOverlay }

- Use a stable unique id for each object in an extension. With one object the default id is enough. Render the same ids in all projections. With a world anchor or its id, position is an offset from the current top left. Without an anchor position is in screen coordinates. Width and height are optional. Keep the hit area within useInteraction limits.
- Keep depth="auto" during a trip. A support and a drawing layer are independent. For a custom path, clear anchor on takeoff, supply absolute screen positions, then bind the destination with a relative offset on landing. The SDK keeps the source plane until the body leaves it and recognizes entry into Chatter, including detached chats. A window moving over a stationary object still covers it. For external destinations prefer travelTo with a window anchor.
- For a mobile object use anchorLoss="hold" to keep its last valid screen position when its anchor disappears, including while a dialog closes. Rebind it or start another trip when ready. An object needs a valid first placement. Default "hide" hides missing explicit anchors. depth="window" always requires a window at rest.
- To visit settings, keep the same WindowOverlay object. With no desktop access the extension's WindowOverlay frame can appear above the dialog during a visit. Keep unrelated background decoration in the regular background layer. SettingsOverlay is for separate dialog decorations.

- Keep the object mounted through changes in useWorld(). A click can call the handle directly. To run controller logic instead, send emit('return') from the click handler. Pass the destination anchor to travelTo. The SDK follows it and keeps the landing offset, even when you publish that same anchor after arrival. Declaring a different anchor replaces the landing. resetPosition() explicitly restores the declared anchor and offset.
- For private position reads use ref.current?.bounds() in the controller. It returns a copy in screen DIPs, or null when hidden or unmeasured. Use visibility() separately for occlusion.
- To let other extensions see this object, render it in WindowOverlay with a controller (export SharedRuntime for a theme) and supply public properties. Example: <SpatialObject id="ball" width={32} height={32} position={start} draggable properties={{ sport: 'volley' }} collidable={false}>…</SpatialObject>. This publishes one object across all views and tracks drag, travel, size and anchors automatically. Use a unique id per controller. It disappears when hidden, empty, unmounted or properties are removed. Omitting properties keeps it private. Collidable defaults to true for a published object. Use useWorldObject for custom drawings, never twice for the same id.

- depth="auto" starts at the anchor or on the Chatter window when inside it, behind windows on bare desktop. A manual drop selects the top visible window at the pointer (including external apps and maximized windows), or bare desktop. Higher windows cover it. depth="desktop" stays behind windows. depth="window" requires a window anchor or attachment. depth="topmost" draws above windows. All modes respect desktop permission. An attached object follows movement, hides on minimize, and an auto drop detaches on window closure.
- elevation="auto" lifts on hover or capture, picking a new support on drop. attached keeps the original attachment and occlusion during interaction. interactive lifts temporarily and retains the original attachment with the drag offset. floating ignores window occlusion.
- SpatialObject uses its own rectangle for pointer input. Oversized targets can render but receive no clicks. In-app layers allow 64 targets up to 512 × 512 CSS pixels each, DesktopOverlay allows 8 up to 256 × 256 each. For a large scene draw it once and use small useInteraction targets for controls. Published world objects and their actions do not each need a pointer target.
- For passive proximity use <SpatialObject proximity={120} onProximity={e => setNear(e.type !== 'leave')}>. The owning view receives enter/move within the radius (maximum 256 screen units) and leave with null distance and direction. Distance is measured from the nearest point of the rectangle, zero inside. Direction is the unit vector from the center toward the pointer, zero at the center. Works on the desktop projection over other apps as well. With proximity alone, the object stays click-through. Opt into clicks or dragging separately with onInteraction or draggable. Use the same props and id in both projections.
- Pass ref={ref} with const ref = React.useRef(null) in the owning view (WindowOverlay or SettingsOverlay). ref.current.resetPosition() clears manual placement and drag offset without remounting. In WindowOverlay, attach(windowId) follows a visible window from the current position, detach() releases it to the desktop and bringToFront() lifts it until the next placement. visibility() reports "visible", "partial" or "hidden" for the current rectangular bounds. Keep a stable key. Set width/height for an explicit footprint or allow measurement after layout.
- onCollision={hit => ...} signals a newly crossed edge, including motion of the obstacle. Optional collisions={{ kind: 'window' }} filters by kind. properties and excludeSelf also work. Contacts test the moving object's box against published shapes or ordinary bounds and skip self-published objects by default. Local views without the controller only see local anchors. The handler decides whether to stop, bounce or ignore. No automatic gravity or movement.
- draggable manages the offset. onInteraction(event) runs in the owning view and receives type, x, y, dx, dy and position in world units. Avoid adding the same delta again. Changing the React key remounts an object. Simulation and persistent data still belong in the controller.

WorldView projects a screen rectangle into a WindowOverlay or DesktopOverlay. Export the same component on both to draw the part intersecting each display, with a fallback inside Chatter when desktop drawing is unavailable. Omit DesktopOverlay for in-app drawing only. Child React state belongs to that projection. Keep object state in SharedRuntime. Set interaction to an event name to receive down, drag, up, cancel, click, enter and leave via useEvent in the controller. Position and total deltas are in world units. The usual hit area limits apply. Keep the view mounted during a gesture. WorldView alone in DesktopOverlay has no window clipping. For portable objects prefer SpatialObject. This example stays inside Chatter.

    import React from 'react'
    import { WorldView, useEvent, useShared, publish } from '@chatter/ui'
    export function SharedRuntime() {
      const [bounds, move] = React.useState({ x: 400, y: 240, width: 60, height: 60 })
      const grip = React.useRef({ x: 0, y: 0 })
      useEvent<import('@chatter/ui').WorldInteraction>('move', e => {
        if (e.type === 'down') grip.current = { x: e.x - bounds.x, y: e.y - bounds.y }
        if (e.type === 'drag') move({ ...bounds, x: e.x - grip.current.x, y: e.y - grip.current.y })
      })
      React.useLayoutEffect(() => publish(bounds), [bounds])
      return null
    }
    function View() {
      const bounds = useShared<import('@chatter/ui').WorldRect>()
      return bounds && <WorldView bounds={bounds} interaction="move">
        <div style={{ width:'100%', height:'100%', background:'teal', borderRadius:'50%' }} />
      </WorldView>
    }
    export { View as WindowOverlay }

## Public objects across themes and widgets

Use effects.tsx in an ordinary theme or as the entry of a standalone effect widget. For cards use defineWidget in App.tsx (see WIDGETS.md). Export SharedRuntime for a single controller. DesktopOverlay also enables shared mode, and widget effects always use it. A theme with Runtime alone keeps its own window scene. Only controllers have world, useWorld, getWorld, useWorldObject and publish. Import these from @chatter/ui inside the effects project.

The editor declarations in chatter-ui.d.ts cover both kinds of drafts.

    import { useWorldObject, useWorld, world, useFrame, publish } from '@chatter/ui';
    export function SharedRuntime() {
      useWorldObject({ id: 'buddy', bounds: { x: 20, y: 30, width: 40, height: 40 },
        properties: { species: 'cat' }, collidable: true });
      useWorld(); // subscribe to geometry and public object changes
      const [friend] = world.query({ kind: 'object', properties: { species: 'cat' },
        excludeSelf: true, near: { x: 40, y: 50, radius: 200 } });
      const pin = friend && world.attach(friend, { x: 1, y: .2 });
      useFrame(() => publish({ friendPoint: pin?.current ?? null }));
      return null;
    }

- Bounds use the same coordinates as getWorld(), screen DIPs when connected and window CSS pixels locally. Objects publish geometry and public data. Draw them separately. Never include private information.
- A controller owns up to 256 objects with a combined public properties and shape budget of 1,048,576 serialized characters. Use a unique nonblank id of up to 80 characters, finite coordinates within ±1,000,000 and positive dimensions up to 1,000,000. Optional properties must be a JSON object of at most 16,384 serialized characters. collidable defaults to true. Invalid updates leave the last valid value in place.
- The hook updates the same id and removes it on null, id change or unmount. For motion call world.publishObject(spec) in useFrame and world.removeObject(id) on cleanup. Updates are batched. All objects disappear on controller disconnect.
- An installed widget's public object includes projectId, instanceId and name. If the controller uses channels, the host also supplies peer after registration. Refresh the object before sending, wait for peer and pass the object itself as the fourth argument to channels.emit. See docs/channels.md for two copies of the same widget. Use owner for spatial identity only.
- world.query() includes UI anchors, public objects and windows (kind 'window', original kind in windowKind). Optional filters combine kind, visible, collidable, excludeSelf, properties (exact top-level values) and near (distance to the published shape or rect). excludeSelf skips objects from this controller. getWorld() includes objects. world.windows() keeps its original window entries.
- world.attach(anchor, {x,y}) uses fractions of the current rect, defaulting to its center. The returned binding's current is a point or null when absent or hidden. An object with the same objectId and opaque owner reattaches even after removal. A restarted controller gets a new owner.
- Keep the pin and read pin.status and pin.reason on world updates. attached has a null reason. unavailable covers minimized, hidden, virtualized, offscreen, surface-hidden, window-missing and display-missing. An absent window can mean tracking stopped. A virtualized message can resume on the same row. removed covers chat-changed, surface-closed, object-removed and removed (the row left the view, which does not imply server deletion). A named object may be published again by the same owner.

A widget card has one entry, App.tsx. Import defineWidget from @chatter/ui and export default defineWidget({ controller, view }). The controller returns data and actions for the view. See WIDGETS.md for examples. A standalone widget effect uses effects.tsx as its entry without a card. Use channels for messages between projects. A visible desktop card keeps its controller's animation and channels running even if the main window is hidden. It does not grant desktop overlay or window access.

## Local coordinates, paths and collision shapes

Use useSpace in a widget controller() or a theme's SharedRuntime. Each call owns a private map. Pick one logical size for your drawing, for example an SVG viewBox. A moving or resized card changes space.viewport, leaving local positions, trip progress and the map intact. Walls and residents stay private. Publish only what others should see.

    import React from 'react'
    import { useSpace, useWorldObject } from '@chatter/ui'

    function useResident() {
      const [feet, move] = React.useState({x:12, y:52})
      const space = useSpace({
        width:160, height:96, cellSize:4,
        obstacles:[{type:'circle', x:80, y:48, radius:20}],
        areas:[{shape:{type:'rect', x:0, y:76, width:160, height:12}, cost:0.4}]
      })
      const view = space.viewport
      const exit = {x:148, y:52}
      useWorldObject(view ? {id:'gate', properties:{gate:true},
        shape:space.project({type:'rect', x:142, y:52, width:12, height:3}, view)} : null)
      const leave = (signal?:AbortSignal) =>
        space.travelTo(feet, exit, {speed:48, radius:3, signal, onMove:move})
      return {feet, leave}
    }

Call leave from the controller. Await 'arrived' before leaving the local drawing. On 'unreachable' choose another target or wait for a map change. On 'cancelled' stop. Use an AbortController for each replaceable intent. Multiple residents can travel independently. The owner cancels outstanding trips on unmount. Local trips use the regular frame clock, reduced motion, acceleration, braking, gaits and onMotion. Search can yield across frames. Updating obstacles rechecks remaining segments and replans from the current point if blocked. Cost-only changes affect the next plan. Avoid recreating large arrays during animation. Replace inputs immutably when editing the map.

- space.findPath(from,to,radius=0) returns local points including both endpoints or null, synchronously. Prefer travelTo for large maps. Speed uses local units per second. Radius is clearance around the moving point, including at the endpoints. Choose cellSize small enough to resolve gaps. Default 16. Width, height and cellSize are finite from 0.000001 through 1000000. Maximum 262144 cells.
- For pixel worlds pass costs, a flat row-major array or typed array with ceil(width/cellSize) columns and ceil(height/cellSize) rows. 0 blocks, 1 is ordinary ground, 0.4 favors roads, 3 discourages mud. Areas override traversable cells by center in order. Tile costs guide routes only. Use obstacles for continuous walls, including thin lines. space.nearestSurface and space.trajectory use this geometry and the map edges, independently of screen windows.
- space.viewport is the current card's full world rectangle or undefined without a visible card. On the desktop it follows the card across monitors even with Chatter minimized. space.onDesktop describes the card placement. Neither requires desktop effects permission. A missing viewport means placement is unavailable. Track running trips separately. For a subregion, camera or theme, supply your own drawing rectangle. space.toWorld(point,view), space.toLocal(point,view) and space.project(shape,view) use its x/y scales. Round radii and stroke widths use the smaller scale. For letterboxing pass the actual painted rectangle.
- If drawing outside the card, export the SAME component for both layers, e.g. export { WindowOverlay as DesktopOverlay }. This requests desktop effects access. In the controller, useScene().desktop tells whether the desktop layer is active. When either endpoint is on the desktop and that flag is false, keep the drawing inside its card or explain the missing permission. Do not draw desktop coordinates into a local-only overlay. A receiving card that only publishes an entrance needs no overlay. SpatialObject with automatic depth can enter another visible card, while a covering application still hides it. Use a distinct id for each object.
- For a trip between two widgets, walk to a local exit, then use SpatialObject.perform on the shared surface to reach a published action. The receiver can use its own space.travelTo in useInteractions, with the supplied signal. Exchange only public JSON. Keep requests short (see docs/channels.md). Author the handoff and drawing in each view. Hide the departing sprite while the receiver draws the visitor. Check the result and plan the return even if the destination disappears.

### Shared geometry

Use a shape instead of bounds in useWorldObject or world.publishObject. Coordinates are in world units. In SpatialObject with properties, shape is relative to the object's top left and moves with it. This defines the published collider. Pointer input and the moving body's footprint still use the object's box.

    useWorldObject({id:'stem', properties:{climb:true},
      shape:{type:'polyline', points:[{x:10,y:70},{x:40,y:18},{x:90,y:30}], width:4}})

Shapes are rect (x,y,width,height), circle (center x,y and radius), polyline (2–256 plain x,y points and full stroke width with round ends) or polygon (3–256 points, implicitly closed, simple outline). Use positive sizes. Copy network particles with points.map(({x,y})=>({x,y})). Each shape and properties object has its own 16384-character JSON limit. The host derives anchor.rect from shape. Update the same id when it bends. Publish one line, never every segment or tile.

Read a live polyline with const pin = world.attach(stem) then pin.at(progress) for a point along its current length from 0 to 1. Returns null when missing or no longer a polyline. pin.current still uses the bounding rectangle. Use at for crawling along a vine. The crawl route mode follows rectangular contours. Flights test the actual shape, using box corners as detour candidates. Platform jumps use a single central landing on a curved shape. For custom motion use nearestSurface or trajectory for exact contacts. Sweeps account for translation between samples. A changing outline is sampled at its latest shape.

### From one map to another

Use world.travelBetween in the controller to move one actor across a local map, the desktop and a second map. Pass a screen point instead of either stop to skip that part. The feet stay in screen units throughout. Only the local phases supply the third argument to onMove. Draw one projected actor in both overlays or use phase to switch its renderer at the door.

    // In controller(). The receiving widget publishes its entrance bounds as
    // an object. Both authors agree on the dimensions and walls of the room.
    const yard = useSpace({width:160, height:96, cellSize:4})
    const room = useSpace({width:120, height:80, cellSize:4,
      obstacles:[{type:'rect', x:50, y:35, width:12, height:45}]})
    const [feet, setFeet] = React.useState<{x:number,y:number}>()
    const active = React.useRef<AbortController|null>(null)
    React.useEffect(() => () => active.current?.abort(), [])
    async function deliver() {
      const target = world.query({kind:'object', properties:{station:'east'}})[0]
      if (!target) return
      active.current?.abort()
      const request = new AbortController()
      active.current = request
      const result = await world.travelBetween(
        {space:yard, point:{x:18,y:50}, exits:[{x:154,y:20},{x:154,y:70}]},
        {space:room, point:{x:104,y:55}, exits:[{x:6,y:55}],
         view:()=>world.query({kind:'object'}).find(a=>a.id===target.id)?.rect},
        {movement:'fly', speed:180, radius:3, signal:request.signal,
         transitions:world.transitions(), onMove:p=>setFeet(p)})
      if (!request.signal.aborted) console.log(result)
    }

- A stop has a LocalSpace, a local point and one or more local exits. Use the same door coordinates for drawing and navigation. The view defaults to the current card. A function supplies live bounds for another card. Never assume access to another widget's private map. Agree on geometry or hand over at the door through a channel.
- await world.planJourney(from,to,options) returns {departure,route,arrival,cost} or undefined. The outer paths are arrays of local points. The middle is an array of RouteStep. Exit pairs compete on terrain-weighted local distance divided by localSpeed (defaults to speed or 300) plus desktop step cost (defaults to duration). Set radius for the local map and size for desktop clearance. Use cost for custom desktop preferences. Omit movement for a platformer, use fly to avoid obstacles or direct for straight travel.
- travelBetween accepts the same options plus onMove, onStep and onMotion. The controller clock advances one phase at a time. Moving the destination updates the entry point. Flights steer, jumps finish before replanning and broken links stop carrying the actor. A lost view during motion returns unavailable. Missing routes return unreachable. Cancel via signal on replacement or unmount. An arrived result means the final local point was reached. Use space.travelTo for a trip inside one map.
- Searches can yield between frames. Keep one controller per simulation, use a single crowd for many residents, and publish compact poses instead of simulation objects or the full map. Use useComputeWorker for heavy independent data preparation. Live anchors and callbacks stay in the controller.

### Crowd navigation

Use createCrowd from @chatter/ui for several residents sharing a local map. It accepts the same terrain and obstacle options as useSpace. Keep one simulation in the controller and draw from crowd.agents. For example, inside a controller with React, createCrowd and useFrame imported:

    const [crowd] = React.useState(() => {
      const c = createCrowd({width:160, height:96, cellSize:4,
        crossings:[{shape:{type:'rect', x:66, y:0, width:28, height:96}, capacity:1}]})
      for (const y of [32,48,64]) c.moveTo(c.add({x:12,y}), {x:148,y})
      return c
    })
    useFrame((scene, dt) => { if (!scene.reducedMotion) crowd.step(dt) })

- step takes seconds, capped at 0.1 per call. Positions and status update in place. Publish a snapshot when needed. add returns an idle agent. Defaults are radius 3 and speed 48 local units per second. Spawn at clear, separate points and assign distinct resting places. Idle and arrived agents still occupy space.
- moveTo replaces the destination. Planning can span frames. Residents share compatible routes, steer around neighbors and retry with congestion costs after a stall. Check status for planning, moving, queued, arrived or blocked. Use stop to cancel, remove to release a resident or clear to reset the group.
- Call setMap with the full updated map. Moving obstacles preserves unobstructed trips and queue order at unchanged crossings in the same list positions. Interrupted and blocked trips retry from current positions. Changing grid dimensions, cell size or terrain costs triggers a fresh plan for everyone still traveling. For a blocked destination, change the target or update the map to open a route.
- Crossings limit simultaneous occupancy in first-come order. Cover a narrow passage end to end and leave space to wait and pass outside both exits. Stopping inside keeps the place occupied. A queue does not create walls. Use obstacles to define the banks of a river or the sides of a door.
- stats counts searches, cacheHits and automatic replans since creation or clear. neighborChecks measures nearby candidates considered in the last step.

## Controlling an external window on Windows

Only implement these actions when requested. In SharedRuntime, use the temporary id of a kind === 'external' entry from world.windows(). The applied theme or active widget needs DesktopOverlay, active desktop tracking and separate window control permission. Keep Chatter visible for a new prompt. In the tray, only an existing grant works. Never retry a denial. Both permissions can be revoked in Settings → Extensions → Permissions. Preview and inspect_ui cannot control windows.

- await world.moveWindow(id, {x,y}) requests the top left of the visible frame in global screen DIPs. Negative coordinates are valid. Chatter keeps part of the title bar reachable. Maximized windows cannot move.
- await world.minimizeWindow(id) requests minimization, including for a maximized window with a minimize button. System surfaces, tool windows and disabled windows are not supported.
- await world.maximizeWindow(id) expands a normal or minimized window to its monitor's work area when supported.
- await world.restoreWindow(id) brings back a minimized window in its previous state, or returns a maximized window to its normal bounds. Keep the same id when minimized (visible is false). Maximize and restore may activate the other app.
- await world.resizeWindow(id, {width, height}) requests visible frame dimensions in screen DIPs (minimum 32 × 24, maximum 16384 per axis). Only normal, resizable windows can resize. The app can constrain the actual size.
- All return Promise<boolean>. True means Windows accepted the command. Wait for world.windows() to reflect a state change before the next dependent command. False includes unavailable or denied access, invalid targets, failed commands and superseded geometry. During a drag only the latest waiting move or resize per window is kept.

For a drag handle inside AttachedWindow in DesktopOverlay, keep the same windowId throughout capture. Convert each pointer position once. In SharedRuntime preserve the grab offset from down so the frame does not jump.

    // Inside the handle component in DesktopOverlay
    const ref = React.useRef(null);
    useInteraction(ref, e => {
      if (['down','drag','up','cancel'].includes(e.type))
        emit('window.drag', {id: windowId, type: e.type, p: toScreen({x:e.x, y:e.y})});
    });
    return <div ref={ref}>⠿</div>;

    // Inside SharedRuntime
    const grab = React.useRef(null);
    useEvent('window.drag', ({id, type, p}) => {
      if (type === 'down') {
        const w = world.windows().find(w => w.id === id && w.kind === 'external' && w.visible && !w.maximized);
        grab.current = w ? {id, dx:p.x - w.rect.x, dy:p.y - w.rect.y} : null;
      } else if (type === 'drag' && grab.current?.id === id) {
        const {dx, dy} = grab.current;
        void world.moveWindow(id, {x:p.x - dx, y:p.y - dy});
      } else if (type === 'up' || type === 'cancel') grab.current = null;
    });

## Attaching a decoration to a window

For an interactive desktop scene behind app windows, wrap its canvas or SVG. Use the work area coordinates of the current display. Call useInteraction in a child of the wrapper so manually defined hit areas inherit its clipping. This example gives each display a small independent lamp.

    import React from 'react'
    import { AttachedWindow, useInteraction } from '@chatter/ui'

    function Lamp() {
      const [lit, setLit] = React.useState(false)
      useInteraction(() => ({ x: 24, y: 30, width: 32, height: 32 }), e => {
        if (e.type === 'click') setLit(v => !v)
      })
      return <svg width={80} height={80}>
        <circle cx={40} cy={46} r={16} fill={lit ? '#ffb62e' : '#334155'} />
      </svg>
    }

    export function DesktopOverlay() {
      return <AttachedWindow windowId="desktop"><Lamp /></AttachedWindow>
    }

This keeps the scene on the exposed desktop. Test by moving an unrelated small window across it and then maximizing that window. Covered objects should disappear and covered controls should stop receiving clicks. For a passive background behind icons use DesktopWallpaper instead.

AttachedWindow takes a temporary windowId from world.windows() and x,y in screen DIPs relative to that window's top left. Child units are DIPs. Keep the offsets local while the window moves. A missing windowId passes children through in layer coordinates.

For animated decorations in DesktopOverlay, supply width and height covering the entire drawing from x,y, including overflow and motion. The host can skip painting it on other displays while keeping it mounted. These dimensions do not resize the children. For example, a border extending 40 DIPs on every side of a w by h window uses <AttachedWindow windowId={id} x={-40} y={-40} width={w+80} height={h+80}>. Omit the dimensions if the extent is unknown.

- For items on a message or composer, use WindowOverlay and the owning windowId. Only the matching window draws the attachment. Windows handles clipping and movement. For scrolling content prefer Attached in ContentOverlay.
- For items extending outside a window, render AttachedWindow in DesktopOverlay. Negative offsets are fine. The host tracks motion separately from publish(), hides missing or minimized owners and masks higher window rectangles, including partial overlap. Nonrectangular and transparent windows are approximate. For a drag or free flight use SpatialObject with depth="auto".
- Pass a descendant ref to useInteraction for automatic hit testing. For manual rectangles inside AttachedWindow use viewport coordinates. Keep the hook mounted through a gesture. Draw in one layer at a time.

    export function SharedRuntime() {
      const anchors = useWorld();
      React.useEffect(() => {
        const a = anchors.find(item => item.kind === 'composer');
        const w = world.windows().find(item => item.id === a?.windowId);
        publish(a && w ? {windowId:w.id, x:a.rect.x-w.rect.x, y:a.rect.y-w.rect.y-10} : null);
      }, [anchors]);
      return null;
    }
    export function WindowOverlay() {
      const pin = useShared();
      return pin && <AttachedWindow {...pin}>
        <div style={{width:8,height:8,borderRadius:'50%',background:'#69a58a'}}/>
      </AttachedWindow>;
    }

For an external window, publish its id once and render e.g. <AttachedWindow windowId={id} x={32} y={-20}>...</AttachedWindow> in DesktopOverlay.

## Moving a native bubble and communicating with widgets

In a theme or widget controller, pass a current getWorld() anchor to ui.transform(anchor, {x:15,y:-30,rotation:12,scale:1.05,origin:'top-left'}). The first controller to move a bubble owns it until release. Another controller can move a different bubble. Use ui.release(anchor) to restore your bubble. Aim relative to the original layout, since subsequent rect and contentRect reflect motion. The virtual row stays in place. Only visible message-user and message-assistant bubbles are eligible. Editing, streaming, leaving the scene, reduced motion and unloading release the pose. Use useInteraction on a small handle for dragging, and release on cancellation too.
Offsets are CSS pixels up to ±160, rotation ±25 degrees, scale 0.8–1.15, origin center (default), top-left, top-right, bottom-left or bottom-right. Motion may be limited at scroll edges.

## Widgets, regions and public properties

Visible installed widgets in this window appear in getWorld() and useWorld() even without a registered channel. A 'widget' anchor has name (display only), projectId (local project, shared by copies), instanceId (one installed copy), peer (temporary address) and optional properties. Re-importing a project with an occupied ID can change projectId. For independently distributed extensions agree on a channel name and event schema.
A 'widget-region' anchor has the same widget identity and peer, its own regionId, rect and optional properties. Match by kind before filtering on identity. Region IDs are local to one widget. world.regions(widget, regionId?) returns current visible matches for that peer. The usual world.at/near/intersect/nearest work with 'widget-region'. Region rects are already in window CSS pixels in Runtime. These bounds describe geometry only.

    const tank = getWorld().find(a => a.kind === 'widget' && a.projectId === 'aquarium');
    const water = tank && world.regions(tank, 'water')[0];
    if (water?.properties?.liquid) drawRipple(water.rect);

Read snapshots again when the layout or properties change. In Runtime use useChannel and channels.emit for events across extensions. Match peer with channels.list() to check support. Other windows can expose channels without providing geometry here. See docs/channels.md for publishing regions. Within one theme keep using publish and layer events.

## Finding places and navigating

In SharedRuntime (including widgets), getWorld() uses global screen DIPs. Only a theme with a window-local Runtime uses window CSS pixels. SpatialObject and WorldView accept shared coordinates directly. Use fromScreen for custom SVG or canvas coordinates in each view. Anchors are snapshots and can leave the viewport.

- world.find(key, kind?) returns the first matching anchor or undefined. A key is a stable target like 'tools.browser' or a kind like 'message-assistant'. Pass the kind as a second filter to distinguish a button from the open panel.
- world.at(x,y,key?), world.near(x,y,radius,key?) and world.intersect(rect,key?) return arrays. world.nearest({x,y},key?) returns one anchor or undefined. Distance is to the closest point of the published shape, falling back to rect. Overlapping anchors can include containers and covered elements. Results do not imply click order.
- world.nearestWindowEdge({x, y, size:{width:30, height:30}}) searches in all directions for the closest exposed top edge of an external window with room for the object. Returns undefined if none fits. Optional edge, windowKind and maxDistance narrow the search. Use hit.point for a custom path. To follow the moving window and land near the middle of its available edge, use if (hit) await actor.current?.travelTo(hit.anchor, {movement:'fly', edge:hit.edge}). Always handle a lost destination.
- world.nearestSurface({ x, y, direction: 'down', maxDistance: 500, size: { width: 80, height: 100 }, excludeSelf: true }) casts straight from the middle of the leading edge (feet for down). Returns { anchor, point, distance, normal, edge } or undefined. Directions down (default), up, left and right. Omit size for a point. Only visible collidable surfaces with room for the footprint qualify. The search checks foreground windows and available work areas, ignoring shared display seams. Use kind ('window', 'display', 'message-assistant', 'object', etc.) or properties to narrow candidates. Coordinates and size are screen units. Pass a window hit's anchor.windowId to attach once you reach it. Use the controller to plan motion. This query does not move the object or choose a route.
- To land near a drop, pass searchRadius: 100 for up to 100 units of sideways adjustment along the edge and sameDisplay: true to keep the footprint on the original monitor. The result minimizes straight-line distance from the probe, including the adjustment. A positive radius skips known button anchors on that surface. Use avoid: [rect] for additional blocked screen rectangles. Omit searchRadius for a single straight ray. sameDisplay needs display geometry.

### Discoverable object actions

To let a character water a plant across extensions, register actions in the plant's SharedRuntime. Spread the resulting public JSON into the matching object's properties (pass it via publish to the owning WindowOverlay if needed). Keep the same object id. Use one hook per interactive object. Omit an action while unavailable. Check current availability and validate payloads again in the handler.

    const { water } = useNeeds({ water: { initial: .3, rate: -.01 } })
    const offers = useInteractions('plant', {
      water: () => { if (water.value >= .9) return false; water.add(.4); return true }
    })
    useWorldObject({ id:'plant', bounds, properties:{ species:'iris', ...offers } })

For SpatialObject use properties={{ species:'iris', ...offers }} instead of publishing twice. To use an offered action, prefer perform on the owning WindowOverlay ref. Return its Promise from useBehavior's run so the activity stays active. Example for an object offering an action named 'nap':

    run: signal => actor.current?.perform('nap', {
      movement:'fly', dynamicObstacles:true, radius:800, signal,
      duration:10 * 60 * 1000,
      onStart: () => setPose('sleeping'),
      onEnd: () => setPose('awake')
    })

- perform uses the current body size, finds a reachable offer, reserves it before travelling and tries another candidate if the reservation is taken. After arrival it calls the action with payload (default null). Return false from the handler to decline. Keep the handler quick. duration is the stay AFTER acceptance in milliseconds (default 0). The actor can stay for longer than a minute. You own the artwork and the next destination.
- onStart(target, result) and onEnd(target) are synchronous pose callbacks. Once started, the stay always gets one onEnd, even on cancellation. Dragging, stopTravel(), a new trip or activity, or aborting signal releases the reservation. Host removal also interrupts the activity. Results are 'completed', 'unavailable' (including no eligible offer), 'unreachable' (path lost), 'declined' or 'cancelled'. Handler errors can reject the Promise. In useBehavior supply onError. Do not start a search on every frame.
- For custom movement, await world.findInteraction(feet, action, {radius, movement, size, signal}). It checks reachability by default, shares geometry across candidates and yields during expensive searches. Check the returned anchor and cancellation before starting work. world.nearestInteraction is the synchronous alternative for cheap lookups.

- Actions are free-form. Use the same name and payload on both sides. A published offer works in its own controller and across extensions. Set excludeSelf:true to search outside this controller. A number as the third argument limits distance to the object's rectangle. This lookup alone does not check the path or enforce physical proximity.
- For a reachable destination with nearestInteraction use {radius, reachable:true, movement, size, ...routeOptions}. The nearest eligible surface with a valid plan wins, including routes via intermediate supports. Supply the actor's body size and pass the same movement settings to travelTo. Restrict the radius in dense scenes and search when choosing an activity, not every frame.
- For manual control of a shared action, reserve it BEFORE travelling. perform already does this. For example, given an object offering an author-defined action called 'sit':

    async function visit(feet, signal) {
      const route = { movement:'fly' as const, speed:260 }
      const seat = world.nearestInteraction(feet, 'sit', {
        ...route, radius:800, reachable:true, size:{width:40,height:48}
      })
      if (!seat || !actor.current) return
      const lease = await world.reserveInteraction(seat, 'sit', { signal, autoRenew:true })
      if (!lease) return // lost the race, choose again on the next decision
      try {
        const result = await actor.current.travelTo(seat, { ...route, dynamicObstacles:true, signal:lease.signal })
        if (result === 'arrived' && !lease.signal.aborted && await lease.interact())
          await restUntilReady(lease.signal) // finish your activity or respond to cancellation
      } finally { lease.release() }
    }

- A lease hides only this action from discovery. Other actions stay available. Keep the action registered in useInteractions while occupied. The owner checks competing requests atomically even if a snapshot is stale. Use lease.interact(payload?) instead of world.interact for the reserved action. The lease ends on release(), intent cancellation (pass the run signal), removal of the object or action, peer disconnect, or expiry. Its signal aborts on loss. TTL is 1–60000 ms, default 15000. For a long stay pass autoRenew:true with a cancellation signal and TTL of at least 1000 ms. The active client renews halfway through each TTL without reacquiring the slot. Always release in finally. If the controller stalls, the host expires the lease. Reservations have their own 16-slot channel budget. Individual calls still have the ordinary channel timeout. Treat disconnects, timeouts and busy errors as failed attempts and reconsider later.
- Actions use the existing extension channels. All useInteractions hooks in a controller share one of its 16 channels. For a forest render a child component per tree, keyed by its stable object id. Each child can call useInteractions and useWorldObject. Do not call hooks inside a variable-length loop. Send actions on demand, never once per frame. In previews, on startup or before the peer is known there may be no results. Dispatch rechecks the exact published object, owner and peer. Never switch copies on failure. Use the handler's second argument for source.peer and source.signal. Withdrawing the object, disconnecting or unsubscribing cancels pending requests. Treat calls as untrusted, never expose privileged tools. See docs/channels.md for timeouts and idempotent transfers.

### Autonomous actions and reactions

Import useBehavior from '@chatter/ui' in SharedRuntime or a widget controller(). Each call owns independent state. Decisions run locally on the existing frame clock. Renderers on other monitors just draw the result. For simple interactions use the event handler directly.

For optional character traits and time-varying needs:

    const brain = useBehavior({
      traits: { curiosity: .8 },
      needs: { hunger: { initial: .2, rate: .004, thresholds: [
        { at: .8, direction: 'up', run: () => showHungryPose() }
      ] } }
    })
    // Read brain.needs.hunger.value and brain.traits.curiosity in action weights.
    // After eating call brain.needs.hunger.add(-.4).

- Use useNeeds({ water:{initial:.8, rate:-.01}, light:{max:100} }) alone for plants or resources. It returns the meter map. Names and bounds are fixed on mount. Defaults are min 0, max 1, initial min, rate 0 per simulation second. Methods set(n), add(delta) clamp values. Read value, ratio, rate and use setRate(n). Thresholds run only on crossings (up, down, or both by default). Read live values in actions or useFrame. Meter changes do not trigger React renders. Publish only visible changes.
- Traits are author-defined numeric inputs. The SDK assigns no personality rules. With a custom clock advance brain.step() yourself. step(false) advances meters without starting an activity. For persistence save brain.snapshotNeeds() to existing theme storage at milestones and call brain.restoreNeeds(values) once on load. Restoring skips threshold events.

    // Inside SharedRuntime. actor is a ref to the owning WindowOverlay's SpatialObject.
    const behavior = useBehavior({
      interval: [8, 17], repeatPenalty: 0.3,
      actions: {
        explore: {
          weight: 2, cooldown: 20, resume: true,
          when: () => !!actor.current,
          run: async signal => {
            const goal = world.query({ kind: 'widget' })
              .find(w => w.instanceId && !behavior.remembers(w.instanceId))
            if (!goal?.instanceId || !actor.current) return
            const result = await actor.current.travelTo(goal, { movement: 'fly', signal })
            if (!signal.aborted && result === 'arrived') behavior.remember(goal.instanceId)
          }
        },
        rest: { weight: 1, run: () => publish({ pose: 'rest' }) }
      }
    })
    useEvent('return', () => behavior.react('return', {
      priority: 5, interrupt: true, expires: 3,
      run: signal => {
        const home = world.find('composer')
        if (home) return actor.current?.travelTo(home, { movement: 'fly', signal })
      }
    }))

- All times are seconds. The first automatic choice is due immediately. interval (default 1) schedules the next attempt from selection time. interval and cooldown take seconds or a random [min,max]. Automatic time advances with intensity and pauses for reduced motion. ready() gates automatic choices. Use when() on each action to check its current eligibility. Among the highest priority eligible actions, choose proportionally to positive weight (number or function, default 1). repeatPenalty multiplies the last choice's weight (default 1). Cooldown starts on selection.
- Return the Promise from run(signal) to own the activity until it settles. A synchronous handler finishes immediately. Pass the signal to travelTo and check signal.aborted after awaits before committing effects. cancel() drops queued work and aborts the active signal. cancel(name) targets one name. Unmount cancels everything. For an explicit user grab cancel in the owner and gate new choices while held. Handle failures with onError(error,name).
- react(name, task) tries once now, even outside a decision interval. A missed moment is discarded. For an invitation use {delay:0.3, expires:70, run} to wait until eligible. Both times count from receipt. Delay alone waits indefinitely after becoming due. Each name holds only the latest invitation. Each step picks the highest priority ready invitation, oldest on ties. Use stable names, capture target IDs and look up fresh geometry in run. An invitation can go ahead of idle choices. Only interrupt:true with strictly higher priority preempts running work (defaults are 1 for reactions and 0 for choices).
- resume:true opts a named automatic action into restarting after interruption. Its latest when and run are read again, with a fresh signal. Use this for travel to a moving destination. Leave it off for non-repeatable operations such as sending a request. Explicit cancellation never schedules a restart of the cancelled action.
- remember(key), remembers(key) and forget() maintain recent distinct strings (memory defaults to 8, local to this instance). Inspect active, lastChoice, pending(name), time and nextAt imperatively. These do not trigger renders. Publish only what the views need.
- Custom simulation clock? Pass clock: () => state.seconds to disable automatic stepping. In your existing useFrame call behavior.step(canAct) once after updating that clock. A false gate still expires pending work. For a changing list of candidates omit actions and call behavior.choose(add => { add('walk', 2, walk); add('wait', 1, wait) }) when free. It builds the list only when due. Set nextAt to an absolute decision time, use cooldown(name, seconds) and available(name) for explicit delays. Keep the clock mode fixed for the lifetime of the hook.
- A dynamic offer can also use add('visit', 2, { resume: true, when, run }). On resume the scheduler rechecks that offer without rebuilding the list. Capture a stable destination ID and read fresh geometry in when and run. Keep stepping while busy so invitations expire. A throwing weight or when reports the candidate name and skips only that candidate.
- To reduce work during idle periods, useFrame(draw, scene => moving ? 0 : 0.1) accumulates dt until the minimum interval elapses. Return Infinity to skip even a still frame while nothing has changed. Clamp accumulated dt before physics after a long pause.

### Movement and particles in the shared controller

Use the same SpatialObject in a theme or widget. Call travelTo on its WindowOverlay ref from an event or effect. Do not start a copy on each display. For the simplest trip, get a live anchor and await the result.

    const goal = world.query({ kind: 'object', properties: { aquarium: true }, excludeSelf: true })[0]
    if (goal && actor.current) {
      const result = await actor.current.travelTo(goal, {
        movement: 'platformer', maxJumpHeight: 320, maxJumpDistance: 480,
        wallJump: true, onStep: step => setAnimation(step.type)
      })
      if (result === 'arrived') setAnimation('fish')
    }

- For smooth linear motion use e.g. { movement:'fly', speed:300, acceleration:600, braking:800, inertia:.9, curve:t=>t*t*(3-2*t), gaits:{ idle:0, walk:1, trot:110, run:240 }, strideLength:90, onMotion: frame => { pose.current = frame } }. No ramp is added unless acceleration, braking, curve or inertia is set. Acceleration and braking use screen units per second squared. If only one is supplied it sets both. Otherwise the ramp defaults to 900. A custom speed curve must rise monotonically from 0 to 1. Inertia (0..1, default 1 with a ramp) carries compatible speed. Jumps and direct ballistic arcs keep physical timing. planRoute and travelTo price ramps and braking when choosing a route. An explicit cost(step) overrides this. step.duration stays nominal for ballistic sampling and is not an ETA.
- Explicit destinations may belong to your own controller. Other local objects are excluded as obstacles by default. To include them pass excludeSelf:false.
- To retarget in flight, call travelTo on the same ref before the current trip finishes. The earlier Promise resolves 'cancelled'. Enable a ramp or set inertia:1 on the new trip to carry velocity and stride phase. Use inertia:0 for a fresh start. Awaiting arrival first stops the object.
- For free motion through intermediate points use one direct trip, e.g.:

    await actor.current.travelTo(goal, {
      movement:'direct', speed:300, acceleration:600, braking:600,
      turnRadius:60, waypoints:[{x:350,y:450},{x:440,y:410}]
    })

- Pass up to 64 feet positions. turnRadius is a nonnegative distance controlling how far the curve bends, limited on short legs. A positive value smooths heading changes, including when retargeting. The path runs through each point without scheduled stops. Use only with movement:'direct' and no arcHeight. Direct travel checks display boundaries but ignores obstacles. Use fly, crawl or platformer for collision-aware routes.
- onMotion receives { speed, velocity:{x,y}, gait, phase, type }. Gaits are named minimum speeds. The highest qualifying threshold wins. Phase cycles from 0 to 1 by distance traveled per strideLength (default 80). Draw the gait yourself. Prefer updating a ref over rerendering a component tree on every frame.
- Coordinates are in screen units. A route point is the center of the feet, while SpatialObject position remains the top left. An anchor from world.query or nearestSurface targets the nearest free place to its top center (bottom for a display). The object follows its support after arrival. A plain {x,y} is an exact point. Provide width and height in position for immediate travel or wait for layout.
- travelTo owns placement during movement. It runs on the shared frame clock and checks the route again after each landing. A grab, another trip, stopTravel(), resetPosition(), unmount or an aborted signal cancels the trip. Results are 'arrived', 'unreachable' (including a vanished goal), 'cancelled' and 'unavailable' (no controller or no usable body). Reduced motion jumps to the planned destination. The author chooses the goal, animation and response to each outcome.
- world.canReach(from, goal, options) checks a direct move, including a run-up and optional wall rebound. world.planRoute(from, goal, options) returns steps or undefined. An empty array means already there. Each step has type ('walk', 'jump', 'wallJump', 'crawl', 'fly', 'transition'), from, to, duration in seconds, initial velocity, gravity and optional anchor. Supply size: {width,height} when planning by hand. travelTo gets size from the object.
- Use transitions for paths between anchors. To plan a missing connection, pass build.propose to world.planRoute. See [Transitions between anchors](#transitions-between-anchors).
- Choose movement: 'crawl' for horizontal or vertical travel on an exposed rectangular contour. Start on its perimeter, for example after landing. With a surface goal, edge: 'right' takes the actor around the corner to the middle of the right side. Other choices are top, bottom and left. onStep receives edge and the outward normal (inward on a display). The body stays axis-aligned. Rotate the artwork yourself. A disconnected destination returns unreachable.
- Choose movement: 'direct' for a single trip over other objects. For example, await actor.current?.travelTo(reply, { movement: 'direct', arcHeight: 40, speed: 700 }). The optional arcHeight is the lift above the straight line at half-time (default 0). Duration is max(initial distance, twice the lift) / speed, so a hop in place works too. The destination tracks scrolling without restarting the arc. Work area boundaries still apply.
- Choose movement: 'fly' to take straight segments around rectangular obstacles. In travelTo, opt into dynamicObstacles:true to recheck the remaining flight segment when the scene changes and replan if blocked. Uses the same size, filters and enclosing-window rules as the original flight. A blocked flight without a detour returns 'unreachable'. This does not change direct movement or mid-air physics. A flight follows a moving anchor from the current position. If the goal disappears, the trip returns 'unreachable' at the last position. These modes use speed in screen units per second (default 300) and the same signal, size and controller as platformer. Default obstacles for fly include windows, objects, widgets, message bubbles and the composer. Narrow the set with kind or properties, especially in busy scenes. With an anchor goal the default side is top, or bottom on a display. For an exact point use the same bottom-center coordinates as platformer.

    await actor.current.travelTo(panel, { movement: 'crawl', edge: 'right', speed: 90 })
    await actor.current.travelTo({ x, y }, { movement: 'fly', kind: 'object', speed: 240 })
- Platforms are one-way ledges. The planner accounts for the footprint, visible edges, display gaps and other landing surfaces on descent. Defaults are gravity 1800, walkSpeed 300, maxJumpHeight 220 and maxJumpDistance 420 on level ground. wallJump permits a rebound at an exposed vertical face midway in height. allowIntermediateSurfaces defaults to true. Use kind, properties or excludeSelf to filter supports. cost(step) can replace duration with a nonnegative score, or Infinity to forbid a step. Keep callbacks synchronous and cheap. This is a bounded movement model, not an exhaustive physics simulation.
- For rain, a thrown object or a bounce use world.trajectory directly. It solves the first visible face crossing, including sides and ceilings, during duration seconds. Supply velocity in screen units per second and gravity in units per second squared (zero for straight motion). Optional size uses bottom center. bounce in [0,1] reflects the normal component, default 0. The returned point is the updated position, velocity is after impact, duration is time consumed and hit is the optional SurfaceHit. A resting contact can consume zero time. Stop or bound any loop over the remaining time. Filter surfaces for large particle counts.

    const step = world.trajectory({ x: drop.x, y: drop.y, velocity: drop.velocity,
      gravity: 1200, duration: dt, kind: 'window', bounce: 0.35 })
    Object.assign(drop, step.point, { velocity: step.velocity })
    if (step.hit) splash(step.hit.point)

### Transitions between anchors

Use a RouteTransition for any traversable connection between two points. The author chooses its appearance, availability and cost. Pass existing connections in transitions to world.planRoute, travelTo or world.travelBetween. Use build.propose only in world.planRoute when an actor can create a missing connection.

#### Existing transitions

To offer a shared path, publish a polyline with transition:true in properties. Keep collidable:false if the path should only serve as a crossing. Other controllers choose which offers to use. Removing the object closes the crossing.

    useWorldObject(open ? {id:'silk', shape:{type:'polyline', points, width:4},
      collidable:false, properties:{transition:true, bidirectional:true, material:'silk'}} : null)
    // In the other controller, when starting a trip
    const transitions = world.transitions({properties:{material:'silk'}})
    await actor.current?.travelTo(goal, {transitions})

world.transitions returns live endpoints and a sampler for each current matching path. Call again to discover newly published paths. For a private curve supply sample(fraction) on your transition, returning a point from 0 to 1 or null when lost. The default is straight interpolation. Playback follows changes in the curve at the original rate of progress and returns unreachable if it breaks. The planner uses endpoint distance for duration. Give a custom cost for long curves.

- Supply transitions to planRoute for existing crossings such as a rope between floating objects. Use a unique id and two foot positions. Each can be a point, a world.attach pin or a function returning a point, null or undefined. Missing endpoints, a false available(step) or a negative or nonfinite link cost disable the crossing. Replanning picks up repairs and moving pins. Links are one-way unless bidirectional is true. They participate in platformer, fly and crawl searches. With allowIntermediateSurfaces:false only a link directly joining the start and goal is eligible.

    const vine = {
      id:'vine', from:world.attach(left,{x:.75,y:0}), to:world.attach(right,{x:.25,y:0}),
      bidirectional:true, speed:90, available:()=>!rope.broken, cost:2
    }
    const route = world.planRoute(feet, door, { size, transitions:[vine] })

- A 'transition' step carries transitionId and reverse. Its speed defaults to walkSpeed, then speed, then 300. Link cost can be a number or a synchronous function of the step. The route-level cost(step) takes precedence. To preserve link prices in a custom score use step.transitionCost ?? step.duration. Without either price the planner uses travel time including any configured speed ramp. Planning checks the straight line between endpoints against work areas. Use available to check extra constraints on a curved path.

#### Proposing a missing transition

When ordinary movement fails, the platformer planner checks vertical, horizontal and sloping gaps. build.propose receives {from,to,source,target} in screen coordinates. Either surface may be absent at free points. Return an offer or null to decline. Here feet and goal are screen points. The offer prices both construction and travel.

    import { world, type WorldPoint } from '@chatter/ui'

    function planThread(feet: WorldPoint, goal: WorldPoint, doorWindows: readonly number[] = []) {
      return world.planRoute(feet, goal, {
        transitions: world.transitions({properties:{material:'silk'}}),
        maxJumpHeight:80, maxJumpDistance:180, maxDrop:100,
        build: {
          platform: a => a.kind !== 'window' || !doorWindows.includes(a.id),
          propose({from, to}) {
            const length = Math.hypot(to.x - from.x, to.y - from.y)
            if (length > 420) return null
            return {id:'spin-thread', speed:120, cost:2 + length / 120}
          }
        }
      })
    }

    const route = planThread(feet, goal)
    const next = route?.find(step => step.proposed)

- Handle undefined (no route) and [] (already there). A selected offer becomes a step with type 'transition', proposed:true and transitionId equal to the offer id. Reuse an offer id for a construction action. Give each completed connection its own unique id.
- Keep propose synchronous and free of side effects. The planner may call it many times. Approach next.from, check materials and supports again, then build only that step. Supply the completed connection in transitions or publish it with useWorldObject and rediscover it with world.transitions(). Replan from the current feet after construction or a support change.
- Use the same curve for drawing and sampling. Keep long free-standing paths at depth="desktop" so foreground windows clip them. The SDK never spends resources, draws the path or executes a proposal. Pass only existing transitions to travelTo.
- Construction checks window interiors. For doors inside two desktop cards, pass their numeric window ids as the third argument to planThread. Match world.windows() by widget?.instanceId. Only exclude cards you intend to enter. Other windows still block construction. Leave doorWindows empty for free endpoints.
- build.platform filters both intermediate supports and the windows checked for construction. maxDrop limits unassisted descents. All distances use screen units.

#### Optional construction presets

For a fixed vertical reach, build.ladderHeight enables 'ladder' steps. For a fixed span, build.bridgeLength enables 'bridge' steps with at most build.bridgeRise of height difference (default zero). Omit the limits to disable the presets. A valid custom offer takes precedence. If it is absent or invalid, an enabled preset can still apply. Preset steps retain their original types for compatibility. Check their type when handling them, since only custom offers set proposed:true.

### Rigid bodies, contacts and suspended loads

Import createPhysics from '@chatter/ui' in a widget controller or an effect. Keep one simulation across renders and call step(dt) in seconds from your frame loop. It has no timer, default boundaries or automatic desktop collisions. Add the supports you want. Publish just the coordinates and angles for projected views.

    const sim = React.useMemo(() => {
      const p = createPhysics({ gravity: { x: 0, y: 980 } })
      const ball = p.body({ type: 'circle', x: 110, y: 30, radius: 12 }, { mass: 2, restitution: 0.6 })
      const deck = p.body({ type: 'rect', x: 0, y: 180, width: 240, height: 12 }, { type: 'kinematic' })
      return { p, ball, deck }
    }, [])
    // Inside a frame callback, t and dt in seconds
    sim.deck.velocity.x = 40 * Math.cos(t)
    const { contacts } = sim.p.step(dt)
    // Draw the ball at sim.ball.x, sim.ball.y. Gate impact effects by contact.impulse.

- body(shape, options) takes a circle, rectangle, convex polygon or thick polyline in scene coordinates. The body rotates about the initial bounds center (body.x, body.y). p.shape(body) returns its current CollisionShape, including a polygon for a turned box. Polygon and stroke inertia use the bounding box. Keep scenes small. The solver samples contacts at 120 Hz, with up to 0.1 seconds of catch-up per call. Very fast bodies can skip thin obstacles. Use trajectory for a swept single flight.
- Dynamic bodies respond to gravity, impacts and links. Static bodies stay fixed. For moving platforms set type to 'kinematic' and update velocity in units/second and spin in radians/second. Positive angle turns clockwise in screen coordinates. Mass defaults to 1 (positive), friction to 0.5 (nonnegative), restitution to 0 (0..1). Damping defaults to 0 per second. Gravity defaults to {x:0,y:980}. Quiet bodies sleep automatically. A moving support or impulse wakes them.
- p.impulse(body, {x,y}, at) applies momentum at a scene point. Omit at for a center push. For dragging use p.bind(body, pointer), release with p.bind(body, null) on up and cancel. Use p.link(p.pin(anchor), ball) for a pendulum, or p.rope(pin, ball, {segments:6}) for a flexible suspension. These share the link network's pin, mass, stiffness, breakRatio and iteration rules. Links attach at body centers. Only bodies collide. Rope points and pins have no collision volume.
- step(dt) returns newly broken links and the strongest contact per pair during this call. Each contact includes a, b, point, normal (from a toward b) and normal impulse. A resting support can produce small impulses. No active step means no contacts. remove(pointOrBody) also drops its incident links. clear() resets the simulation.

To catch a falling ball on a cord, link small circle bodies between pins. The ball pushes the cord down through contact and can roll away. Build once, step as above and draw the cord through the points in order.

    const p = createPhysics({ damping: 3 })
    const cord = [p.pin({ x: 0, y: 80 })]
    for (let x = 10; x < 120; x += 10) {
      cord.push(p.body({ type: 'circle', x, y: 80, radius: 5 }, { mass: 0.4 }))
    }
    cord.push(p.pin({ x: 120, y: 80 }))
    for (let i = 1; i < cord.length; i++) p.link(cord[i - 1], cord[i], { length: 10.4 })
    const ball = p.body({ type: 'circle', x: 60, y: 20, radius: 14 }, { mass: 3 })

Keep the rest length at least one bead diameter so neighboring contacts do not fight the links. Only the beads collide. Small objects can slip through gaps when the cord stretches or near the pins.

### Flexible links, ropes and nets

Create one world.createNetwork() per simulation in the owning controller. Keep it across renders. It has no internal timer. Step once from useFrame with seconds and render the links however you like. For desktop projections share compact coordinates in the same publish snapshot as your other state. Map screen points through fromScreen in each view.

For elastic decorations that must recover their shape after a strong pull, try world.createNetwork({ shapeMemory: 0.03, damping: 10, iterations: 2, gravity: { x: 0, y: 110 } }). shapeMemory (0..1, default 0) pulls each free point toward its initial coordinates on each fixed simulation step. Pins and grabs take precedence. Build the mesh in local coordinates and move its origin when drawing. In WindowOverlay use the drawable scene.width and scene.height, since a native window rect can include a title bar outside the overlay. Leave shapeMemory at zero for loose ropes and free-falling fragments.

For a stretchable mesh, start with a small number of iterations and soft links. Try damping 10, iterations 2 and stiffness 0.05. During a drag use net.bind(center, pointer) and update the pointer in the same coordinates as the nodes. Release on both up and cancel with net.bind(center, null). Use net.impulse(center, velocity) after release for a flick. Test a strong pull across several cells and check that they settle without folding.

Use fixedEdge ? net.pin(at) : net.point(at) for each node along an edge. A single pinned corner still lets the other edges move. Draw threads with pointerEvents: 'none'. Put the small grip on a free node away from buttons. In the top right of WindowOverlay a grip 42 px from the corner can land on Tools, which takes priority. Try a 28 px grip centered 70 px inward on both axes. Test the exact center and the button underneath the strands at both wide and narrow sizes.

    // Inside SharedRuntime. left and right are visible anchors.
    const net = React.useMemo(() => {
      if (!left || !right) return null
      const n = world.createNetwork({ gravity: { x: 0, y: 700 }, damping: 3 })
      const a = n.pin(world.attach(left, { x: 1, y: 0 }))
      const b = n.pin(world.attach(right, { x: 0, y: 0 }))
      const strand = n.rope(a, b, { segments: 12 })
      strand[6].mass = 3
      return n
    }, [left?.id, right?.id])
    React.useEffect(() => { if (!net) publish({ lines: [] }) }, [net])
    useFrame((scene, dt) => {
      if (!net) return
      net.step(dt)
      publish({ lines: net.links.filter(l => !l.broken).map(({a,b}) => [a.x,a.y,b.x,b.y]) })
    })

- point({x,y}, mass = 1) adds a free point. Use a positive mass. pin(source) adds a fixed point or follows a live world.attach pin. If the source might already be absent, start with point(fallback) and bind(point, source). Missing pins fall freely and resume on return. bind(point, null) permanently releases that binding. Only use points created by the same network.
- link(a,b) connects any pair. rope(a,b,{segments:12}) subdivides a strand and returns all its points including both endpoints. Connect intermediate points across strands with link to build a mesh. length defaults to current distance (total length for rope). stiffness is in (0,1] per solver pass. breakRatio is optional and defaults to unbreakable. A ratio of 1.8 breaks the link when its length exceeds 180% of its rest length.
- impulse(point, {x,y}) adds momentum to a free point. step(dt) returns newly broken links, once per break. Draw only links where broken is false. clear() drops points, links and bindings. Defaults are gravity {x:0,y:980}, damping 2 per second, 8 constraint iterations (1–64). Integration uses 120 Hz fixed steps with at most 0.1 seconds of catch-up per call. Contact forces and behavior are up to your controller.

- await world.waitFor(key, {kind, active, expanded, timeout, signal}) resolves on the first match, including an existing one. All options are optional. The timeout defaults to 3000 ms (target_timeout). Cancel with AbortSignal. Use a specific kind to wait for the desired view.

The applied main-window Runtime also has a catalog. ui.tree() returns nested JSON with children. ui.listTargets() is flat. ui.getTarget('settings.voice') returns a node or undefined. Nodes have target, localized label, parent, available, actions, visible, active, optional expanded and anchors. Use target for logic. A destination can exist before it is visible. A closed tool can still have a visible tool-button. Its open view has kind tool-content. Settings use settings-button, settings (dialog), settings-close (close button), settings-item and settings-content. Groups and chat landmarks are for positioning only. No chat names, settings values or arbitrary clicks. Detached windows and release previews have geometry only. inspect_ui gives Runtime the non-admin catalog with sample data. Settings open with the real navigation and one sample form. Tool destinations are recorded without rendering the tool. See docs/testing-ui.md.

For requested navigation, call ui.open(target) or ui.close(target) from a script or the same function in a useThemeTools execute handler. Navigation requires separate permission from account tools. Users can allow it for the session or save it on this device. Changing effects.tsx or a local module requires fresh consent unless the user explicitly applies the same installed theme's local draft with Apply draft. Only saved permissions carry over. Do not retry on denial. Check actions and handle runtime_unavailable, runtime_access_denied, runtime_scope_changed, runtime_busy and target_unavailable. Success means the host accepted the request. Wait for geometry before drawing. Tools keep their native layout. External windows are excluded. Opening 'tools' expands the panel and may restore a previous tool, so a specific destination can also be opened directly.

Only 'settings' and 'tools' support close. ui.close('settings') closes the dialog like its X. ui.close('tools') collapses the sidebar without closing individual tools or detached windows. Closing an already closed target keeps it closed. Check ui.getTarget(target)?.actions.includes('close') before using it. To check state, use ui.getTarget('settings')?.active and ui.getTarget('tools')?.expanded, not visible. The same navigation permission covers both actions. A visual gesture alone never invokes a control.

    async function showNotebook(signal) {
      if (!ui.getTarget('tools.notebook')?.actions.includes('open')) return;
      await ui.open('tools');
      await world.waitFor('tools', {kind:'tools-panel', expanded:true, signal});
      signal?.throwIfAborted();
      await ui.open('tools.notebook');
      return world.waitFor('tools.notebook', {kind:'tool-content', signal});
    }

## Events between layers

Export Runtime to enable the global emit and useEvent functions. Use publish for state a new view should receive. Use events for individual actions, including repeated identical payloads.

- useEvent(name, (payload, source) => { ... }) subscribes for the lifetime of the component. Put it in the root of the receiving layer. source contains the sender's temporary surface and layer. Pass source as the third argument of emit to reply to that layer.
- emit(name, payload) from a view goes to the controller. From the controller it reaches subscribed layers including its own frame. WindowOverlay and SharedRuntime share this frame, so an onInteraction event can reach useEvent locally with desktop access on or off. Use distinct names for requests and replies.
- emit(name, payload, {chatId, layer}) routes only to that chat's layer. Use the chatId supplied by execute. Omit layer to reach all subscribed layers in that chat. A target can also specify surface or layer alone. All specified fields must match. A closed chat, a different window or an unknown destination never falls back to the focused chat.
- await emit(...) returns the number of layers that accepted the event for delivery or startup buffering. Zero means no delivery. Acceptance does not guarantee completion of an animation. Handlers run in order of receipt. Schedule sequential animations in the receiving layer if needed.
- A mounted layer buffers up to 64 events during startup for up to 10 seconds. Closing or switching the chat discards the queue. No replay to newly opened panels. Use short names (1–128 characters), up to 128 distinct subscriptions per layer and compact JSON (up to 65536 characters). At most 64 sends can be pending per sender. Keep frame updates local.

    // Inside a tool definition in Runtime
    async execute(args, {chatId}) {
      const count = await emit('highlight', args, {chatId, layer:'Foreground'});
      return {accepted: count > 0};
    }

    // Inside Foreground
    useEvent('highlight', (args, source) => {
      startHighlight(args);
      emit('highlight.started', null, source);
    });

## Pointer interaction and navigation

Use useInteraction(ref, handler) on a small DOM or SVG element, or useInteraction(() => rect, handler) for canvas drawings. Return a local {x,y,width,height} in viewport CSS pixels or null while absent. Chatter handles scrolling. In-app layers support up to 64 targets of 512 × 512 CSS pixels each. DesktopOverlay supports 8 targets of 256 × 256 each. DesktopWallpaper is passive. Keep these areas clear of text and controls. Native buttons and inputs take priority. Wheel scrolling passes through.

The handler receives {type,x,y,dx,dy,buttons}. Track enter and leave for hover. On down remember your starting position. During drag, dx and dy are total CSS pixel offsets from down. Release on up or cancel. A short press produces click after up. Use refs for transient movement.

For DesktopOverlay the mouse gesture stays with the original handler across displays, even if the original hit area disappears. Keep one controller in SharedRuntime and send it toScreen({x:e.x,y:e.y}) from the initiating handler. Coordinates can be negative or outside that display. Do not clamp or apply monitor DPI again. Use fromScreen in each drawing layer. Removing the entire layer or ending the desktop session ends capture.
During capture getInteraction() in that layer returns the latest interaction, otherwise null. buttons is 1 during primary drag and 0 on release or cancellation. It is not a global mouse state API. Windows checks the primary button only during the gesture to recover from missing browser events.

    export function Foreground() {
      const ref = React.useRef(null);
      useInteraction(ref, e => {
        if (e.type === 'click') openSettings();
      });
      return <div ref={ref} style={{position:'absolute',right:24,top:32}}>⚙</div>;
    }

From a click handler in an applied main-window theme call openSettings(sectionId?), openLibrary() or openConversation() once. Release previews and detached windows support local interactions only. inspect_ui records navigation in sample_actions. These functions require the same navigation permission as ui.open in an applied theme. They do not read settings or issue commands.

## Optional custom tools

When the user requests bot interaction, register one array via global useThemeTools in Runtime. Explain the tools and their effects. Each definition has name, description, parameters (JSON object schema) and execute(args, {chatId,signal}). Return small JSON, respect cancellation and finish within 30 seconds. The calling chat supplies chatId. Use it as a routing option for chat-specific events. Tools are account-wide and only available from the active main window while visible with effects enabled. Release previews and detached frames never register tools. inspect_ui reports the registered names locally. Layer events stay within the theme. Cross-extension channel events cannot start a bot response.

## Other layer examples

    export function SettingsOverlay() {
      const box = useAnchors('settings')[0]?.rect;
      if (!box || box.y < 14) return null;
      return <svg width="100%" height="100%"><circle cx={box.x+box.width/2} cy={box.y-9} r={4} fill="gold"/></svg>;
    }

    export function WindowOverlay() {
      const current = useAnchors('chat-item').find(row => row.active);
      if (!current) return null;
      const {x,y,width,height} = current.rect;
      return <svg width="100%" height="100%"><circle cx={x+width-10} cy={y+height/2} r={3} fill="gold"/></svg>;
    }

For a pixel assembly use animations.userMessage with effect "pixels" in theme.json. Assistant text and its growing background stay visible. animations.assistantMessage supports particles, including presets "petals" and "dust", duration and delay. Legacy masks, reveal effects and keyframes on replies are ignored.

For a streamed reply, listen for type === 'streamStart' in useMessageEvents to decorate the first visible words. Reasoning and tool calls alone do not trigger it. A brief introduction before a tool can be the first text. Later chunks do not restart the effect. Follow useAnchors('message-streaming') for live geometry. On save, useArrival receives type === 'complete' and can scatter butterflies around the finished reply. Handle completion independently because a fast reply can finish without a visible streaming frame. Avoid covering controls or leaving particles on the text.

Example of a click and arrival layer without a permanent drawing loop

    import { gsap } from 'gsap';
    export function Foreground() {
      const group = React.useRef(null);
      usePointer(e => {
        if (e.type !== 'click' || e.button !== 0) return;
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ring.setAttribute('cx', String(e.x));
        ring.setAttribute('cy', String(e.y));
        group.current.append(ring);
        gsap.fromTo(ring, {attr:{r:2}}, {attr:{r:75}, opacity:0, duration:0.8, onComplete:()=>ring.remove()});
      });
      useArrival(({anchor, progress}) => {
        const r = anchor.hasBackground ? anchor.rect : anchor.contentRect;
        // Approach the text from different sides, then vanish.
        const x = anchor.kind === 'message-user' ? r.x - 6 : r.x + r.width + 6;
        const key = 'arrival-' + anchor.id;
        let dot = document.getElementById(key);
        if (progress === 1) { dot?.remove(); return; }
        if (!dot) {
          dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.id = key;
          group.current.append(dot);
        }
        dot.setAttribute('cx', String(x));
        dot.setAttribute('cy', String(r.y - 36 * (1 - progress)));
        dot.setAttribute('r', String(5 * Math.sin(Math.PI * progress)));
      });
      return <svg ref={group} width="100%" height="100%" stroke="#78e4d0" fill="none" />;
    }

## CSS limits

Use local background-image with background-size cover/contain/auto/100% 100%, background-position keywords and background-repeat repeat/no-repeat/repeat-x/repeat-y. backdrop-filter accepts blur(0px) through blur(32px) or none.
Decorative ::before and ::after work on .message-assistant, .message-user, .reasoning, .work-log, .composer, .sidebar, .chat-header, .model-select, .context-usage, .new-chat, .avatar, .tool-call, .tools-panel, .settings-header, .settings-nav and .settings-item. They are absolute, empty and ignore clicks. Width and height up to 256px, top/right/bottom/left -48..96px.
Use up to 16 @keyframes definitions, each with 2..24 increasing integer percentages (from and to allowed). Supported paint properties are color, background-color, border-color, box-shadow, text-shadow. For decorations and outgoing message arrivals also use opacity 0..1 and transform with translateX/translateY up to ±32px, rotate in degrees or scale 0.5..1.5. CSS animation syntax is name duration [easing] [infinite or 1..9] [alternate], 150ms..60s. No arbitrary CSS or JavaScript.
`,
  'shells.md': [EXTENSION_CHOICES, SHELL_START, SHELL_SHORTCUTS, REUSE_GUIDE, SHELL_INDEX, SHELL_LIMITS].join('\n\n'),
  'packages.md': THEME_PACKAGES_GUIDE,
  'testing-ui.md': UI_TESTING_GUIDE,
 'ui-components.md': `# Optional Chatter UI components

Import Button, Toggle, Select, WidgetSurface, WidgetRow, WidgetMetric and WidgetSlider from @chatter/ui. They reuse Chatter control styles, typography, theme colors, density and radius. Custom JSX and CSS can use the same theme tokens.


## Theme variables

For a widget that matches Chatter, use the SDK components and the host variables below. Chatter supplies their current values to the widget automatically and updates them when the theme changes. Use this reference for the widget's theme colors, fonts and geometry.

| Variable | Use |
| --- | --- |
| \`--bg-primary\` | Widget background supplied by the host. |
| \`--bg-secondary\` | Secondary surfaces and nested panels. |
| \`--bg-input\` | Input and control backgrounds. |
| \`--bg-modal-hover\` | Hovered menu items and controls. |
| \`--text-primary\` | Main readable text. |
| \`--text-secondary\` | Supporting text and labels. |
| \`--text-muted\` | Subdued or disabled text. |
| \`--accent\` | Primary actions, active state and focus accents. |
| \`--accent-contrast\` | Text and icons on an accent background. |
| \`--accent-icon\` | Accent-colored icons. |
| \`--border-light\` | Subtle borders and separators. |
| \`--border-input\` | Input and control borders. |
| \`--border-medium\` | Stronger borders. |
| \`--font-ui\` | Complete CSS font shorthand. Apply with font: var(--font-ui). |
| \`--appearance-radius\` | Border-radius length, such as 8px. |
| \`--appearance-ui-scale\` | Unitless UI size multiplier. |
| \`--appearance-density\` | Unitless spacing multiplier. |

Example CSS for custom content matching Chatter:

\`\`\`css
.widget-panel {
  background: var(--bg-primary);
  color: var(--text-primary);
  font: var(--font-ui);
  border: 1px solid var(--border-light);
  border-radius: var(--appearance-radius, 8px);
  padding: calc(12px * var(--appearance-density, 1));
}
.widget-panel__label { color: var(--text-secondary); }
.widget-panel__status { color: var(--accent-icon); }
\`\`\`

WidgetSurface already provides its own spacing. Use the example for a custom container. Keep application colors in the host variables so they follow the active light or dark theme. For a user-requested custom palette, define project-owned variables in global.css and read useChatterState({select:s=>s.dark}) to choose its light or dark values.

## VirtualList

Use VirtualList from @chatter/ui for long collections of variable-height rows. A file list starts at the top.

\`\`\`tsx
function renderFile(file: FileEntry) {
  return <FileRow file={file} />;
}

<VirtualList items={files} listKey={folderId} getKey={file => file.path} renderItem={renderFile} />
\`\`\`

Use a unique, stable string or number for each row key. Both callbacks also receive the row index.
Change listKey when switching folders or sessions. Set followEnd for logs or consoles. New entries
stay in view until the reader scrolls up. Returning to the bottom resumes following. While waiting
for the initial data, pass ready={false} to defer measurement and scroll restoration.

The list measures rendered rows and replaces distant content with equal-height placeholders.
Use immutable items and a stable renderItem function so unchanged rows skip rendering on updates.
If you rebuild items, getRevision={row => row.version} can replace object identity. Its value must
change whenever the rendered data or actions change. Keep durable state outside rows.
Use keepMounted={row => row.editing} to pin specific rows, or virtualize={false} to keep all rows.
Set className or style to override the default max-height of 65vh.

## Components

Use WidgetSurface with an optional title, icon and actions such as a power switch. Pass readings as children and interactive controls such as a slider and mode picker in the controls slot. The surface supplies native styling and a simple arrangement based on available width and height. It does not resize the host or generate alternate contents. WidgetRow groups children. WidgetMetric takes a label, value and optional unit. Choose relevant examples from WIDGETS.md according to the requested use. Spatial objects, cards and large workspace tools do not require three separate designs. Choose detail using the actual width and height of the slot, including wide shallow slots such as 196 × 64. For a small card, preserve the main reading/item and useful action; a collection preview needs a way to reach the other loaded items. Follow WIDGETS.md, "Interaction and overflow", for list scrolling, navigation and detail views.

Button accepts primary, secondary and ghost variants, a busy state and ordinary button props. Toggle takes a label, checked state and onCheckedChange callback. Set hideLabel for a compact switch that keeps its accessible name. WidgetSlider takes a label, min, max, value and optional step and displayValue. Pass stepButtons with decreaseLabel, increaseLabel and onStep to offer step buttons when space allows.

Use Select for a mode or other set of named choices. Provide options with value and label, the current value, onChange and ariaLabel. Optional hints and disabled choices appear in the same Chatter menu. Select uses a compact trigger in the header and its menu can extend outside an embedded widget within the current application window. A menu or dialog cannot extend beyond a separate operating-system window or enlarge it automatically. Set searchable when the list is long. Match the trigger height to adjacent toolbar controls. For long addresses or names, keep the label on one line with ellipsis and retain the full accessible name. If using a custom initial badge instead, center it in a fixed-size box and keep the full name in its tooltip; avoid repeating the initial before the same name.

\`\`\`tsx
import {Select, Toggle, WidgetMetric, WidgetRow, WidgetSurface} from '@chatter/ui';

<WidgetSurface
  title="Увлажнитель"
  actions={<Toggle label="Питание" checked={on} onCheckedChange={setOn} />}
  controls={<Select ariaLabel="Режим работы" options={modes} value={mode} onChange={setMode} />}
>
  <WidgetRow>
    <WidgetMetric label="Влажность" value={humidity} unit="%" />
    <WidgetMetric label="Температура" value={temperature} unit="°C" />
  </WidgetRow>
</WidgetSurface>
\`\`\`

A widget body normally needs only body{margin:0;padding:0}. WidgetSurface supplies its inner spacing. Chatter assigns widget width and height in every placement. Fill that rectangle with flex/grid and responsive CSS; contents never resize the host. The four size presets and detailed BEM/component guidelines are in WIDGETS.md. For geometry see WIDGETS.md. Full signatures are in ui-components.d.ts, ui-primitives.d.ts and select-control.d.ts.
`,
 'notifications.md':THEME_NOTIFICATIONS_GUIDE,
 'desktop-sessions.md':DESKTOP_SESSIONS_GUIDE,
 'custom-tools.md':CUSTOM_TOOLS_GUIDE,
 'channels.md':CHANNELS_GUIDE,
 'rooms.md':THEME_ROOMS_GUIDE,
  'tool-surfaces.md':TOOL_SURFACES_GUIDE,
  ...SETTINGS_INTEGRATION_GUIDES,
  'styling.md': `# Shared theme styling

MUST define palette and typography in global.css and reuse them in every component. Import it
once from the React entry, or link it before component styles in HTML. Do not scatter fixed
colors, font families or font sizes across component CSS, JSX styles or SVG attributes. This
includes backgrounds, text, borders, focus/hover/disabled/error colors and code typography.
Literal values belong in the shared variable definitions; aliases may reference other tokens.

Example global.css:
:root { --color-bg:#101722; --color-text:#e4ebf3; --color-panel:#182536;
  --color-border:#445566; --font-ui:system-ui,sans-serif; --font-size-ui:15px; }

Example component CSS:
.panel { background:var(--color-panel); color:var(--color-text);
  font-family:var(--font-ui); font-size:var(--font-size-ui);
  border:1px solid var(--color-border); }

In React use style={{color:'var(--color-text)'}}; SVG fills/strokes may use CSS variables or
currentColor. For Canvas/WebGL resolve shared CSS tokens with getComputedStyle before passing
colors to a library. Dynamic geometry/coordinates and user-provided media are not palette tokens.
Scope reusable base classes, modifiers and variables by purpose rather than copying entire
rules for each screen. Your own layout and component markup remain unrestricted.
`,
  'drag-and-drop.md':THEME_DND_GUIDE,
  'effects.md':THEME_EFFECTS_GUIDE,
  'storage.md':THEME_STORAGE_GUIDE,
  'character-chats.md':THEME_CHARACTER_CHATS_GUIDE,
  'ai.md':THEME_AI_GUIDE,
  'chat-settings.md':THEME_CHAT_SETTINGS_GUIDE,
  'chat-sdk.md': CHAT_SDK_GUIDE,
  'settings-sdk.md': `# Settings SDK: behavior without markup

Use the bundled @chatter/ui SDK for new React settings interfaces. The SDK has no modal, styles,
layout, routing or required controls. It exposes data, state and methods. Draw a page, cards,
floating panels or command UI. The lower-level window.chatter methods remain available for HTML
and custom workflows. The host's endpoints, gesture checks and conflict guards are unchanged.

## Smallest useful editor

const form = usePersonaEditor(personaId); // number for an existing persona, null for a new draft
return <form onSubmit={form.submit}>
  <textarea {...form.bind('coreMemory')}/>
  <button disabled={!form.canSave}>Save</button>
  <button type="button" onClick={form.discard}>Discard</button>
</form>;

Render form.loading, busy, error, errors and conflict where appropriate. bind supplies only input
value/checked/onChange/disabled/aria-invalid; it has no markup or style. Use draft and set instead
for custom controls or commands. View choices (selected tab, dialog visibility, filters, zoom)
remain your UI state. Do not recreate loading effects, draft baselines or stale-response guards.

## Sessions and ownership

Hooks open their section automatically with openSettingsSession. Host state.settings.editors has
one canonical session per opened section. Several sections can coexist. state.settings.editor
remains the legacy active-section pointer; SDK code should use hooks, not that pointer.
Ordinary scalar drafts live in the existing host controller. Structured drafts live once in the
SDK, keyed by session and entity; consumers of the same editor share them. They are not duplicate
server preferences and are not written to disk. Hiding/unmounting a form retains its draft within
the same session; returning to that entity restores it. Changing entity changes the draft key.
Account/server/role/theme change, runtime destruction or explicit section reload invalidates the
old session and its SDK stores. Chat navigation alone does not reset them. Discard explicitly
abandons a draft. Saving never happens on unmount, blur, tab switch or proposal generation.

## Forms and conflicts

Editors provide draft, saved, dirty, loading, busy, error, errors, conflict, canSave and
set(key,value), replace(value), bind(key), save(), submit(event), discard(), rebase(), clearError().
save/submit are direct user actions. Reloaded data updates a clean form. A dirty form keeps its
input; newer stored data is retained as incoming and conflicting saves are blocked. discard adopts
stored data. After deliberately reconciling edits, rebase accepts the new baseline while keeping
your edited draft; never call it automatically. Native CAS/preflight checks still run on saving.
An unchanged ordinary form does not write again. Applying a survey proposal and submitting even
empty optional answers are distinct explicit workflow actions and still reach the host.

Methods that call Promise operations return {ok:true,value} or {ok:false,error}; failures remain
in the controller and do not become unhandled rejections from JSX handlers. Mutations invoke the
bridge before their first await, preserving genuine user activation. Already submitted mutations
can finish on their original server after closing; a stale result never updates a new scope.

## Ready-made behavior, arbitrary UI

- useSettingsSection(id): ordinary fields/groups/actions/links, field(id), bind(id), set, save,
  discard, reload, run and submit. Uses the host's existing scalar draft, availability and validation.
  hasDraftChanges includes nested structured forms; canReload/reload protect them from an accidental
  whole-section reset. Refresh a resource with its own reload to preserve and reconcile its draft.
- usePersonas / usePrompts: shared library data, read/setImage and activate/select/remove(id,confirmed:true).
- useChatCreation: create/startPrompt with per-chat prompt/persona, optional greeting/photos and background creation; see character-chats.md.
- usePersonaEditor(id|null) / usePromptEditor(id|null): editable profile forms. createdId identifies
  a successfully created entry. Prompt creation selects it; persona creation does not. Prompt
  generation exposes running/text/reasoning/status/error/stop(); streamed text is an unfinished preview.
  generate returns a separate proposal; useProposal copies it into the local draft only. Its
  sections/sectionKeys/setSection support the native advanced editor format without extra requests.
- useIntuitionEditor: config/questions, addQuestion/updateQuestion/removeQuestion/useDefaults,
  suggest, proposal and useProposal. Stable question ids, defaults and save behavior are handled.
- usePersonaInstructions(id): saved instruction form, surveys, selected/select, answers form,
  proposal form, create, regenerate, followUp, apply and remove(surveyId,removeApplied,true).
  generation exposes running/text/reasoning/status/error/stop() during create, answers.submit, regenerate and followUp.
  useChatInstructions(chatId) exposes the same generation API for chat-scoped surveys.
  create accepts the same optional choices as createPersonaSurvey. answers.submit invokes the
  native answer validator/generator; apply is the final explicit instruction change. Failed AI
  stages reload stored survey state without discarding local text. Read settings-instructions.md
  for context sharing, quota, immutable answers and restoration semantics. No hidden consent.
- useProfileAvatar(section,id): source/choose()/pick(file)/crop(rect,outputSize?)/save/remove/discard.
  Call choose from a user click to open the host image picker. Cancel keeps the draft unchanged.
  A picker and cropper can have any markup. Picking/cropping does not upload; save is explicit.

Minimal generation markup (style, layout and labels belong to the theme):
\`\`\`tsx
const editor = usePromptEditor(promptId);
// User handler: editor.generate(instruction, {modelId});
// Render these fields wherever you want; no built-in modal is opened.
{editor.generation.running && <button onClick={editor.generation.stop}>Stop</button>}
<pre>{editor.generation.text}</pre>
// Keep reasoning collapsed by default. After success, editor.proposal is separate;
// editor.useProposal() copies it into the editable local draft, and save persists it.
\`\`\`
The same generation fields are available on usePersonaInstructions and useChatInstructions.
Questionnaire chunks are technical JSON, not an already usable question list. Render the
validated selected.questionnaire only after create/followUp succeeds. Stop keeps saved answers
and earlier drafts; if answer generation was stopped, reload/retry from the stored answers.

Examples/settings are copyable markup patterns using these controllers. They do not automatically
mount in your theme and are not a feature checklist. A persona profile editor excludes its separate
instruction text so saving a biography cannot overwrite an instruction editor's newer work.

## Operations are not UI buttons

useSettingsSection(id).requests (also editor.requests in host state) is the available API operation
catalog, not a menu or a list of missing controls. SDK controllers already use these operations
internally. Do not render requests automatically or add fallback buttons for operations that are
absent from a manual "handled" list. Their labels alone do not describe a complete workflow.
For example, cropProfileImage needs an image and crop geometry; getPersonaInstructions needs a
persona id. Use the corresponding SDK controller or a documented typed call with valid inputs
inside your chosen workflow. Do not execute operations to discover what they do or send
confirmed:true without obtaining the user's confirmation.
editor.actions is different: it describes host-provided UI commands invoked through the section's
run(actionId). useSettingsAction(section,operation) wraps a typed API operation; its name does not
turn every requests entry into a standalone UI command.

## Generic building blocks

useSettingsApi(section) exposes typed methods: const api=useSettingsApi('memory'); api.listSpaces().
It returns ordinary rejecting Promises, for advanced composition. requestSettings remains intact.
useSettingsResource(section,readOperation,params?) supplies shared data/loading/busy/error/reload.
Only non-gesture reads auto-load. It deduplicates equivalent reads and schedules them within the
bridge's concurrency budget. Canceled reads may retry once when idle; failures never start a polling loop.
useSettingsAction(section,operation,key?) provides run(params), busy/error/data without effects or
parameter retention. Destructive calls still require your own confirmation and confirmed:true.
useSettingsTask(section,key) wraps a custom asynchronous user action with the same result/error
handling. useSettingsQuery(section,key,loader,enabled?) supports dependent read queries.
useSettingsForm(section,key,value,writer,validate?) provides shared draft behavior for other forms.
Keys must distinguish different entities/workflows; two consumers using one key share one form.
Do not put passwords/secrets in shared forms or resource keys. AccountSecurity.tsx keeps credentials
only in the submission handler, clears inputs immediately and uses useSettingsAction.

## Types and compatibility

chatter-ui.d.ts and settings-sdk.d.ts describe the SDK. They are generated from its implementation
by build:sdk; operation types come from the same contract as the handbook. Applications own saved
settings. The SDK introduces no theme-specific preference database or alternate API endpoints.
Existing raw bridge themes retain their old opening/dirty/save behavior. SDK sessions are additive;
adopting one for the currently open section reuses the same host editor and scalar draft.
`,
  'settings-instructions.md': `# Persona instructions and questionnaires

Open the personas section, load listPersonas, then call getPersonaInstructions({id}) for a known
persona. It returns saved text and up to 50 most recent surveys. A persona always has enabled:true
and mode:'both'; the both/persona/chat/off selector belongs to per-chat settings, not this editor.
No new instruction mode is invented here. Types are in chatter.d.ts. Optional starting points:
examples/settings/PersonaInstructions.tsx and SurveyQuestions.tsx. Compose or replace their markup.

## Saving text

Keep changes locally. savePersonaInstructions({id,text}) explicitly saves at most 12000 characters
and returns the refreshed instruction state/surveys. The host retains the text read from the server
for the existing atomic compare-and-save check. instructions_changed preserves the server's newer
text: retain your draft, reload, reconcile and submit again. Never retry automatically. You need
getPersonaInstructions again after that conflict. Persona biography/core memory are not changed.

## Creating a proposal

createPersonaSurvey({id,brief?,currentText?,questionCount?,includePrompt?,personalize?,modelId?})
creates and stores a questionnaire, returning {survey}. brief defaults to empty (max 2000), currentText
to the last loaded instructions (max 12000), questionCount to 10 (integer 1..100). The model may ask
fewer questions. includePrompt and personalize default to false: offer explicit user controls and
explain data use. includePrompt supplies the selected assistant prompt; personalize permits the
native preference agent to consult permitted memory. Persona surveys NEVER receive chat history.
The host ignores extra scope/target/history fields; the target is always the known persona id.

listGenerationModels returns allowed id/name pairs and the preferred selectedId. Load it before
passing an explicit modelId. Omit modelId to use the server preference; null explicitly chooses
automatic selection for surveys. Subsequent stages use the survey's saved model and evidence.
Generation operations require a direct user gesture, can consume quota and store surveys/answers;
they never replace active instructions. Generation is canceled when its owning SDK editor unmounts or changes entity/account. Saved answers and previous drafts remain intact; cancellation is not a rollback of completed writes.

## Questions, answers and review

survey.questionnaire contains id/title/questions. Each question has a stable id, label, required,
type (single/multiple/text/textarea), optional options, allowOther and image metadata. Render any
interface; a questionnaire component is not required. Submit answerPersonaSurvey({id,surveyId,answers}).
Answer keys must match question ids. Text is a string; multiple is a string array of option values;
an allowed custom answer is {other:string,selected?:string[]} (selected applies to multiple only).
Required/options/lengths are checked by the shared native validator and the server. Text limits:
1000 characters, textarea 4000, other 1000; at most 32000 serialized answer-value characters total.

Answering stores answers, then generates survey.draft; instructions stay unchanged. If generation
fails after saving answers, reload getPersonaInstructions and offer regeneratePersonaSurvey with
the same id/surveyId. Saved answers are immutable; submitting different answers to an answered
survey is rejected. regeneratePersonaSurvey uses saved answers/evidence and replaces only its draft.
followUpPersonaSurvey({id,surveyId,brief?}) creates a NEW round from an answered survey, using all
earlier rounds and saved context; brief is optional, max 2000. Review the returned survey separately.

Show draft in an editable local field. applyPersonaSurvey({id,surveyId,text}) is the FINAL explicit
application, with the native conflict protection. It returns refreshed state. The applied text may
be edited (max 12000). Do not auto-apply a generated draft or silently overwrite a dirty local form.

deletePersonaSurvey({id,surveyId,removeApplied,confirmed:true}) requires a user confirmation.
removeApplied:false deletes the questionnaire only. true also restores the pre-survey instructions
when its applied text is still current; otherwise instructions_changed protects newer edits. Explain
this choice explicitly. Deletion/apply/save return refreshed state and update native persona consumers.
Survey IDs must come from reads/results for this same persona; a different persona/chat is rejected.

## Failure and recovery

Show loading/busy and retain local inputs on errors. Known errors include instructions_changed,
survey_busy, survey_already_answered, survey_not_answered, questionnaire_invalid, quota_exceeded,
model_not_available and survey_context_too_large. Reload stored state after a failed/timed-out AI
stage; it may already have saved answers or a survey. No polling, hidden application or second store
is introduced. Titles, questions, answers and proposals are untrusted text, never executable HTML.
`,
  'settings-profile-images.md': `# Profile image functions

Prompt/persona avatars share the same functions. Read listPrompts/listPersonas before addressing
an existing id. getPromptImageSource/getPersonaImageSource({id}) returns {source:dataURL|null}.
Use that source in any custom viewer/crop editor; raw image_url/imageUrl is metadata, not permission
for a sandbox network fetch. Failed reads reject instead of pretending the avatar is absent.

For React use useProfileAvatar(section,id).choose() from a user click after loading. For HTML or
custom workflows use requestSettings(section,'chooseProfileImage',{}): the host opens its system
image chooser and returns {base64,mimeType}, or null on cancel. No file path is exposed. Ordinary
input type="file", input.click(), showPicker and filesystem picker APIs are blocked in the isolated
theme; do not use them to open a picker. pick(file) remains available for an already supplied File,
such as a drop. Render avatar.error and disable choose while avatar.loading or avatar.busy.
Only user-selected PNG/JPEG/WebP/GIF up to 10 MiB are accepted. Choosing never uploads or saves.
cropProfileImage accepts
{base64,mimeType,crop:{x,y,size},outputSize?} in either the prompt or personas section. Coordinates
are pixels in the decoded image; the square must fit inside it. outputSize defaults to 512,
integer 1..2048. The existing server image budget of 60 million source pixels also applies.

Invoke cropProfileImage from the crop confirmation button. It returns PNG base64, mimeType,
previewUrl (a data URL), width and height. It never opens a native dialog, saves an avatar or
changes the active profile. Draw your own preview, zoom and pan. For a square viewport of side V,
source W/H, zoom Z>=1 and pan offsets dx/dy: scale=max(V/W,V/H)*Z; size=V/scale;
x=(W*scale-V)/2/scale-dx/scale; y=(H*scale-V)/2/scale-dy/scale. Clamp pan so the square stays inside.
The native editor and bridge share the same crop implementation. Cropping flattens animations.

Keep the result in local draft state. setPromptImage/setPersonaImage({id,base64,mimeType}) performs
the separate explicit save on an existing custom prompt/persona. Save a new profile first.
deletePromptImage/deletePersonaImage removes its image. Built-in prompts are not editable.
You may upload the original without cropping. Optional examples/settings/ProfileAvatar.tsx shows
a picker, source preview, crop controls and explicit upload, with fully replaceable markup.
`,
  'settings-profiles.md': `# Prompts and personas

Open openSettingsSection('prompt' or 'personas'), wait for editor.loading=false, then load the
library with listPrompts or listPersonas. These sections offer operations with empty fields arrays.
Build any form/list/layout; examples/settings/ProfileLibrary.tsx is an optional
starting point. Keep unsaved input in your own state and ask before discarding it on selection.
Signatures/results live in SettingsRequestContract in chatter.d.ts.

## Prompts

listPrompts returns built-in prompts (metadata only), custom_prompts (editable content), the
selected_prompt_id and max_custom_prompt_length when supplied by the server. IDs are opaque:
pass the returned id unchanged, including negative IDs. Built-ins are selectable, not editable.
Legacy id -1 selects the old single custom_prompt_content; create a library entry to edit a copy.

createPrompt({name,description?,content,select?}) saves and, by default, selects the new prompt,
just like native settings. select:false saves without changing the global choice; use it for
generators and per-chat workflows. Tell the user what submission does. updatePrompt({id,name,description?,content})
edits a custom entry; selectPrompt selects an existing entry. Results refresh the library; creation
also returns createdId. Use the returned plan-specific content limit and handle server errors.
deletePrompt({id,confirmed:true}) requires your own final user confirmation. Existing server
selection/fallback rules apply after deletion. These are account defaults, not per-chat overrides.

generatePrompt({instruction,currentContent?,detail?,modelId?}) returns generated_prompt ONLY. It uses the
configured AI and quota. Invoke directly from a user handler; show the proposal separately and
only copy it into the local editor on request. Generating never saves or selects a prompt.
listGenerationModels returns allowed models and selectedId; read it before passing an explicit
modelId. Omit modelId to use the server preference. detail is minimal/medium/detailed/none.

parsePromptSections({content}) and serializePromptSections({sections}) use the native advanced
editor format: description/personality/scenario/examples/other with explicit top-level headings.
Free-form text is retained in description. These local transformations never save/select a prompt;
let the user edit a whole text or separate fields, then submit updatePrompt/createPrompt normally.
For chat creation with an ordinary/custom/imported prompt, optional persona, text/photo opening
and background creation see character-chats.md. It also covers createPrompt({select:false}).

## Personas

listPersonas returns safe profile data: id/name/description/coreMemory/userInstructions/imageUrl,
allowCoreMemoryUpdate/primary/active. IDs are unchanged; flags are booleans. createPersona and
updatePersona accept name, description, coreMemory, allowCoreMemoryUpdate and optional
userInstructions. Omitting userInstructions on update preserves it. For its dedicated instruction
editor and full questionnaire workflow use settings-instructions.md. Names are nonblank, at most 80
characters; descriptions at most 240; userInstructions at most 12000. Texts may otherwise be
empty. The shared bridge request limit is 2 MiB total. The server remains authoritative.

Creation returns createdId and leaves the active persona unchanged. activatePersona({id}) is
a separate user action. It changes the global default; explicit per-chat selections remain.
deletePersona({id,confirmed:true}) deletes the persona and resets chats referring to it to
automatic selection, as in native settings. The primary persona cannot be deleted. All writes
return the refreshed library and update the same native cache/events; there is no second store.

## Avatars, editing and recovery

Avatar source, picker, crop and upload functions are documented once in settings-profile-images.md.

Read a library before addressing existing IDs. Only entries returned by this settings session's
library reads are addressable for edits. getPrompt/getPersona perform their own read, and chat
creation validates references on the server. Before editing/deleting, the host rereads the target to detect outside changes;
settings_entity_changed means preserve the draft, explicitly reload and reconcile before retrying.
This preflight is not an atomic server revision lock. Loading/busy/errors and late results must
be handled by your form, just like other settings operations. Generation does not overwrite drafts.

Character/persona/chat/backup imports use useDataImport() or the data operations in
settings-import.md. editor.links also offers an optional native import fallback. Ordinary library,
instruction, survey and image operations stay in the theme; startPromptChat normally navigates
to the created chat. No other operation automatically opens or replaces the interface.
`,
  'settings-intuition.md': `# Intuition settings

This section exposes account-wide intuition preferences. Open openSettingsSection('intuition'),
wait for editor.loading=false, then requestSettings('intuition','getIntuitionConfig').
The section has operations and an empty fields array. Use your own reusable form components.
An optional editable example is examples/settings/IntuitionEditor.tsx.

getIntuitionConfig returns settings, available, defaults and effective values. available describes
whether the server's evaluation service is configured; preferences can still be edited while it
is unavailable. Global settings.mode is enabled or disabled. historyMessages:null uses the default
depth; integer values 0..50 choose an explicit depth. questions:null uses the default questions;
an empty array explicitly clears them. Effective values describe what the server will use.

Keep the edited settings in local form state. Each question has a unique stable id matching
^[a-z][a-z0-9_]{0,63}$, a nonblank name (up to 100 characters), a nonblank question (up to 1000)
and enabled:boolean. Up to 20 questions are allowed. Themes choose controls, order and layout.
Do not generate IDs again when merely editing or reordering an existing question.

saveIntuitionConfig({settings}) submits the whole form from a user handler and returns the saved
normalized config. It uses the same endpoint and cache as native settings, invalidating chat
overrides so inherited global values refresh. A read must precede the first save. The host keeps
the revision internally; do not add a revision parameter. intuition_settings_changed means another
editor changed the settings. Preserve your draft, explicitly reload and reconcile it before saving
again. Never retry a conflicting save automatically. Closing/switching an editor discards late
results; an already submitted save can still finish. Errors/loading/busy belong in your form.

suggestIntuitionQuestions({brief}) generates proposed questions using the existing configured
AI service. brief may be empty and is at most 2000 characters. Invoke from a user gesture;
generation may consume quota and may fail if the service is unavailable. The global editor sends
no chat history. Suggestions return as data and do not save any preferences. Show them separately,
let the user copy/apply them into the local form, and save only on the final explicit submission.
Account defaults and per-chat overrides continue to follow the existing inheritance rules.
`,
  'settings-operations.md': SETTINGS_OPERATIONS_GUIDE,
  'settings.md': `# Settings: data, actions and reusable theme components

## Choose your interface

Settings are optional API capabilities, not a mandatory modal or layout. Build a page, dialog,
drawer, command interface or only the controls your theme needs. getSettingsSections() and
state.settings.sections return the same localized catalog. state.settings.groups provides group
labels. Section IDs are stable; labels change with the app's language. Admin sections are omitted
for non-admin accounts. mode is native (explicit native fallback), fields (custom scalar fields) or hybrid
(custom structured operations, optionally with scalar fields). Every current section has a custom
API; billing remains an unavailable placeholder matching the native app. See settings-integrations.md
for the complete controller map. A section's presence is not permission to invoke every request.

## Search and opening

searchSettings(query) updates state.settings.query/results/hasMoreResults using the native
settings index of localized UI labels/help, not user values or secrets. Results have sectionId,
key, title, sectionTitle, fieldId (custom field when mapped), operationId (when mapped) and native. At most 50 results are
returned; refine a broad query if hasMoreResults is true. Built-in field labels are indexed;
dynamic memory records, specialists and saved themes use the operations in settings-operations.md.
Search matches inside the connected sections stay in their custom section, including
password/login and appearance results. operationId identifies a form/control, not permission to
automatically execute its operation; show the user's inputs/confirmation first.
For a custom section call openSettingsSection(id). For a native result/section explicitly call
openSettings(sectionId, optionalResultKey) from a user handler. The native modal opens that
section and can highlight its indexed field, while retaining the selected theme underneath.
openSettings() without arguments remains the ordinary native settings entry.

## Field-based forms

state.settings.editor is null before opening. Afterwards it has sectionId, loading, busy, dirty,
error, groups, links, actions, requests and fields. Each field has id, groupId, type, localized label/help, value
(draft), savedValue, dirty, validation error and visible; select fields add options, number
fields min/max/step, text fields maxLength. Select options can be disabled (unavailable); render
that flag, including when displaying an unchanged unavailable saved choice. Fields/links are authoritative: do not invent IDs or save unseen unsupported
settings. visible controls presentation (for example, schedule times); validation applies to all
draft fields. Scalar values are string/number/boolean. Numeric/time drafts may temporarily be
invalid while typing; their errors prevent saving. The opaque editor id is handled by the bridge;
authors do not read or increment revisions.

requests is an API operation catalog, not buttons to render. See docs/settings-sdk.md,
"Operations are not UI buttons", for its distinction from actions and SDK controller workflows.

setSettingValue(sectionId,fieldId,value) changes only the draft. saveSettingsSection(sectionId)
requires a real user event and applies only changed valid fields through the same writers as the
native settings. discardSettingsSection(id) restores the saved draft baseline without writes.
reloadSettingsSection(id) reads current settings when the draft is clean. Opening the same section
again keeps its draft. A different custom section cannot replace a dirty draft: save/discard it
first. Hiding your own settings dialog does not save or discard it. Render loading/busy/errors and
disable edits during save. Methods return request-sent booleans; state determines completion.

Before saving the host checks whether changed settings diverged from the baseline. A conflict
preserves the draft: the user may discard and then reload. Successful fields update savedValue;
if a later field fails, earlier successful writes remain applied and only the remaining draft is
dirty. This is not one transaction across local preferences and server settings. Account/server
changes, switching to another theme or unmounting discard obsolete drafts/results; chat navigation
and editing the same theme's source alone retain them.

editor.actions lists non-saving operations with id, label, disabled and active. Invoke only
listed enabled actions using runSettingsAction(sectionId,actionId) from a real user event.
They do not save the form. Editing/discarding/saving/reloading or opening a different section
cancels its current operation; unmount/account/server/theme changes also cancel it. Represent
active/disabled/error in your UI. Do not invent action IDs or invoke them from render/effects.

## Connected sections

- app: language, theme, lightFrom, darkFrom, zoom, modalAnimation (standard or center),
  sendAnimation (standard or flight), renderPerf, showFps (local main-window frame counter), showTokens, diceRoll,
  wallpaperFps (local select in Live wallpapers: "24", "30" default, "45", "60", "0" unlimited. Video keeps its own rate).
  pauseWallpaperFullscreen (local toggle in Live wallpapers, holds the last frame on all displays while a window is maximized or fullscreen and resumes in place).
- voice: recognitionSource (gigaam for bundled Russian/English, gigaam-multi for downloadable
  GigaAM Multilingual, local for downloadable Whisper Small, or server), recognitionLanguage, dictationWarmOnStartup,
  modelId, voiceId, warmOnStartup, volume and sfxVolume (0..1), wakeEnabled, wakeSensitivity (0..100), and
  wake_<word-id> toggles for available
  activation names/phrases. The activation group must retain at least one phrase when enabled.
  Enabling on Save starts the same native listener; simply reading/editing fields never requests
  the microphone. Changing modelId updates voiceId and its options in the draft; submit the
  resulting state, do not retain your own old voice list. Unavailable saved choices remain
  visible but cannot be newly selected. Install downloadable models in native voice settings
  before selecting them in a custom shell. Changing recognitionSource updates the draft language
  and its options. Read the field's visible flag and options, since each model has its own
  language preference and bundled GigaAM detects Russian or English automatically. The local
  dictationWarmOnStartup toggle defaults to off. Dictation also prepares its model when the
  user starts recording or a wake word is detected. Preparing the model requires no microphone.
  Loading a section never changes the saved voice.
  A failed remote voice/transcription catalog leaves local controls available. previewVoice
  plays the draft engine/voice/volume without saving; stopPreview stops it. Supported preview
  engines include Piper, Chimera, builtin, Cartesia, and installed local packages such
  as the Kitten variants.
  Kitten Mini keeps modelId kitten, and Nano and Pico use kitten-nano and kitten-pico.
  Every local speech package has its own download and voice list. Follow the voice
  section's link to manage available downloads in native settings. Check the preview
  action's availability for the selected engine and voice.
  Late generated audio after cancellation is ignored. No microphone is used for preview.
  warmOnStartup is visible for local speech engines and defaults to off. When off, the voice
  loads on its first playback and remains available for later playback.
  voiceId field options include optional language, gender, tagline and description metadata.
  Themes may filter/search these options locally; filters must not change the saved voice.
  Character discovery can use descriptions; it does not set synthesis emotion or delivery.
- account: name and timezone (UTC offsets in hours, including quarter hours). An unconfirmed
  timezone is the disabled saved value auto; choosing an explicit offset confirms it on Save.
  Password/login forms use separate requestSettings operations; credentials are never settings fields.
- limits: contextTokens (at least 1000; max comes from the server), attachmentTokens (0 means
  automatic; otherwise at most 90% of the draft context). Reducing context can reduce the
  effective existing attachment budget; the host rereads normalized values after saving.
  browserConcurrency (1..6), desktopSearch and desktopReader control the existing desktop web
  runtime. Quotas use the read-only getQuota operation.
- agents: model (empty string means automatic), reasoning (empty string means automatic).
  Options come from the available model catalog. Changing model resets an unsupported draft
  reasoning level to automatic. listAgents supplies the localized specialists catalog.
- memory: automaticMemory and resultLimit (automatic means the administrator's default;
  otherwise a string from 1 to 20). These are account defaults; per-chat overrides continue
  to take precedence. Spaces, records, search and map use separate operations.
- browser: autoOpen, autoClick, autoFill and humanTyping, all booleans. The auto* fields are
  positive permissions: true allows that browser action without confirmation. They invert
  the existing browser_confirm_* storage flags. humanTyping=true means character-by-character
  input, false means immediate insertion. The existing manual-only password protection remains.

These are the ordinary desktop preferences and existing account endpoints, not settings stored
inside the theme. Each section loads only when opened. editor.links lists the native portions;
invoke openSettings(link.sectionId,link.target) to open one. Choosing a native link keeps this
theme's draft; native changes to a dirty field cause a conflict on Save rather than silently
overwriting it. See settings-operations.md for typed Promise operations and account/appearance
forms. No arbitrary filesystem or provider-credential access is implied.

## Reuse your components

Build a single SettingsField renderer by type, wrap it in your SettingsRow/SettingsGroup, and
reuse one SettingsSection component for future field-based sections. This avoids copying forms
per tab. Metadata describes behavior, not appearance: you own typography, controls, icons, grid,
animations and interaction style. No bundled SettingsModal/Select is required. Optional source
examples are in examples/settings/Field.tsx and Section.tsx; copy them together into your draft's
components/ directory and style/replace them. They use the generated ../chatter types. The
starter does not insert a settings UI automatically. For a modal, handle focus and Escape as
described in media.md; an HTML dialog opened with showModal() owns Escape before shell navigation.
`,
  'library.md': `# Chat and folder menus

Menus are data and functions, not a predefined component. This API covers the chat/folder library;
it does not expose the tools panel or the individual tools. It works in navigator and workspace
shells without switching to native UI. Use useChatLibrary() for live library data.

## Available actions and state

state.chats adds isOwner (boolean or null when metadata is unknown), botHidden and actions.
Chat actions are rename, downloadDocx, move, setBotHidden, and delete for owned chats OR leave for
joined rooms. state.folders adds actions (rename/delete). Render only the listed operations.
getChatMenu(chatId) and getFolderMenu(folderId) return optional descriptors:
{id,label,disabled,dangerous,requiresConfirmation}. These read-only helpers require no gesture.
Labels are localized from state.labels; bot visibility uses hideFromBot/showInBot as appropriate.
Choose your own icons, menus, inline controls, command palette or terminal commands.

state.library has busy, operation (such as chat:42:rename or folder:create), error,
canCreateFolder and limits{chatTitle:120,folderName:80}. These name limits match server truncation.
busy also covers initial list refresh and in-flight section pagination. Disable commands while
busy. Commands return request-sent booleans, not completion results; observe state changes/error.
Only one library mutation runs at a time, shared with the native sidebar. Errors remain until the
next command; the theme decides where/how to show or dismiss them visually. A newly created
folder appears with its server ID in state.folders; names need not be unique.

Search summaries can lack ownership metadata and expose an empty actions list. Do not infer
ownership or available mutations from the title. Opening that chat refreshes its metadata.
Only currently exposed, loaded entities and destination folders may be targeted. Close stale
menus when their entity disappears. Server access checks still apply. Existing pagination,
folder counts, optimistic updates and error rollback are reused. The client ignores late UI
updates after an account/server/filter scope change.

## Chat operations

- renameChat(id,title): submit your own input. Blank titles are rejected; at most 120 characters.
- downloadChatDocx(id): uses the existing DOCX exporter and system save dialog. Empty chats report
  an error. The current exporter reads up to 10,000 messages; this API does not change that limit.
- moveChat(id,folderId): choose from state.folders; null moves to the unfiled list.
- setChatBotHidden(id,hidden): explicit boolean, not a toggle; the list reflects the resulting state.
- deleteChat(id,true): final deletion of an owned chat, after your own explicit confirmation.
- leaveChat(id,true): final exit from a joined room, after your own explicit confirmation; it is
  not deletion of that room for its owner. delete is unavailable for such rooms.

## Folder operations

- createFolder(name): create a folder, when canCreateFolder and not busy.
- renameFolder(id,name): submit your own input. Nonempty names, at most 80 characters.
- deleteFolder(id,true): after your own confirmation, remove ONLY the folder. Its chats remain
  and return to the unfiled list. It never recursively deletes conversations.

All mutation/export functions require a genuine user click/key event. The final true argument
for delete/leave explicitly acknowledges the theme's own confirmation step; false/missing is
rejected. That flag is not a substitute for a clear confirmation UI. There is no forced menu,
modal markup or automatic confirmation. Do not call these actions from a render/effect. Use a
form submit or command handler so user activation is present. The host revalidates entity,
available action, destination and busy state; vanished/stale requests are rejected. Opening,
editing or submitting these custom menus does not call openConversation/openLibrary.

For example, getChatMenu(id) can populate any UI. A rename form submits renameChat(id,title), a
move chooser submits moveChat(id,selectedFolderId), and your delete confirmation calls
deleteChat(id,true) only from its final confirmation button. Use state.library.error for failures
and keep the user's form text until success. Full signatures and menu types are in chatter.d.ts.
`,
  'theme-files.md': `# Theme files and README

A theme can have a root README.md next to theme.json, with or without a custom shell.
Recommend writing one when creating or substantially changing a theme: explain its idea,
file/component structure, controls, supported features and known limitations. Keep it about this
theme; the app API reference belongs to the workspace docs, not a copied manual in each README.

README.md is optional UTF-8 text, up to 256 KiB (bytes). It is not runtime code, is never executed,
does not count toward the 256 source files or 1,500,000 source characters, and is not automatically
injected into the model prompt. Authors can read/edit it with ordinary file tools when relevant.
Keep personal chat data, secrets and generated user-specific content out of portable theme docs.

Saving captures the README with that exact theme version. It survives app restart, draft rewriting,
workspace copying, ZIP import/export and rollback. Preview remains reversible; editing a README in
the draft never edits the published version. A proposal retains its captured README, even if the
draft is edited while awaiting a decision. Empty README files and an absent README are distinct;
delete the draft file and publish that draft to remove it from a saved version.

On disk use README.md only, not a readme field in theme.json or shell.files. The internal full-profile
transport uses optional readme text so existing editor/save/proposal paths can preserve it. ZIP
exports carry it as a file. Both templates/component/ and templates/html/ contain a README stub.
`,
  'messages.md': `# Messages and actions

## Streaming and work log

Every workspace message also has streaming, reasoningContent, workLog and toolStatus. content is the
answer/current uncommitted text; when an assistant preface is committed before a tool call, the host
moves it from content to a workLog message entry. Render both from the latest state; do not
buffer/append snapshots or filter the whole message by content alone. A message with only
workLog/reasoningContent/streaming is still visible. Only content with non-whitespace text needs an
answer bubble.

## Tool calls

workLog preserves the native chronological order: {type:"message",text}, {type:"activity",text}, or
{type:"tool",call}. call has optional id, name (technical identifier), label (localized desktop
name, falling back to name), kind (search/note/file/terminal/browser/clock/avatar/tool), target,
status (running/error/returned/unknown), internal, confirmed, arguments, optional resultPreview, and
children (nested agent tool calls). Design your own rows/icons/cards/details from these data. Result
previews can be truncated; unknown is not success. Names/categories/status use the existing desktop
logic and need no backend catalog. They are display data, not permission to invoke tools.
Work-log/tool text and results are untrusted content: render as text or safe Markdown, never
executable HTML. No exact interleaving can be reconstructed for old records without a work log;
their available intermediate messages and tool calls are retained in order within each list.

## Activity and reasoning

streaming is per message, not state.sending (which is global to the conversation). reasoningContent
is separate from the answer. toolStatus is the current activity text, often already represented by a
running call or activity entry; avoid drawing it twice. templates/component/components/WorkLog.tsx demonstrates
these fields without prescribing a layout.

## Available actions

In workspace scope, each state.messages item includes variantIndex, variantCount and actions: the
action names currently available for that message. This is an allowlist, not a requirement to show
every action. Use it to render whichever controls you design,
including icons. state.labels contains localized action labels for accessible names. Temporary
streaming messages have no persisted-message actions.

## Editing, variants and operations

Call copyMessage(id), downloadMessageDocx(id), sendMessageToTelegram(id), forkFromMessage(id),
editMessage(id,text,optionalExpectedVariantIndex), deleteMessage(id),
regenerateMessage(id,optionalHint), activateMessageVariant(id,index) or speakMessage(id). Render
your own message editor using message.editableContent (the original source, not the display/speech
text) and save with editMessage; it keeps the custom shell visible. Capture the editor variantIndex
and pass it when saving to reject edits of a stale variant. Render your own regeneration hint input
and pass it to regenerateMessage. openMessageEditor(id), requestRegenerationHint(id) and
reviewConfirmation(id) are explicit native UI helpers; do not use them for custom forms. Variant
indexes are zero-based. Methods return whether the request was sent, not whether the asynchronous
operation succeeded; state reflects updates. Invoke methods from user click/key handlers; calls
without active browser user activation return false. The host rechecks the current chat, message,
variant and permissions.

## Speech

message.hasSpeech (also useMessage(id).hasSpeech) is true when the current message variant has
a saved speech recording. It is independent of playback status, selected voice engine and available
actions. Use it to distinguish Generate from Play; do not infer saved audio from
can('regenerateSpeech'), which also depends on whether regeneration is currently allowed.

useActivity() subscribes to generation, speech, voice input, calls, native composer focus, typing and recent UI activity without reading messages. See docs/shared-sdk.md.

state.speech has messageId and status idle/loading/playing/paused. pauseSpeech(), resumeSpeech() and
stopSpeech() control the current chat speech without generating audio again. speakMessage(id)
resumes that message if paused.

regenerateSpeech(id) explicitly replaces a saved take using the currently selected Cartesia voice,
then plays it. This action is advertised only when available. In the headless SDK use
const message = useMessage(id); message.regenerateSpeech(); guard its button with
message.can('regenerateSpeech') or render message.actions. The generic
message.run('regenerateSpeech') also works. The previous audio is retained if generation fails.

## Optional message information

message.info supplies modelName, providerName, tokenCount, tokenCountSource, usage and performance.
It is display data, not a required footer: omit it, put it in a popover or design any other view.
tokenCount follows the native renderer: assistant provider completion tokens when positive,
otherwise the local message token estimate. tokenCountSource is provider/estimate/null; do not
present estimates as exact billing. usage contains aggregate provider prompt/completion/total,
cache-hit/cache-miss and reasoning tokens across the response's calls, not just the final text.
performance has firstTokenLatencyMs, generationMs, totalMs and tokensPerSecond. Durations are ms;
generation excludes tool pauses, total includes them. Unknown values/blocks are null, not zero.
Respect context.showTokens when deciding whether to display numeric statistics. Record metadata
may be absent until the response is persisted. See chatter.d.ts for exact field names.
`,
  'session.md': `# Models, context and voice input

These are optional capabilities. Choose the controls/indicators your design needs; see
runtime.md (Choosing features). No model picker, token badge, microphone or statistics footer
component is mandatory. All data/functions below work without opening the native conversation.

## Model selection

state.models contains items, selectedId, automaticLabel, automaticSupportsVision, loading, busy,
error and contextLimit. Catalog items expose id/name/description, supportsVision, isFree,
contextLength, averageTokensPerSecond, intelligenceTier and priceTier; unavailable stats are null.
Only the models actually available to this account are listed. selectedId:null means automatic.
Call selectModel(id) or selectModel(null) from a user gesture for this chat. null pins Auto.
selectedId is the effective choice. inherited and defaultId describe account inheritance.
resetModel() and resetReasoning() restore the respective account default for this chat.
Changes affect future generation; they do not replace an already running response. Follow busy,
error and selectedId for completion; a true return means request sent. The host validates IDs,
serializes changes and retains the previous selection on failure. Account/server changes discard
late UI updates. Build your own select, command menu, cards or other selection UI.

## Context and tokens

state.context contains showTokens (the user's numeric-statistics preference), limit (effective
selected model/user context cap when known), tokens (current context estimate), cachePercent,
messagesTokens, reasoningTokens, systemPromptTokens, activeMessages, archivedMessages and latest.
latest contains modelName and provider prompt/completion/total/cache-hit/cache-miss/reasoning
tokens for the latest response. models.contextLimit is the user's configured cap before applying
a selected model's smaller cap. Automatic routing may leave the effective limit unknown.
Unknown/unloaded values are null; zero is a real count. Counts use the existing context service,
not a sum of all displayed message rows. Chat changes clear the previous chat's counts. Cache
percent uses latest cache-hit / latest prompt tokens; it is not the fraction of context occupied.
Per-message statistics are in message.info (messages.md).

context.source is provider or local (fallback only when no provider measurement exists).
measurementStale means the last measured window predates a compaction or new input; do not
present that value as the exact size of the next request. Auxiliary models have separate windows.
context.summary is null or {kind:'summary',title,content,throughTimelineIndex,sourceMessageCount,
 tokenCount,contextLimit,modelName,providerName,updatedAt}. It is an explicitly labeled recap of
older dialogue, not a new assistant answer. Show it independently of showTokens, with your own
markup/styles, and never attach message actions to it. message.timelineIndex is the stable chat
order; message.archived marks fully summarized original rows (they remain readable in the chat).
Place the recap before the first loaded message whose timelineIndex exceeds throughTimelineIndex;
if that boundary is outside loaded history, show it once at the start of the loaded conversation.
An oversized response may be summarized partway through its tool trace; its remaining steps stay
verbatim internally. The app targets the freshest ~30% plus the recap, using complete exchanges
and provider checkpoints; the boundary is approximate, not an exact per-message token count.

## Voice conversations

Use useVoiceCall() from @chatter/ui for a two-way call in a personal chat. The low-level bridge
exposes state.voice.call with status, label, muted and canStart. From a user interaction, call
startVoiceCall(), setVoiceCallMuted(boolean) or endVoiceCall(). The host sends and speaks each turn.
See docs/chat-sdk.md for details.

## Recording and transcription

state.voice has status idle/requesting/recording/transcribing, canStart, error and transcript.
startVoiceRecording() requests the microphone and records through the trusted host; the isolated
theme itself has no microphone permission. stopVoiceRecording() finishes manual recording and
starts the app's configured local/server recognition. cancelVoiceRecording() discards recording
or pending recognition; delayed permission/transcription results are ignored. Call these from
user click/key handlers and respect canStart/status. Recordings are scoped to the current chat,
account and server; switching/unmounting stops capture and discards late results. No raw audio or
device access is given to the theme. The microphone stream is released when stopped/cancelled.
The native wake-word flow remains separate; voice status also reflects its recording/recognition.
Stopping that automatically managed flow cancels it using its existing stop behavior.

Manual theme dictation returns transcript:{id,text}, or null before a result. Append each new id
once to your draft (or show it for review). Keep the consumed id in the persistent composer/root
so remounting a dialog does not insert it twice. Example inside that persistent React component:
const lastTranscript = React.useRef<number | null>(null);
React.useEffect(() => {
  const result = state?.voice.transcript;
  if (!result || result.id === lastTranscript.current) return;
  lastTranscript.current = result.id;
  setText(previous => previous ? previous + ' ' + result.text : result.text);
}, [state?.voice.transcript]);

The transcript stays available until the next manual recording or chat/account change; repeated
state updates are not new results. Recognition never sends a manual theme message automatically:
the user reviews it and your send control calls sendMessage(text). Playback/paused/loading of
spoken replies uses state.speech and the separate speak/pause/resume/stop methods (messages.md).
Recording, recognition and reply playback are distinct states; do not combine them into one flag.
`,
  'media.md': `# Images, documents and outgoing attachments

## Message media

message.images contains {url,type:user_photo|generated|external}; message.attachments contains
{url,name,filename,mimeType,sizeBytes}. These are original references, never authenticated URLs.
Design your own interface from these data and the functions below: markup, placement, styles and
animations belong to the theme. No component or card layout is mandatory. Optional helpers from
@chatter/ui are <MessageImages message={message}/>, <Attachments message={message}/> and <Markdown
messageId={message.id} content={message.content}/>; use them only if you want their markup. Keep
media-only messages visible. Components accept className; Image and Markdown also accept style. Markdown inherits text colors from the theme/container; explicit style overrides remain yours.
Public hooks chatter-markdown, chatter-message-images, chatter-attachments, chatter-attachment,
chatter-code and chatter-image-error can be styled. Markdown accepts component overrides; a
replacement owns the behavior it replaces.

## Visual integration

For messages your theme chooses to display, style the actual content as well as its bubble: body text,
links, inline/fenced code and copy controls, tables, image/gallery captions and buttons, attachments,
loading/error/retry and full-size viewers. Cover user/assistant, media-only and mixed messages.
The optional helpers supply transport/behavior and baseline markup; their default appearance is not
a complete design. Reuse shared theme CSS tokens and classes; avoid per-message hard-coded colors.
Scoped selectors such as .my-message .chatter-message-images or .chatter-attachment let you style
helpers without changing their markup. For complete control use the headless media hooks/functions.

## Optional Markdown

Bundled Markdown shares native GFM tables/lists, code highlighting, message accents/layouts, image
galleries/side layouts and chat/file links. Native interactive previews, charts, diagrams and
questionnaires stay code blocks in the isolated shell: no message-authored code or privileged
component executes inside the theme. ReactMarkdown remains available for simpler rendering.

Code blocks: components.code owns the entire .chatter-code block, including its header, copy
button and body. components.pre wraps that output and defaults to a transparent fragment;
replacing only pre does not remove the built-in code header. For a complete custom block use
components={{pre:({children})=><>{children}</>,code:CustomCode}}.
CustomCode must handle inline code too: node.properties['data-code-block'] === 'yes' identifies a
block; node.properties['data-code-source'] contains its original text, and className carries the
language. Copy that source via chatter.copyText(messageId,source), not navigator.clipboard.

## Image transport and native helpers

For your own markup call imageSource(message.id,url,width?) for a lazy <img> src (default 560, range
64-1600). The app validates current-message references and privately loads images: tokens never
enter the theme and general network access stays blocked. Supported raster formats:
PNG/JPEG/WebP/GIF/AVIF/BMP/ICO, up to 16 MiB; failed images offer retry. From user handlers call
openImage/downloadImage(message.id,url), openAttachment/downloadAttachment(message.id,index),
openLink(message.id,url), or copyText(message.id,text). The host checks the latest message/variant
and reuses image/document viewers, downloads, links and clipboard. Viewers temporarily cover the
shell and return to it on close. Do not use openConversation just to show media.

## Original image pixels

For full-resolution viewing entirely inside your theme, use fullImageSource(message.id,url). It
returns a scoped original-image src without requesting a resized thumbnail; assign it to any img or
CSS background in your own modal, side panel, canvas or other layout. The original still uses the
same validated image transport and size bounds. This function never opens the native viewer or
changes navigation.

## Custom image viewers

Optional Image, MessageImages and Markdown components accept onImageClick(image). The callback
receives {chatId,messageId,variantIndex,url,source,alt}; source is already the full-resolution
scoped src. Supplying this callback replaces native openImage behavior. Keep this selection in your
own state and render it however you want. Image also accepts fullSize:true. Close stale selections
when the chat/message/variant changes. For your own overlay, handle Escape with a keydown listener
and event.preventDefault(); the host only navigates back for unconsumed Escape.
Ctrl/Cmd+Alt+Backspace remains the independent recovery shortcut. openImage(id,url) is the optional
native fallback, not a required part of custom viewing.

## Image failures and retry

The optional Image helper (also used by Markdown/MessageImages) replaces a failed img with a
button.chatter-image-error. Its label is state.labels.imageLoadFailed (localized); clicking clears
the failure and mounts the image again. It is an interactive retry button, not an error banner.
Changing the source resets its failure state automatically. Style it as a button, preserving its
keyboard/focus behavior. If you replace image markup, you own this behavior: track onError per
source, show an accessible retry control, and clear the error to mount the img again. imageSource
and fullImageSource return src strings; they do not create an error UI. There is no retryImage API,
and opening the native conversation is not required.

## Document data and PDF pages

Design document viewing from data/functions: await readAttachment(messageId,index) returns
{kind,name,mimeType,sizeBytes,text,html?,pageCount?}. kind is pdf/docx/spreadsheet/text/unsupported.
text is the existing server-extracted text (which may be an excerpt); DOCX html is sanitized with
the same allowlist as the native viewer. Spreadsheet text uses the existing Markdown representation.
For PDF pages call await renderAttachmentPage(messageId,index,page,width?) with a one-based page and
width 128-1600 (default 1000); the result {source,width,height,page,pageCount} contains PNG page
pixels for any img/canvas/layout. Load pages on demand. These read-only methods need no click but
must catch errors and discard stale async results. They only read current-message attachments and
never reveal server credentials. Native PDF/DOCX parsers and the existing byte cache are reused.

The bridge currently has no reliable original extraction character count or explicit truncation
flag. text.length is the number of available string code units, not a guaranteed full-document
length; server char_count also describes the stored extraction. Do not infer completeness from
file byte size, pageCount, or the absence of a truncation marker. Show the available text count
without an invented total; offer downloadAttachment for the original. DOCX html and PDF page
pixels come from the original attachment and are separate from this text extraction limitation.

## Custom document viewers

Optional Attachments accepts onAttachmentClick(file), replacing native opening. file contains
chatId,messageId,variantIndex,index,url,name,mimeType,sizeBytes. Use it to select a document in your
own UI and call the read/page functions. No document-viewer markup is required. openAttachment
remains an explicit native fallback.

## Outgoing files

chooseAttachments() (also attachFiles()) is a user-gesture action: it opens the system file chooser,
prepares selected files with the existing format/size/image-compression rules, and keeps the theme
open. Picking files from disk uses the system chooser; the upload panel/list/modal is yours to
build inside the theme. state.composer has busy, error, items[{id,kind:image|document,name,mimeType,sizeBytes}] and
limits{maxImageCount,maxImageBytes,maxDocumentBytes,imageFormats,documentExtensions}. Items use
stable opaque IDs, never paths or raw file bytes. pendingAttachmentSource(id) provides a scoped
preview src for a pending image. From user handlers call removePendingAttachment(id),
clearPendingAttachments(), or sendMessage(text). Empty text is valid when attachments exist.
sendMessage reuses the normal composer; nothing is uploaded just by selecting files. Render
preparation status and errors from state; actions return request-sent booleans. Pending documents
show metadata until sent, just like the native composer. Selection cancellation or chat changes
during preparation do not add files to another chat.

For Ctrl+V (or the system Paste command), call attachPastedFiles() synchronously from your message
input's paste handler. It returns true when it claims image/document files from that actual user
paste; then preventDefault(). Text-only paste returns false: allow the browser to insert it.
React: onPaste={event=>{if(window.chatter.attachPastedFiles())event.preventDefault();}}.
HTML: input.addEventListener('paste',event=>{if(chatter.attachPastedFiles())event.preventDefault();}).
No event/File argument is needed; the isolated preload captures the original trusted event.
Calls outside dispatch, synthetic events, repeated claims or a busy composer return false. This
does not read the clipboard in the background. Accepts screenshots and files exposed by the OS
as clipboard files (not a copied file-path string). Uses the same preparation, preview, removal
and sending flow as chooseAttachments. Transfer ceiling: 256 files / 50 MiB total per paste;
unreadable/oversized files show preparation errors. No upload occurs until sendMessage.

## Custom attachment dialogs

A theme can create its own dialog, drawer, terminal prompt or inline attachment view using the
same functions and state. No upload-modal component is required. Opening/closing this view is
local theme state; chooseAttachments() only selects files and updates state.composer. Render
pendingAttachmentSource(id) for image previews and metadata for documents. Offer remove/clear
using the existing methods, and show busy/error when offering attachment handling. Closing the
view does not discard pending files; call clearPendingAttachments() explicitly to discard them.
Files are sent only by sendMessage(text), including attachment-only messages with empty text.

Use a dialog/overlay inside the isolated theme DOM; no additional native window is needed. For
a modal, label it, move focus inside, keep Tab within it and restore focus on close. A native
HTML dialog with showModal() supplies focus containment and a top layer inside the theme;
Escape is reserved for that modal instead of shell navigation. Handle close/cancel events to
synchronize local state. For your own div/aside overlay, consume the Escape keydown with
preventDefault() before closing it; otherwise Escape may navigate the whole shell home. Invoke chooseAttachments
directly in a user handler, not after a timeout/effect. Put attachPastedFiles() on the message
input or an editable paste target in your dialog. A plain text file-path string is not a file.
`,
  'confirmations.md': `# Confirmations

## Subscription, fields and decisions

Subscribe with {navigation:true,confirmations:true} to render full confirmations inside your theme.
state.confirmations entries have id/title/summary, ready/revision/busy/customizable, content[],
fields[] and actions[]. While ready is false show loading. Content nodes are
text/code/markdown/json/email with text, diff with before/after, group with children/optional label,
field with fieldId, or action with actionId. Render email text safely; it can contain HTML. Fields
have id/label/type/value/disabled and optional select options. Use
setConfirmationField(card.id,field.id,value) from input events; checkbox values are boolean, other
values string. Actions have id/label/disabled/group(primary/review/permissions/content)/comment.
Render all available actions, keeping remembered permissions visibly distinct. For comment:true show
your own comment input. On user click call
runConfirmationAction(card.id,action.id,card.revision,optionalComment); it runs the exact current
native callback without leaving the theme. Actions with changed revisions or disabled/busy/resolved
requests are rejected. Native fields and custom fields share one state; do not cache old action
revisions. If the latest field update has not yet been acknowledged, wait for the updated card
before enabling its action.

## Fallback

No automatic approval is performed. The native card remains the fallback for themes without
confirmations:true, unsupported projected content, or shell failure. reviewConfirmation(id) is an
optional explicit escape to that native card, not the normal custom approval action. Existing
appearance/layout preview behavior remains available. The starter has separate
ConfirmationContent/ConfirmationActions/Confirmations components as examples; their markup is not
mandatory.
`,
  'runtime.md': `# State, navigation and rendering

## Refresh and recovery

While a draft is edited, its replacement starts in a separate hidden renderer. The current
working UI stays mounted until the replacement commits successfully. An invalid replacement
keeps the previous UI and displays a preview error; fix the draft to try the next revision.
The same unchanged revision does not clear a runtime error or become safe to apply merely
because its files are readable. A successful replacement clears that error.

An isolated renderer crash/hang gets one automatic restart within a 30-second recovery window,
using current host state. Repeated failure returns control to the native interface. Theme-local
React state may reset on restart; host-managed SDK state follows its normal ownership rules.
A rejected background task or event-handler exception after mounting is logged without closing
the entire UI. Catch expected errors and present them in your controls. Root render failures and
startup failures remain fatal. A persistent native notice shows startup/update/crash errors,
offers explicit copy of a bounded diagnostic report and manual retry. It stays available in
the standard interface after a fatal failure; a successful restart clears it. Host console
diagnostics include the failure category and error message. reportReady/reportError are internal runtime signals,
not theme APIs; do not call them yourself.

## Choosing features

The API describes available data and functions, not a checklist of controls to put in every
theme. Choose which capabilities serve the intended design. Message metadata/statistics,
individual message actions, model/context indicators, attachments and voice controls need not
all be visible. A theme may omit a feature, show it on demand, or present it in its own way;
do not fill the interface with controls merely because a field/method exists. This does not
make new APIs available: consult chatter.d.ts for what this desktop version actually exposes.
The starter is an example, not a completeness requirement. Describe intentional omissions in
the theme README when helpful. For a feature you do offer, respect its permissions, availability,
busy/error states and user gestures. Capability ownership is separate: navigation:true requires
working navigation; confirmations:true requires rendering every pending confirmation; notifications:true
requires rendering the full notification queue (docs/notifications.md). Leave ownership flags false
when relying on native handling. See the corresponding guides.

## Subscriptions and state

window.chatter.subscribe(callback, {navigation:true, confirmations:true}) immediately supplies the latest ThemeState, keeps it current and returns an unsubscribe function. Use navigation:true when the theme handles home/conversation routing. Use confirmations:true only when it renders every pending confirmation (see confirmations.md). Use notifications:true only when rendering the full internal notification queue (docs/notifications.md). All options default to false.

Use useChatterState({navigation:true,select:s=>s.view}) in a shell root that owns navigation. Keep useComposer(), useModels(), useMessage(id) and useChatLibrary() in their respective components. Use MessageList from @chatter/ui with the result of useConversation() for automatic virtualization. See examples/chat/Conversation.tsx.

useChatterState(options?) returns the selected value or the full ThemeState when select is omitted. Handle undefined while loading. Treat state as read-only. Keep selectors pure and return a single value or a flat record of existing values. A full subscription updates on every snapshot.
Use useChatterState({navigation:true, confirmations:true}) only when the component needs the full state and owns both capabilities. Options default to false. Hook consumers share one subscription and combine their requests. Changing options or unmounting releases only that consumer's request. Direct chatter.subscribe subscriptions are counted too. Keep a navigation owner mounted across home/conversation routes and claim confirmations only while your theme renders all pending cards.

Read chatter.d.ts for all state fields and function signatures. State includes chats, folders, library operation status, pagination sections, activeChatId, view, search query/loading, locale, dark, palette, localized labels, messages, message-history loading flags, sending, canSend, attachmentCount, composer, models, context, voice, speech, settings, confirmations and notifications. Message history is a loaded window; loadOlderMessages() loads earlier pages.

## Localized labels

state.labels uses the app's current locale (state.locale), including Russian translations when
Russian is selected. Known keys, also enumerated as LabelKey in chatter.d.ts:
${APPEARANCE_LABEL_KEYS.join(', ')}.

These are human-readable labels, not stable command identifiers. Action names such as copy or
regenerate stay technical IDs. A theme can display its own terminal tokens like [copy] and use
labels.copy as an accessible aria-label, or display the localized value directly. Most action IDs
match label keys; activateVariant uses previousVariant/nextVariant for directional controls.
confirmations:true cards carry their own title/field/action labels. Unknown future label keys may
be absent; use a theme-authored fallback. The hook does not translate custom text automatically.

## Navigation

openChat(id) selects a loaded chat. A navigator shell yields to the native conversation; a workspace shell stays visible. showHome() returns to the custom overview. newChat() creates a chat. search(query) uses server search at 3+ characters; state.chats becomes search results. loadMore(folderId) pages a folder (null for unfiled chats). Keep all chats reachable by paging/search or openLibrary(). openSettings(), openLibrary() and openConversation() explicitly open native UI.

Most action methods return whether the request was sent, not whether it completed. Follow state updates. Sending, file selection, message operations and confirmation decisions require an actual user click/key/input event. Read-only document APIs do not. The host rechecks the current chat, variant and permissions.

The theme owns markup, layout, styles and animations. Bundled @chatter/ui components are optional helpers, never a required design. Native interactive/chart/diagram/questionnaire blocks remain code blocks in the isolated Markdown renderer. Untrusted message and tool text must be text or safe Markdown. Only sanitized DOCX preview.html returned by readAttachment is intended for HTML insertion.

Keep input focus, draft text, selection and scroll position across state updates. Respect prefers-reduced-motion. Close custom media selections when chat/message/variant changes. To close your own overlay on Escape, handle keydown and preventDefault; unconsumed Escape navigates home. Ctrl/Cmd+Alt+Backspace always remains host recovery.

The isolated shell has no general network, filesystem, package installation or electronAPI access. Use the bridge for app actions and media. React, react-markdown, remark-gfm and @chatter/ui are bundled; optional graphics/animation packages are listed in effects.md. For host-prepared additional browser libraries and download policy see packages.md. chatter-ui.d.ts describes optional components and callback types.

`,
};

// read_file offsets are 1-based. Keep the tool index in sync with the guide.
export const NATIVE_EFFECT_SECTIONS = (() => {
  const lines = THEME_GUIDES['native-effects.md'].split('\n');
  const sections: Record<string, { offset: number; limit: number }> = {};
  for (const [topic, heading] of Object.entries({
    useFrame: 'Drawing with effects.tsx',
    SpatialObject: 'SpatialObject',
    useBehavior: 'Autonomous actions and reactions',
    useSpace: 'Local coordinates, paths and collision shapes',
    travelBetween: 'From one map to another',
    createCrowd: 'Crowd navigation',
    world: 'Public objects across themes and widgets',
    transitions: 'Transitions between anchors',
    createPhysics: 'Rigid bodies, contacts and suspended loads',
    createNetwork: 'Flexible links, ropes and nets',
  })) {
    const start = lines.findIndex(line => line.replace(/^#+ /, '') === heading);
    if (start < 0) continue;
    let end = start + 1;
    while (end < lines.length && !/^#{1,3} /.test(lines[end])) end++;
    sections[topic] = { offset: start + 1, limit: end - start };
  }
  return sections;
})();

export const THEME_SETTINGS_EXAMPLES=THEME_SETTINGS_RESOURCE_EXAMPLES;
export const THEME_CHAT_SDK_EXAMPLES=THEME_CHAT_EXAMPLES;
