# chatter desktop-app

[English](README.md) | [Русский](README_RU.md)

Electron + React + Vite desktop client for Chatter.

## Quick Start

Use Node.js 24 and npm, as in the desktop release workflow.

```bash
npm install
npm run dev
```

```bash
npm run build
```

## Windows x64 packaging

Run these commands from `desktop-app` on Windows x64 with Node.js 24. Repeat the dependency installs after changing Node versions so the SQLite binding matches the bundled Node runtime.

```powershell
npm --prefix ../backend-api ci --include=dev --include=optional
npm --prefix ../admin-panel ci --include=dev --include=optional
npm ci --include=dev --include=optional
npm run build:win -- --publish never
```

The first build needs internet access. Both the installer and the ZIP in `release` include the static admin panel inside `app.asar` and Node.js, the backend and Qdrant in `resources/local-backend`. Local mode works without Docker or chatter-manager. For an unpacked test build, run `npm run build:local` and open `release/local-pilot/win-unpacked/Chatter.exe`.

For GitHub Releases, publish the installer, its `.blockmap` and `latest.yml` from the same build. Local data and the encrypted key stay in `userData/backend`. Optional D3 Edge and E5 Small downloads stay in `userData/local-models`. After a test update, verify chat history, model assignments and memory search results across a restart.

## Server Connection and Content Security Policy

The Desktop server-access key, account JWT, and Content Security Policy (CSP) solve different problems:

- The server-access key proves that this Desktop installation may use a particular self-hosted Chatter server.
- The account JWT authenticates the user after login.
- CSP limits what the Electron renderer is technically allowed to load or contact if renderer content is compromised.

The pairing flow is owned by the Electron main process, not by an unrestricted renderer request:

1. The renderer parses the `chatter://` link and sends the server URL and access key through the narrow preload API.
2. The main process accepts only HTTP(S) URLs without embedded credentials, query strings, or fragments.
3. The main process validates the access key through `/api/v1/server-access/validate` with a 15-second timeout.
4. Only the canonical server origin is persisted in Electron's `userData/trusted-server.json`. The access key is not written to that file.
5. The window reloads once when the trusted origin changes. The next main document receives a CSP that allows HTTP and WebSocket traffic only to that origin.

On upgrade, an existing renderer-side connection is validated once and migrated automatically. Clearing or changing the server clears the trusted main-process origin and reloads the renderer.

The packaged CSP permits:

- bundled scripts and styles;
- inline styles required by the current React UI, but not inline scripts or `eval`;
- API, media, images, and WebSocket traffic from the selected Chatter server;
- the fixed Google Fonts hosts and the fixed Carto, ArcGIS, and OpenStreetMap tile hosts;
- local `data:`/`blob:` images, media, fonts, and workers where required.

Frames, plugins/objects, arbitrary base URLs, arbitrary form targets, third-party scripts, and arbitrary network origins are denied. Development-only Vite and localhost sources are added only when the application is not packaged.

Relevant files:

- `src/main/main.ts` — URL normalization, server-key validation, trusted-origin persistence, and CSP header generation.
- `src/main/preload.ts` — narrow `authorizeServer` and `clearTrustedServer` IPC bridge.
- `src/renderer/lib/api.ts` — pairing-link parsing and renderer connection persistence.
- `src/renderer/lib/auth.tsx` — automatic migration of connections created before the CSP implementation.

If an embedded browser is added later, it must use a separate `WebContentsView` and a separate Electron session/partition. Do not render arbitrary websites inside the Chatter renderer or relax the Chatter CSP for them.

## Voice, Whisper, Wake Word

The voice scenario in the desktop app mainly lives in the Electron main process and in the `ChatPage` renderer page.

### Manual Voice Transcription

- The renderer records audio from the microphone via `MediaRecorder` and sends the audio buffer to the main process via the `transcribe-audio` IPC.
- The main process saves the browser audio as a temporary `.webm`, converts it to mono WAV 16 kHz via `fluent-ffmpeg`, and then launches the local `whisper.exe`.
- Whisper resources are expected in `models/` in dev mode and in `resources/models/` in a packaged build:
  - `whisper.exe`
  - `ggml-small.bin`
  - required whisper/ggml DLLs
- The "Voice" settings page lets the user select `auto` (default) or a specific recognition language. A fixed language avoids auto-detection overhead and is recommended for short phrases.
- `ffmpeg-static` must be unpacked from `app.asar`; `package.json` uses `asarUnpack` for this on `node_modules/ffmpeg-static/**/*`.

### Wake Word

Wake word is processed without Python, via `onnxruntime-node` in the Electron main process:

- ONNX runtime: `src/main/wakeword.ts`
- Renderer audio stream: `src/renderer/lib/wakeWordAudio.ts`
- ONNX resources: `wakeword/models/*.onnx`

The renderer maintains a microphone stream via the Web Audio API, resamples via `AudioContext({ sampleRate: 16000 })`, slices PCM into chunks of 1280 samples (80 ms), and sends them to the main process via the `wakeword-audio-chunk` IPC.

The main process replicates the openWakeWord pipeline:

1. `melspectrogram.onnx`
2. `embedding_model.onnx`
3. wake-word models (`alexa`, `hey_jarvis`, `hey_mycroft`, `hey_rhasspy`, `timer`, `weather`)
4. `silero_vad.onnx` for the VAD filter

On detection, the main process builds a payload:

```json
{"type":"wakeword","name":"...","score":0.9,"ts":1710000000}
```

And sends events:

- `wakeword:detected` to the renderer
- `pixel-avatar:state` with `state: "listening"`

After that, the renderer starts `createSpeechRecorder()`, records the user's phrase after the wake word, sends it to `transcribe-audio`, and sends the recognized text to the chat.

### Packaging Notes

`npm run build:win` must include:

- `models/` as `resources/models`
- `wakeword/` as `resources/wakeword`

`onnxruntime-node` must be unpacked from `app.asar`; this is configured via `asarUnpack` in `package.json`.

Legacy Vosk files are not used by wake-word detection and are explicitly excluded from packaged builds. Wake words use the ONNX resources from `wakeword/models/`.

## TTS (Text-to-Speech)

Bot message voiceover — three models, unified state, smooth transitions.

### Models

| Model | Engine | Voices |
|---|---|---|
| **Kitten Nano** (default) | Local ONNX model bundled with Chatter | 4 Russian and 10 English voices. Sergei is selected by default. |
| **Piper** (Windows) | Optional local download in Settings → Voice | Ruslan and Irina (Russian), HFC Male and HFC Female (English) |
| **Built-in (Chromium)** | `window.speechSynthesis` — Windows system voices | All OS voices |
| **Cartesia (cloud)** | Backend proxy → Cartesia.ai API → MP3 → Web Audio API | All available provider voices, with language and voice-character filters |

### Architecture

```
Renderer (tts.ts)          Main (main.ts)          FileSystem / Server
─────────────────          ──────────────          ────────────────────
ttsSpeak(msgId, text, audio)
  │
  ├─ Local? ──► IPC tts:local-pull ──► Kitten, Piper or Chimera
  │             ◄── PCM audio blocks
  │
  ├─ Cartesia? ► audio.url exists? ──► GET /api/v1/audio/xxx.mp3 ──► playBuffer()
  │              no? ──► POST /api/v1/tts/generate ──► server → Cartesia API
  │                      ◄── { audio_url } ──► GET /api/v1/audio/xxx.mp3 ──► playBuffer()
  │                      (audio is bound to the message, replay — without generation)
  │
  ├─ Builtin? ► SpeechSynthesisUtterance (Chromium API, 0 IPC)
  │
  ▼
AudioManager (Web Audio API)
  Source ► GainNode (fade-in/out) ► Destination
```

### Key Files

- `lib/tts.ts` — unified TTS service: models, voices, state subscriptions, `generationTicket` for cancellation
- `lib/audioManager.ts` — Web Audio API player: `playBuffer()` with 40ms fade-in / 15ms fade-out before end of buffer, `stopWithFade()` 150ms
- `components/ChatMessageItem.tsx` renders `MessageSpeechActions` for each message.
- `SettingsModal.tsx` — "Voice" tab: recognition language, synthesis model, voice, volume, preview

### Playback Control

- **Unified state** — `ttsSubscribe(fn)` → only one message plays at a time
- **Generation ticket** — `ttsStop()` invalidates in-flight IPC requests, buffer is discarded
- **Settings** — model + voice + volume (0–1) in `localStorage` (`chatter_tts_settings`)

### Local voice models

The desktop build downloads and verifies Kitten Nano alongside GigaAM. The default voices work offline on first launch.

On Windows, open Settings → Voice, select Piper and download its runtime and four voices (275 MB). Chatter stores the package in the user profile under `speech-models`. If Piper was already selected before the update, Kitten Nano reads aloud until the download finishes. The saved Piper voice then resumes automatically.

## Architecture

```
src/
├── main/              # Electron main process
├── preload/           # Preload scripts
└── renderer/          # React app (Vite)
    ├── main.tsx       # Entry point
    ├── App.tsx        # Auth guard
    ├── global.scss    # CSS variables
    ├── pages/
    │   ├── AuthPage   # Login/register
    │   └── ChatPage   # Main screen
    ├── components/
    │   ├── PixelAvatar/   # Pixel avatar (canvas)
    │   ├── ToolsPanel     # Right tools panel
    │   ├── FloatingWidget # Wrapper for floating/fullscreen modes
    │   ├── NotebookTool   # Notebook widget
    │   ├── TasksTool      # Tasks viewer
    │   ├── MapTool        # Map (Leaflet + react-leaflet)
    │   ├── DocumentsTool  # Chat documents (attachments)
    │   ├── GalleryTool    # Photo gallery from chat
    │   ├── RadioGroup     # Reusable radio selector
    │   ├── SettingsModal  # Settings (account, linked accounts, prompt, voice, limits, app, macros, servers, runbooks, smart home)
    │   ├── MacroSettings  # Macro management (CRUD + AI explain/describe)
    │   ├── ServerSettings # DevOps SSH server management (CRUD + policies + runbook attachment)
    │   ├── RunbookSettings # DevOps runbook management (CRUD + AI extraction/review)
    │   ├── SmartHomeSettings # Smart home management (Yandex token, device sync)
    │   ├── Select         # Universal select component
    │   ├── PromptSelector # Prompt selector
    │   ├── MarkdownRenderer
    │   ├── AttachModal
    │   └── LinkTelegramModal
    └── lib/
        ├── api.ts         # API + WebSocket streaming (SSE fallback)
        ├── auth.tsx       # Auth context + WS lifecycle
        ├── tts.ts         # TTS service (Kitten + Piper + Chimera + Chromium SpeechSynthesis + Cartesia)
        ├── audioManager.ts # Web Audio API player with fade-in/out
        └── tools.ts       # Tools panel state + desktop_action router
```

### Lazy loading dialogs and panels

Use [lazyView](src/renderer/components/LazyView.tsx) for heavy dialogs, settings sections and tools. Declare the wrapper at module scope so preloading and opening share one request and cache.

```tsx
import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { lazyView, preloadOnIntent } from '../components/LazyView';

const ForgotPasswordModal = lazyView(() =>
  import('../components/ForgotPasswordModal').then(m => m.ForgotPasswordModal)
);

function ResetPassword({ label }: { label: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" {...preloadOnIntent(ForgotPasswordModal.preload)} onClick={() => setOpen(true)}>
      {label}
    </button>
    <AnimatePresence>
      {open && <ForgotPasswordModal key="reset" onClose={() => setOpen(false)} />}
    </AnimatePresence>
  </>;
}
```

- `preloadOnIntent` starts the import on focus or after 100 ms of hover. Leaving earlier cancels the timer.
- Mount the component conditionally inside `AnimatePresence`. Passing `open={false}` alone still starts the import on mount.
- Slow imports show a loading indicator and failed imports offer a retry. With `onClose` or `onCancel`, the indicator appears in a dismissible overlay. Otherwise it stays inline.
- For backdrop and dialog animations, use `backdropVariants` and `modalVariants` from [dialog-motion](src/renderer/lib/dialog-motion.ts). Set `initial="hidden" animate="visible" exit="exit"` on the corresponding `motion.div`.

## Layout

```
┌─────────────────────────────────────────────────┐
│  Sidebar (260px)  │  Main chat  │  ToolsPanel   │
│  chats/burger     │  [top bar]  │  tools        │
│  collapsed: 65px  │  messages   │  collapsed:65 │
│                   │             │  default: 65  │
└─────────────────────────────────────────────────┘
```

Top bar — a compact strip above `.messages` with a model selector (only appears if the server has `MODELS_MANUAL` set). The model is stored on the server (`preferred_model`), synced between desktop and Telegram.

In the dropdown next to models that support vision, a `[Vision]` badge is displayed (in green). Badges are implemented through a generic mechanism in `Select` — the `badge?: { text, color?, icon? }` field on `SelectOption`. Colors are limited: `success | error | info | warning`, each taken from a CSS variable (`--color-success`, etc.). If `icon` is not provided — `[text]` is rendered.

Both sidebars work identically: `motion.aside` with width animation, always in the DOM. Collapsing does not reset internal state.

## Linked Accounts

The Settings modal has a dedicated **Linked accounts** tab. Telegram is currently the only external identity exposed by the UI.

The backend model is one canonical account with multiple login identities:

```text
canonical account
├── password identity (Desktop login)
└── Telegram identity (Telegram user ID)
```

The Desktop client never treats the Telegram ID as a second data owner. Chats, images, prompts, settings, limits, counters, and memory belong to the canonical backend account and are shared by every attached identity.

### Linking flow

1. The user opens Settings → Linked accounts → Telegram.
2. Desktop requests a six-digit one-time code. The code is valid for 10 minutes.
3. The user sends `/link` to the Telegram bot and enters the code.
4. The backend merges the existing Desktop and Telegram accounts into one canonical account.
5. Desktop refreshes `/api/v1/auth/me` and `/api/v1/link/status`, then reconnects WebSocket under the resolved account.

The modal warns about the merge before showing the code. Existing data from both sides is preserved; Desktop personal settings take priority where the backend has to resolve a settings conflict.

### Unlinking flow

Unlinking is available only when the account has both Telegram and password login identities. The confirmation modal asks which side keeps the shared data:

- **Desktop keeps data:** the password identity remains on the current data account; Telegram is moved to a new empty account.
- **Telegram keeps data:** Telegram remains on the current data account; the password identity is moved to a new empty Desktop account.

The operation does not delete or split individual chats, images, prompts, settings, files, counters, or vector memory. All existing data stays together on the selected side.

The backend revokes pre-split JWTs and returns fresh Desktop access/refresh tokens. Desktop stores them, updates the cached user, reloads account-dependent state, and reconnects WebSocket. If Telegram was selected as data owner, the Desktop client therefore continues in the newly created empty Desktop account.

The Telegram bot exposes the same split through `/unlink`: it asks which side keeps the data and calls the backend with the same `data_owner` value.

Relevant client code:

- `src/renderer/components/SettingsModal.tsx` — linked-account card, owner selection, token/user replacement, WebSocket reconnect.
- `src/renderer/components/LinkTelegramModal.tsx` — code generation, countdown, polling, and merge warning.
- `src/renderer/lib/api.ts` — `/api/v1/link/status`, `/generate`, and `/unlink` API types and calls.
- `src/renderer/assets/integrations/telegram.webp` — bundled Telegram integration icon.

## Tools Panel (ToolsPanel)

Right sidebar. Collapsed by default (65px) — only a wrench icon is visible.

### Layout Modes

Each tool can be in one of three states (`LayoutMode`):

| Mode | Description |
|---|---|
| `sidebar` | Rendered in the right column (flex), shifts the main chat. Default. |
| `fullscreen` | Rendered over the entire interface (`position: fixed, inset: 0, z-index: 100`). |
| `floating` | Free-floating window over the chat (`position: fixed, z-index: 50`). Draggable by the header via `@dnd-kit/core` + `restrictToWindowEdges`. |

**Controls:**
- In sidebar mode, buttons appear next to the tool title (floating / fullscreen)
- In floating/fullscreen mode, the window header has buttons: "to sidebar", "fullscreen"/"floating", "close"
- If a tool is in floating/fullscreen — it is hidden from the sidebar tools list
- Clicking the wrench icon returns from floating/fullscreen to sidebar

**Architecture:**
- Layout state is stored in `lib/tools.ts` — `getToolLayout()` / `setToolLayout()` / `subscribeToolLayout()`
- `FloatingWidget` component — wrapper with `useDraggable` for floating mode
- `DndContext` + `restrictToWindowEdges` at the `ToolsPanel` level
- Floating window coordinates are updated in `onDragEnd` via `delta.x/y`

**Header:** back (fade) | title (fade) | tools icon (always visible)

**Inside:** tools list → specific tool (AnimatePresence slide).

**Tool registry:** array in `buildTools()` inside ToolsPanel.tsx. To add a new one — add an entry to the array + a component.

### Multi-Window

Tools are stored in an `openTools[]` array (not a single `activeToolId`). Multiple tools can be open simultaneously — each in its own floating/fullscreen window. The sidebar displays the first tool in sidebar mode.

Management: `openTool(id)` / `closeTool(id)` from `lib/tools.ts`.

## Notebook (NotebookTool)

Two states:
- **List** — all notes + "Create" button + search
- **Editor** — create/edit a single note (title + textarea + save)

API: `GET/POST/DELETE /api/v1/notes`. Update = delete + create (no PUT on the backend).

## Tasks (TasksTool)

Read-only task viewer with status filters (pending/done/all). Each card shows status, type (`message`, `smart_home`, `ai_instruction`), date, payload preview, recurrence badge. Delete button (appears on hover).

API: `GET /api/v1/tasks?status=&limit=`, `DELETE /api/v1/tasks/:id`.

The bot can open tasks via `desktop_action` with `action: open_widget, target: tasks`.

### Scheduler task_result (server push)

The scheduler pushes completed tasks over WebSocket as `{ type: 'task_result', chat_id, text, is_new_chat }`. `lib/use-chat-stream-recovery.ts` handles the event.

- If the chat is open — messages are reloaded from the DB
- If a different chat — the unread badge is incremented via the `useUnreadChats` hook
- On `is_new_chat: true` — the chat list in the sidebar is refreshed

### useUnreadChats hook

`lib/useUnreadChats.ts` — reusable hook for tracking unread messages per chat:
- `incrementUnread(chatId)` — add an unread
- `markAsRead(chatId)` — clear on chat open
- `getUnread(chatId)` — get the counter
- `totalUnread` — total unread

The badge (`.unreadBadge`) is rendered in the sidebar next to the chat name.

## Map (MapTool)

Leaflet map with three layers (light/satellite/standard), controlled via a custom `RadioGroup` component. Layer selection is saved in `localStorage`.

**Features:**
- Bot shows places on the map (`map_control` → `show_place`) via Nominatim geocoding
- Bot draws routes (`draw_route`) via OSRM — blue polyline
- Bot searches public transit routes (`find_transit_route`) via Overpass API — green polyline + orange stop markers
- Bot searches nearby establishments and objects (`search_nearby`) via Overpass API — purple POI markers (restaurants, pharmacies, shops, etc.)
- SSE event `map_update` delivers data to the client (four action types: `show_place`, `draw_route`, `transit_route`, `poi_search`)
- User places custom pins (pin placement mode) — saved on the backend (encrypted coordinates)
- Drag & drop to move pins
- Bot can read user pins via the `get_map_pins` tool
- `ResizeHandler` calls `invalidateSize()` on layout change (sidebar ↔ floating)

**`map_update` payload types:**

| Action | Fields | Rendering |
|---|---|---|
| `show_place` | `lat, lng, label` | Single marker + `flyTo` |
| `draw_route` | `from, to, route` | Two markers + blue Polyline + `fitBounds` |
| `transit_route` | `routeName, path, stops` | Green Polyline (segment between pickup/dropoff) + orange stop markers + `fitBounds` |
| `poi_search` | `places[], query` | Purple POI markers (name, address, hours) + `flyTo` the first |

**Pins API:** `GET/POST/PUT/DELETE /api/v1/map-pins[/:id]`. Coordinates are encrypted on the backend via `MAP_PINS_ENCRYPTION_KEY`.

## Activity and terminals

Open a command in the chat to see its compact read-only output. Click the log to pin that action in Activity. Auto follows the focused chat, Chat follows one conversation, and Action stays on a particular tool call, including a subagent command. Scrolling up pauses automatic scrolling inside a log.

`CommandOutput` subscribes to live output by ID. After a reload it requests saved output for the specific chat, reply and output ID on demand. Only the executing account can fetch it. History can contain a shortened result. Keep display-only metadata out of model context.

The workspace picker also offers an interactive Terminal. It shares `TerminalSurface` with Activity and loads xterm only after the user picks a target. Local sessions use Electron's main process and node-pty. SSH sessions use the authenticated desktop socket and a saved server ID. Closing a pane ends the session. Moving it keeps the session alive. Agent commands still use the existing confirmation flows.

## Browser (BrowserTool)

Each tab has a Chromium `WebContentsView`. The browser, a workspace pane or Activity can present a tab in one place at a time. A lock marks a tab displayed elsewhere. Closing its workspace pane returns the tab to the browser. The browser and YouTube Music have separate instances.

**User features:**
- Address/search field, back, forward, and reload controls.
- Persistent sign-in session in the local `persist:chatter-browser` partition.
- The user can open a page manually and ask the assistant to read or operate it.
- Separate Settings toggles control confirmations for opening URLs, clicking, and filling fields. A click or fill can be allowed for the current origin until Chatter closes.
- Every file download is intercepted and waits for an approval card. Unapproved temporary downloads expire after five minutes.

**Model control:**
- `desktop_action` can open a tool with `value.layout`: `sidebar`, `fullscreen`, `floating`, or `external`; `value.maximize: true` maximizes an external window. Omitting the layout preserves the current one.
- `browser_control` supports `list_tabs`, `new_tab`, `switch_tab`, `close_tab`, `open`, `read`, `back`, `forward`, `reload`, `scroll`, `click`, and `fill` through renderer → main-process IPC.
- All tabs belong to the same Browser tool. Each agent run has its own selection. Check `list_tabs` for owned and busy tabs. Use `new_tab` for checks and pass `tab_id` on subsequent actions to leave the user's selection alone. An unseen page starts at 1280 × 800 and fits its panel when shown. Only an explicit `viewport` fixes the size for layout tests.
- To open a link for the user, call `open` with the URL. To show an existing tab, use `switch_tab` with `tab_id` and `shared_preview: true`. Both use the normal Browser tool. Activity can borrow a tab until the user selects it in Browser. Closing the panel keeps the page alive. Only provide `placement` with `shared_preview: true` on `new_tab` or `switch_tab` for an explicitly requested split or external window. Check `visible` and reuse the returned tab if the area is unavailable.
- Select a tab to bring it back from Activity or a split without reloading. Hidden tabs support reads and screenshots. A page already shown by `browser_control` needs no further `desktop_action.open_widget`.
- In development, Electron resolves `localhost:5173` to Vite on IPv4 to keep its storage origin stable. Start project previews on a different free loopback port and use the exact URL served by the project.
- Reads return structured visible text and interactive elements with temporary refs. `viewport`, `delta`, and `full` modes avoid repeatedly sending the whole document.
- When structured interaction fails, `browser_control(action="screenshot")` captures the full visible browser viewport as PNG. Vision-capable current models receive the pixels directly through the existing image channel, and their tool schema has no `question` parameter. Other models receive a `question` parameter for the configured vision helper's analysis.
- `click_coordinates` accepts that `snapshot_id` and normalized `x`/`y` in 0..1. It uses the existing click confirmations and site permissions. Snapshots are single-use and become stale after navigation, scrolling, resizing, zoom changes, or five minutes.
- `click_coordinates_batch` accepts one `snapshot_id` and 1–20 normalized `points: [{x,y}, …]`. It confirms the whole batch once, clicks sequentially using the shared visible cursor, and consumes the screenshot once for the batch. Before each press and after each click it checks document/URL, scroll, viewport size and zoom. On changes, cancellation, an error, or the 45-second execution limit it stops and returns `status: stopped`, `completed`, `total` and `reason`; it never retries remaining points automatically. DOM-only changes do not stop the batch.
- Coordinate clicks use native pointer movement and input at the requested point without looking up or checking an HTML element. DOM updates, hover effects, and overlays do not cancel or retarget the click; document and viewport checks still apply.
- Main-frame and iframe content is parsed in isolated JavaScript worlds. Cross-origin OOPIF frames use their own CDP session; isolation ensures that the parser does not affect page state.
- Clicks use the latest element ref and verify that the target and origin have not changed. Input is performed through trusted input events.

**Security and storage:**
- The browser uses `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, and denies site permission requests by default.
- Cookies, localStorage, IndexedDB, and the browsing session stay in the local Electron profile. Browser-cookie encryption is enabled in development and packaged builds. Page reads send extracted content to the backend/model, not the cookie jar or site storage.
- Password and other sensitive fields are excluded from reads and cannot be filled by the model. Ordinary text fields may be visible to it.
- Only `http:` and `https:` navigation is accepted. New-window requests are kept inside the embedded browser.

**Key files:**

| File | Role |
|---|---|
| `src/main/browser.ts` | WebContentsView lifecycle, navigation, DOM/frame parsing, input, permissions, and downloads |
| `src/main/cursor-input.ts` | Programmatic mouse input and scrolling |
| `src/renderer/components/BrowserTool.tsx` | Browser toolbar and viewport inside ToolsPanel |
| `src/renderer/components/BrowserSettings.tsx` | Per-account confirmation settings |
| `src/renderer/lib/api.ts` | WebSocket IPC bridge for remote browser actions |

## Documents (DocumentsTool)

A right-panel tool for viewing and managing attached documents in a chat. A mirror of the photo "Gallery".

### Attaching Files

- The paperclip button to the left of the input field opens a unified `AttachModal` for photos and documents.
- Drag-and-drop or file selection via dialog.
- Photos: PNG, JPEG, WebP (up to 20 MB). Quantity limit depends on the plan.
- Documents: txt, md, json, csv, log, xml, yaml, ini, toml, code (py, js, ts, go, rs, java, c, cpp, cs, php, sh, sql, html, css, etc.), **docx**, **pdf**, rtf (up to 5 MB).
- Photo previews and document list are displayed above the input field.
- On send, files are transmitted to the server as base64; the server parses the text and saves the file.

### DocumentsTool (ToolsPanel)

`DocumentsTool.tsx` — list of all documents in the current chat:
- Loaded via `GET /api/v1/chats/:chatId/attachments`.
- Each item: file icon, name, size, date.
- Download button (via `resolveImageUrl(item.url)` for auth-token).
- Delete button with confirmation → `DELETE /api/v1/chats/:chatId/messages/:messageId/attachments/:filename`.

### Display in Messages

- User messages with attachments show a file list with icon, name, size, and download button.
- Download uses `resolveImageUrl(att.url)` to inject the JWT token.

### Token Limit Settings

"Limits" tab in SettingsModal — chat context and document token limit sliders:
- `0` = Auto (90% of `max_context_tokens`).
- Manual input from 1000 to `max_context_tokens` tokens.
- Saved via `PUT /api/v1/user/attachment-tokens-limit`.

### Key Files

| File | Role |
|---|---|
| `components/DocumentsTool.tsx` | ToolsPanel component: document list, delete, download |
| `components/AttachModal.tsx` | Unified photo + document attachment modal: drag-drop, preview, validation |
| `components/ChatComposer.tsx` | Paperclip button, drop target and pending attachment previews |
| `lib/use-chat-attachments.ts` | Per-chat attachment drafts, paste, drop, picker and shell previews |
| `lib/use-chat-send.ts` | Optimistic message and submission of prepared attachments |
| `components/ChatMessageItem.tsx` | Attachments in sent messages |
| `components/AttachmentViewerModal.tsx` | Lazy document preview |
| `components/SettingsModal.tsx` | Document token limit slider |
| `lib/api.ts` | Types `MessageAttachment`, `ChatAttachmentItem`, `AttachmentTokenLimit` + API functions |

## RadioGroup

Reusable component (`components/RadioGroup.tsx`) — a trigger button that expands a list of radio buttons on click. Styling is identical to other map controls (`#e8f0fe` / `#1a73e8`, 30x30px, `border-radius: 8px`). Accepts `options`, `value`, `onChange`, optionally `icon`.

## Desktop Action (bot → UI)

The bot can control the interface via the `desktop_action` tool. Same pattern as `set_display_state`:

1. Backend receives `is_desktop: true` in the body → adds the `desktop_action` tool to the AI
2. AI calls the tool → backend sends a WS `desktop_action` (or SSE fallback)
3. `useChatDesktopActions` routes `desktop_action` and `chat_desktop_action` through the same handler. `useChatConfirmations` tracks pending reviews and forwards tool events to `handleDesktopAction()` in `lib/tools.ts`.

**Actions:**

| Action | Description |
|---|---|
| `open_widget` | Open a widget (target: `notebook`, `tasks`) |
| `close_widget` | Close a widget |
| `set_widget_data` | Pass data to a widget (e.g. draft text) |
| `open_note` | Open a specific note by ID (value: `{ note_id }`) |
| `read_widget_state` | Read the current widget state |
| `toggle_panel` | Open/close the tools panel |
| `execute_macro` | Execute a macro — commands arrive in `value.commands` from the SSE payload. If `target === '__explore_fs__'` — directory read via `readDirectory` IPC |
| `suggest_macro` | Shows a Save/Reject card in `ChatMessageFeed` |
| `devops_confirmation` | SSH command confirmation — card with "Allow"/"Always allow"/"? Check"/"Reject" buttons |
| `pc_command_confirmation` | `execute_pc_command` review. `ChatConfirmations/commands.tsx` builds the card for ordinary and regenerated replies. |
| `file_action_confirmation` | `read_file` (when `file_read_enabled=false`) or `write_file` (always) confirmation. Card shows path, mode (overwrite/append), size, and content preview. "Write"/"Read" and "Reject" buttons. TG bot renders via inline buttons `fileconfirm:allow`/`fileconfirm:reject`. |
| `edit_file_lines_confirmation` | `edit_file_lines` (always) confirmation. Card shows path, line range, and a **diff preview**: red "Removed" block (old lines) + green "Added" block (new lines). TG bot renders a similar diff via inline buttons `fileconfirm:allow`/`fileconfirm:reject`. |
| `email_confirmation` | `send_email` confirmation — card with From, To, Subject, and Body preview (via MarkdownRenderer). "Send" / "Reject" buttons. Deduplication by `confirmation_id`. |
| `suggest_devops_runbook` | Runbook suggestion — card with "Save"/"Check"/"Reject" buttons |
| `suggest_chat_link` | Inline card suggesting to open a found chat (value: `{ chat_id, title }`). Rendered like `suggest_macro` — stays until user clicks "Open chat" or "Reject". Emitted automatically for the best `search_chat_history` result so the user can jump to the found conversation. |

Reject UX: desktop confirmation cards use a shared `RejectWithComment`; clicking reject opens a short textarea. The comment is sent as `rejection_comment`, and the backend returns it to the AI as `user_comment` in the rejected tool result.

## Macros

User-defined sets of console commands that the AI can run on the desktop. Stored on the server (SQLite), not in localStorage.

### Components

- **MacroSettings** (`components/MacroSettings.tsx`) — macro management UI in the "Macros" settings tab
  - Macro list with checkboxes (enabled, pinned)
  - Buttons: edit, execute, AI-explain, AI-describe, delete
  - Create/edit form: title, description, commands (dynamic list), enabled/pinned checkboxes
  - AI assistants: explain (what the commands do) and describe (suggest title/description) via `/api/v1/macro/explain` and `/api/v1/macro/describe`
- `ChatMessageFeed` renders the pending macro suggestions from `useChatDesktopActions`. Several suggestions can be open at once.
  - "Save" button → POST `/api/v1/macros`
  - "Reject" button → removes from array

### IPC Handlers

| IPC | Description |
|---|---|
| `execute-commands` | Sequentially executes an array of commands via `child_process.exec` (30s timeout, 1MB buffer). Blocks dangerous commands (`rm -rf /`, `format`, `shutdown`, etc.). Returns combined stdout/stderr. Logs batch/cmd start/done/error for diagnosing hung commands. On Windows, commands are wrapped in PowerShell with UTF-8 I/O for correct Cyrillic (see below). |
| `read-directory` | Read directory contents (read-only). Returns `{ name, isDirectory, size, modifiedAt }[]`. |
| `read-file` | Native file reading via `fs.createReadStream` + `readline` (UTF-8, with pagination). Parameters: `{ file_path, start_line?, max_lines?, line_numbers? }`. Returns `{ content, start_line, read_lines, total_lines, encoding, line_numbers }`. With `line_numbers=true`, each line has a `     N\t` prefix (`cat -n` format). Does not load the entire file into memory — line-by-line reading. **For `.docx`** uses `mammoth.extractRawText()` — extracts plain text, then applies the same pagination. |
| `write-file` | Native file writing via `fs.promises.writeFile`/`appendFile` (UTF-8). Parameters: `{ file_path, content, mode? }`. Creates parent directories if missing. Returns `{ ok, bytes_written, mode }`. **For `.docx`** generates a valid Word document via the `docx` package (each text line = paragraph). `append` mode for `.docx` is forbidden — returns an error. |
| `edit-file-lines` | Surgical line replacement via `Array.splice`. Parameters: `{ file_path, start_line, end_line, new_content }`. Reads file → splits into lines → cuts `start_line..end_line` → inserts `new_content` → writes back. Supports insert without removal (`end_line = start_line - 1`) and deletion (`new_content = ""`). Returns `{ ok, lines_removed, lines_added, total_lines_before, total_lines_after }`. Does not support `.docx`. |
| `capture-screen` | Capture screenshots of all monitors via `desktopCapturer.getSources()`. Returns `{ displays: [{ display_id, name, bounds, screenshot_base64 }] }`. Used by the `capture_screen` tool for visual control. |
| `visual-click` | Mouse click at normalized coordinates (0.0–1.0). Uses `@nut-tree-fork/nut-js` to move the cursor and click. Converts normalized coordinates to global via `display.bounds`. Supports multi-monitor (including monitors with negative coordinates). |

**Background mode for execute-commands:** `electronAPI.executeCommands(commands, { background: true })` is used by the `execute_pc_command` tool for GUI/open commands where stdout is not needed. In this mode, the main process launches a detached process via `spawn(..., { shell: true, stdio: 'ignore', windowsHide: true })` and `child.unref()`, then immediately returns `[background] launched: ...`. Regular commands still use `exec()` and wait for stdout/stderr.

### Windows Command Encoding (fix for garbled output)

`execute-commands` on Windows wraps each command in a PowerShell wrapper with UTF-8 I/O so Cyrillic in stdout doesn't turn into garbage (`�ਢ��`).

**Problem:** `child_process.exec` on Windows runs `cmd.exe /d /s /c "..."`. Cmd receives arguments in the system ANSI code page (cp1251 in the Russian locale) **before** executing `chcp`, so `chcp 65001 && echo Привет` doesn't help — by the time the code page switches, the command is already corrupted.

**Solution — double Base64** (`src/main/main.ts`, `execute-commands` handler):

1. The original command is encoded to Base64 (UTF-16LE for .NET): `Buffer.from(cmd, 'utf16le').toString('base64')`.
2. A PowerShell script decodes it via `[Text.Encoding]::Unicode.GetString(...)` and executes it through `cmd.exe /c $decCmd` — this preserves cmd semantics (`&&`, `|`, `>`, `echo`, `ver`, builtin commands).
3. UTF-8 is forced in PS: `$OutputEncoding` and `[Console]::OutputEncoding`.
4. The entire PS script is packed into a second Base64 (UTF-16LE) and passed via `powershell -NoProfile -EncodedCommand`.

On Linux/macOS the wrapper is not applied — `execCmd = cmd` as-is.

### Visual Control (remote control via screenshots)

Allows the AI to control the user's mouse via Telegram. Two tools work together:

**Pipeline:**
```
AI: capture_screen({ purpose: "Find the Save button" })
  → Backend: sendIpcToDesktop('capture_screen') → desktopCapturer
  → Backend: sharp (compress to 1280px, JPEG) → save to chat
  → Backend: runCompletion('vision-pro') with screenshot + purpose
  → Vision model returns coordinates (0.0–1.0)
  → AI gets a text response (no image in context)

AI: execute_visual_click({ display_id, x: 0.63, y: 0.42 })
  → Backend: fresh screenshot → sharp draws a red crosshair (SVG composite)
  → SSE → TG: photo with crosshair + "Click" / "Reject" buttons
  → User confirms → sendIpcToDesktop('visual_click')
  → Desktop: nut.js mouse.setPosition() + leftClick/rightClick
```

**Security:**
- Every click requires confirmation (HitL) — 60 second TTL
- One click per confirmation (no series)
- Screenshot with crosshair is sent to Telegram — the user sees the click point
- Tools are disabled via feature flags `disable_pc_commands` and `disable_pc_control_full`

### Execution Flows

**Regular macro (fire-and-forget):**
```
AI: execute_macro(macro_id)
  → Backend: finds macro in DB, builds WS/SSE payload
  → WS/SSE: desktop_action { action: 'execute_macro', value: { commands } }
  → api.ts onmessage: electronAPI.executeCommands(commands) + callback to React
  → main.ts: exec() for each command
```

**Macro from Telegram (TG→Desktop push):**
```
TG user: "Run macro X"
  → Backend /internal/ai/send → sendMessageThroughAi (with activeMacros)
  → AI: execute_macro → desktopActionSink.value = payload
  → result.desktop_action returned to server.ts
  → server.ts: isDesktopOnline(userId) → WS push { type: 'desktop_action', action: 'execute_macro', value: { commands } }
  → api.ts onmessage: electronAPI.executeCommands(commands)
  → main.ts: exec() for each command
```
Requirement: the canonical account must have both Telegram and password identities, and its Desktop client must be connected through WebSocket. If Desktop is not connected, the macro will not execute (fire-and-forget without a recipient).

**Macro with return_output (via WS):**
```
AI: execute_macro(macro_id) — return_output: true
  → Backend: sendIpcToDesktop('execute_commands', { commands })
  → WS: execute_ipc { request_id, ipc_type: 'execute_commands', payload }
  → IPC executeCommands(commands) → stdout
  → WS: ipc_result { request_id, data: stdout }
  → Backend resolves Promise → AI gets stdout as tool response
```

**Directory listing (explore_fs, via WS):**
```
AI: explore_fs(target_path)
  → Backend: sendIpcToDesktop('read_directory', { target_path })
  → WS: execute_ipc { request_id, ipc_type: 'read_directory', payload }
  → IPC readDirectory(target_path) → entries[]
  → WS: ipc_result { request_id, data: entries }
  → Backend resolves Promise → AI gets listing as tool response
```

**File metadata (get_file_info, via WS):**

```text
AI: get_file_info(file_path, include_line_count?)
    Backend: sendIpcToDesktop('get_file_info', { file_path, include_line_count })
    → Desktop: get-file-info IPC → fs.statSync()
    → AI gets exists/type/size_bytes/timestamps/name/extension.
      If include_line_count=true and it's a file, desktop additionally counts line_count via streaming.
```

**File keyword search (search_file_keywords, via WS):**

```text
AI: search_file_keywords(file_path, query, max_matches?)
    Backend: sendIpcToDesktop('search_file_keywords', { file_path, query, max_matches })
    → Desktop: search-file-keywords IPC → readline/mammoth
    → AI gets only matching lines with line numbers.
```

**File reading (read_file, via WS):**
```
AI: read_file(file_path, start_line?, max_lines?)
  → If file_read_enabled=true:
    Backend: sendIpcToDesktop('read_file', { file_path, start_line, max_lines })
    → WS: execute_ipc → IPC readFile() → { content, start_line, read_lines, total_lines }
    → AI gets content as tool response
  → If file_read_enabled=false:
    HitL card file_action_confirmation → user confirms →
    then the same IPC flow via /api/v1/pc-commands/approve
```

**File writing (write_file, via WS, always HitL):**
```
AI: write_file(file_path, content, mode?)
  → Backend: registers pending in pc-command-confirmations (kind: 'file_action')
  → Desktop action: file_action_confirmation { confirmation_id, action_type: 'write', file_path, mode, size_bytes, content_preview }
  → Card in ChatPage / inline buttons in TG
  → User confirms → POST /api/v1/pc-commands/approve
  → Backend: sendIpcToDesktop('write_file', { file_path, content, mode })
  → IPC writeFile() → { ok, bytes_written, mode }
  → AI gets result as tool response
```

### Macro Suggestion

```
AI: suggest_macro(title, description, commands)
  → WS/SSE: desktop_action { action: 'suggest_macro', value: { title, description, commands } }
  → useChatDesktopActions adds a suggestion to pendingMacros
  → Renders card with "Save"/"Reject" buttons
  → Save: POST /api/v1/macros → DB
```

**Widget data dispatch:** `dispatchWidgetData()` queues a command if the widget is not yet mounted (pending commands). On subscription — the queue is drained.

## DevOps Agent Runtime

A system for remote SSH command execution on servers via AI with user confirmation (Human-in-the-Loop).

### Server Settings (SettingsModal → "Servers")

`ServerSettings.tsx` — SSH server management:
- Form: name, host, port, username, password, private key, sudo password (optional)
- Connection test button
- Server list with indicators (password, key, sudo)
- Auto-approve policies for each server (regex patterns)
- "Attach runbook" buttons for each server

### Runbooks (SettingsModal → "Runbooks")

`RunbookSettings.tsx` — runbook management:
- Form: name, markdown content, array of shell commands
- "Extract commands from text" button — AI (LITE) automatically finds shell commands in text
- "?" button — AI reviews each command's safety (modal with MarkdownRenderer)
- Runbook list with edit/review/delete buttons

### Chat Cards (ChatPage)

**Command confirmation (`devops_confirmation`):**
Appears when the AI wants to execute an SSH command that doesn't match an auto-approve policy.
- Shows: server name, host, command
- Buttons: "Allow", "Always allow" (creates an exact-match policy), "? Check" (LITE AI analyzes safety), "Reject"
- AI verdict is rendered via MarkdownRenderer right on the card

**Runbook suggestion (`suggest_devops_runbook`):**
Appears when the AI suggests saving a runbook.
- Shows: name, command list
- Buttons: "Save" (POST runbook), "Check" (LITE AI safety review), "Reject"
- Verdict rendered via MarkdownRenderer

### Data Flow

```
AI: execute_ssh_command(server_id, command)
  → Backend: auto-approve? → Yes: execute immediately
  → No: WS push { action: 'devops_confirmation', ... }
    → ChatPage: confirmation card
    → User: Allow / Reject
    → Backend: POST /api/v1/devops/approve
    → SSH executor: execute command → stdout/stderr/exitCode → AI
```

### DevOps: current cards and passwords

Desktop receives DevOps actions through WS `desktop_action` and routes them through `useChatDesktopActions` to the shared confirmation queue.

**`devops_confirmation`**
- Used for SSH commands, `create_server_user`, and `change_server_user_password`.
- Shows server name, host, and a safe command preview.
- If backend sends `needs_sudo_password=true`, the card shows a `Sudo password` input and a checkbox to save it into server `sudo_password`.
- If backend sends `needs_new_password=true`, the card shows a `New password` input. This is the Linux user's new password for `change_server_user_password`; the bot does not see it, and the preview stays `password=***`.
- Buttons: allow, allow always, review, reject. `allow always` creates an auto-approve policy for the exact command preview and then confirms the current operation.
- Confirmation is sent to `POST /api/v1/devops/approve` with `{ confirmation_id, approved, sudo_password?, save_sudo_password?, new_password? }`.

**`suggest_server_creds_update`**
- Used when the bot proposes changing server credentials after creating a user or installing an SSH key.
- Supports `new_username`, `use_ssh_key_for_login` / `use_ssh_key`, `remove_password`.
- If `confirmation_id` is present, the card confirms through `/api/v1/devops/approve`, so the backend tool call waits for the user and continues the same AI flow.
- If `use_ssh_key_for_login=true`, backend logs in with the server default SSH key. If the key does not work, password fallback is not attempted.

**Server settings**
- `password` — the normal SSH login password.
- `sudo_password` — used for `sudo -S` and as the password source for `create_server_user` when saved.
- `default_ssh_key_id` — the key used for installation and optional key login.
- `use_ssh_key_for_login` — the explicit login-mode checkbox: password login or key login.

## Smart Home

"Smart Home" tab in SettingsModal — manage smart home devices via Yandex Smart Home.

`SmartHomeSettings.tsx` — management UI:
- Yandex OAuth token input field (encrypted on the server via `ENCRYPTION_KEY`)
- Sync button — loads the current list of devices and groups from Yandex
- Device list: name, room, "group" badge, capabilities, type

**Setup:**
1. Get a debug OAuth token at `oauth.yandex.ru` (scope: "Yandex Smart Home API")
2. Paste the token in the "Smart Home" tab → "Save"
3. Click "Sync" — devices will appear in the list
4. After that, the AI can control devices: `get_smart_devices()` → `control_smart_home({ device_id, action })`

**Files:**

| File | Purpose |
|---|---|
| `components/SmartHomeSettings.tsx` | Settings tab: token, sync, device list |
| `lib/api.ts` | Types `SmartDeviceDto`, `SmartHomeSettingsDto` + API functions |

Backend architecture details: [backend-api/README.md → Smart Home](../backend-api/README.md#smart-home).

## Feature Flags (tool restrictions)

"Restrictions" tab in SettingsModal allows the user to selectively disable AI tools. Flags are stored on the server (`users.feature_flags`, JSON), synced between desktop and Telegram.

### UI

`SettingsModal.tsx` → `restrictions` tab → 6 checkboxes. Each checkbox is an instant save via `api.setFeatureFlags()` with optimistic update and rollback on error.

### Key Files

| File | Role |
|---|---|
| `lib/api.ts` | Type `FeatureFlags` + `getFeatureFlags()` / `setFeatureFlags()` |
| `components/SettingsModal.tsx` | `restrictions` tab: state, loading, 6 checkboxes with descriptions |

### Flags

| Key | Name | Disables |
|---|---|---|
| `disable_memory_write` | Disable data writing | `save_to_cold_memory`, `delete_from_cold_memory`, `save_note`, `delete_note`. Hot memory (`update_core_memory`) remains available |
| `disable_pc_control_lite` | Limited mode | SSH, macros, email sending, tasks, servers, runbooks. Smart home, maps, email reading, widgets, file system remain |
| `disable_pc_commands` | No PC commands | Only `execute_pc_command`. SSH, macros, file system remain |
| `disable_pc_control_full` | Full lockdown | Everything from lite + PC commands + smart home, email, maps, widgets, file system |
| `disable_internet` | No internet & generation | `search_web`, `read_webpage`, `generate_image` |
| `disable_personal` | Guest mode | Prompt, hot/cold memory, notes, tasks. AI communicates from a clean slate |
| `disable_specialized_subagents` | No specialized subagents | `invoke_subagent` |
| `disable_adhoc_subagents` | No subagent creation | `spawn_subagent` |

### How to add a new flag

1. Add the key to `VALID_FLAG_KEYS` in `backend-api/src/server.ts`
2. Add the field to the `FeatureFlags` type in `desktop-app/src/renderer/lib/api.ts`
3. Add tools to `disabledToolSet` in `backend-api/src/services/ai.ts`
4. Add a checkbox in `SettingsModal.tsx` (state default + render)

### How to add a new tool under existing flags

Add `disabledToolSet.add('tool_name')` to the corresponding flag block in `ai.ts` (section `Feature flags → disabled tools`). Filtering will apply automatically.

## Dice Roll Mode (d20 Roleplay)

A "dice" mode for roleplay fun. Enabled via the "Dice Roll Mode (d20)" checkbox in the "Application" settings tab. Stored in `users.ui_settings.dice_roll_enabled` (boolean, default `false`), synced between desktop and Telegram.

### How It Works

1. On message send (or regenerate), the desktop **immediately** starts a dice-circle animation.
2. The backend rolls a d20 (`1..20`) before the LLM request and instantly pushes the result as a separate `dice_roll` event (WS: `{ type: 'dice_roll', roll }`, SSE: `event: dice_roll`).
3. Desktop catches `onDiceRoll` → **immediately** stops the animation on the value and colors the circle based on the result.
4. The AI response itself arrives later in `done` — by then the dice has long stopped. In `done`, the `dice_roll` field is duplicated as a fallback.
5. The result is saved in `sessionStorage` (`chatter_dice_roll`) and persists until the next roll. Restored on page reload.

### Result Colors

| Roll | Color | Meaning |
|---|---|---|
| 1 | red (`#e53935`) + glow | Critical failure |
| 2–10 | orange (`#ff9800`) | Failure |
| 11–19 | green (`#4caf50`) | Success |
| 20 | yellow (`#ffc107`) + glow | Critical success |

### UI

A 30x30px circle (`border-radius: 50%`) to the left of the attachments icon (outside the `inputArea` block, rendered only if `diceRollEnabled`). States:
- `idle` — emoji
- `rolling` — `diceSpin` animation (fast random numbers 1..20, gradually slowing down, ~1.2s total duration)
- `success` / `crit` / `fail` / `crit_fail` — fixed number with color

### Roll Animation

Implemented via a `setTimeout`-chain in `startDiceRollAnimation()`. The tick interval grows from 50ms to 220ms toward the end (`50 + progress² · 170`), each tick shows `Math.floor(Math.random() * 20) + 1`. Total duration ~1.2s, but the **animation can be stopped early** if the `dice_roll` event arrives faster (which is what happens — the server sends the result instantly).

### Forced Modes (dice mode)

Clicking the dice circle toggles the roll mode (cycle: `normal → always_one → always_twenty → normal`). The mode is stored **locally** in `localStorage` (`chatter_dice_mode`), not synced with the server.

| Mode | What it does | Visual (before roll) |
|---|---|---|
| `normal` | Normal random d20 roll | 🎲 emoji, gray border |
| `always_one` | Server always returns 1 (critical fail) | "1", red dashed border |
| `always_twenty` | Server always returns 20 (critical success) | "20", yellow dashed border |

In forced modes, the circle shows "1" or "20" with a dashed border (to distinguish from a real roll). On message send, the mode is passed in the body as `dice_mode`; the server via `resolveDiceForceValue()` returns `diceRollForceValue: 1 | 20` in `sendMessageThroughAi`, and the roll is forced instead of random.

### Bot Prompt

The backend appends a hint with the roll result to the final user message so the stable system prompt remains cacheable. The roll noticeably affects the narrative outcome, consequences, and tone, but **does not** alter real tool results or block tool calls — even on roll=1, if `execute_ssh_command` is needed, the bot will execute it normally.

### Key Files

| File | Role |
|---|---|
| `lib/use-chat-dice.ts` | Dice mode, animation and last result for the composer and shell |
| `components/ChatComposer.tsx` | Dice control and result |
| `pages/ChatPage.module.scss` | `.diceRoll` + states (`.diceRolling`, `.diceRollCrit`, `.diceRollSuccess`, `.diceRollFail`, `.diceRollCritFail`) + `@keyframes diceSpin` |
| `lib/api.ts` | `onDiceRoll` in `StreamCallbacks`, handling WS `type: 'dice_roll'` and SSE `event: dice_roll` |
| `components/SettingsModal.tsx` | Checkbox in `app` tab, `handleToggleDiceRoll` |
| `backend-api/src/services/ai.ts` | `buildDiceRollPrompt()`, roll in `sendMessageThroughAi`, `onDiceRoll` callback |
| `backend-api/src/server.ts` | `diceRollMode` propagation in 3 points (SSE/WS/TG), sending `dice_roll` event |

## Model Settings

"Models" tab in SettingsModal allows configuring generation parameters (temperature, penalties, top_p, top_k, max_tokens) for each custom model from `MODELS_MANUAL`. Settings are stored on the server (`users.model_settings`, JSON map by `model_id`), applied only for manual models (not for PRO/LITE auto-routing).

### UI

`SettingsModal.tsx` → `models` tab:
- Loads the model catalog (`GET /api/v1/models`) + saved settings (`GET /api/v1/user/model-settings`) when opening the tab
- For each model — an expandable block with parameter sliders
- The parameter list is filtered by the model's `supported_params` (depends on the provider)
- Each parameter has an "auto" checkbox — if enabled, the parameter is not sent (server default is used)
- Save is optimistic — on slider release, `PUT /api/v1/user/model-settings` is sent

### Components

| Component | Role |
|---|---|
| `components/Slider.tsx` | Reusable slider. Two modes: `numeric` (temperature, etc.) and `discrete` (reasoning level in the top bar). |
| `components/Checkbox.tsx` | Reusable checkbox. Styling identical to `macroCheckbox` from SettingsModal. |

### Key Files

| File | Role |
|---|---|
| `lib/api.ts` | Types `ModelSettings`, `ModelSettingsMap` + `getModelSettings()` / `setModelSettings()` / `deleteModelSettings()` |
| `components/Slider.tsx` | Reusable slider (numeric + discrete modes) |
| `components/Checkbox.tsx` | Reusable checkbox (auto toggle) |
| `components/SettingsModal.tsx` | `models` tab: grid of checkbox + slider for each parameter |

### Parameters

| Parameter | Range | Purpose |
|---|---|---|
| `temperature` | 0.0–2.0 | Creativity/determinism |
| `top_p` | 0.0–1.0 | Nucleus sampling |
| `top_k` | 1–100 | K-token sampling limit (OpenRouter only) |
| `frequency_penalty` | -2.0–2.0 | Token frequency penalty |
| `presence_penalty` | -2.0–2.0 | Token presence penalty |
| `repetition_penalty` | 1.0–2.0 | Hard repetition penalty (OpenRouter only) |
| `max_tokens` | 1–65536 | Response length limit |

## Subagent Settings (subagent model and reasoning)

In the "Models" tab in SettingsModal, separately from the main model, parameters for AI subagents are configured:

- **Subagent model** — a selector (similar to the main one): `auto` (inherits the main agent's model) or a specific model from the catalog. Saved via `PUT /api/v1/user/subagent-model`.
- **Reasoning level** — appears only if a specific model is selected and it supports reasoning levels. Saved via `PUT /api/v1/user/subagent-reasoning-level`.

Both values are propagated through `SubagentContext` in `runner.ts` and applied in `runCompletion()` on every AI call within the subagent.

### Key Files

| File | Role |
|---|---|
| `lib/api.ts` | `getSubagentModel()` / `setSubagentModel()` / `getSubagentReasoningLevel()` / `setSubagentReasoningLevel()` |
| `components/SettingsModal.tsx` | Subagent model selector + reasoning level slider |

## Theme and widget SDK

- Applied shells can use `<WidgetPicker />` or `useWidgetLibrary()` to add a saved widget or review a draft. Keep the picker available with zero instances. New copies use the same installed version and per-account storage rules as Settings → Widgets.
- Applied shells can arrange live in-app widgets with `useWidgets()` and `<WidgetViewport instanceId={item.id} />`. See `examples/tools/WidgetDesktop.tsx` for per-theme ordering. The trusted renderer moves the existing portal into a reserved child view. Keep native placement, storage and subscriptions with the owner. Never pass widget code or the child's window to a theme.

- For drag handles, keyboard controls and reordering in themes and widgets, use `SortableList` from `@chatter/ui`. The isolated runtime and widget host both load the dnd-kit implementation on demand. See `examples/dnd/SortableList.tsx` and `examples/tools/ToolDesktop.tsx`.
- Applied themes use `useLocalAsset('scene.model')` with `choose('glb')`, `choose('image')`, `choose('hdr')` and `remove()`. Bind the account at the trusted owner. One private copy per slot lives under `theme-state/local-assets` for that server, account and theme ID, outside project exports. Previews and widgets get no personal files. Bundled resources still use `assetSource`.

- `src/interactive/chatter-state.ts` shares a single bridge subscription per runtime. Keep navigation, approval and notification ownership separate from data selection. Use `useChatterState({select: s => s.dark})` for individual fields. Selectors can also return flat records. Treat snapshots as immutable.
- Use `VirtualList` from `@chatter/ui` with `items`, `getKey` and `renderItem`. Ordinary lists use the sidebar's measured rows. Set `followEnd` for console output. See `examples/chat/VirtualConsole.tsx` in the generated theme workspace.
- Use `<MessageList conversation={chat} Message={Message}/>` with `chat = useConversation()` and a stable row component accepting `{id, message}`. This uses `VirtualList` with `followEnd` and pins streaming messages. Distant rows may unmount after measurement, so keep drafts in the SDK. Embedded widgets load the list on first use.
- Keep the starter in `src/main/theme-chat-sdk-examples.ts` and the public declarations in `src/main/local-appearance.ts` in sync. Run `npm run build:interactive` before the Electron SDK tests.

## Widget recovery

`EmbeddedWidgets` arms one `RendererRecovery` per window from the first mounted module until the last release. Electron main probes the isolated preload every three seconds. Four missed replies or a renderer crash put that window into safe mode. Sleep pauses the checks. Captures and isolated appearance shells keep their own timeouts.

Embedded widgets share the chat renderer. A blocked main window reloads with its custom appearance and embedded widgets paused until the user restores them. A reload ends live terminal sessions. Desktop, taskbar and tray windows recover independently and offer a retry. The saved layout and widget storage stay intact.

## ChatPage Messages

[ChatPage](src/renderer/pages/ChatPage.tsx) coordinates one desktop view per server, account and view ID. Keep chat selection, workspace tabs and layout here. Components live in `src/renderer/components/` and hooks in `src/renderer/lib/`.

- `ChatWindows` owns the shared drag context. A `widget:<instanceId>` pane reuses the live widget host through `PaneSlot`. Its SDK layout reports `placement: "workspace"` and the measured content size. Closing the pane restores the previous widget placement.
- `WorkspaceMenu` saves named layouts in the existing per-view `chatter_workspace:` entry. Snapshots include pane proportions, chat IDs, tabs, favorites and in-app widget geometry. External windows, transient browser tab IDs, terminal sessions and widget data stay out of presets.
- Drag a pane header outside Chatter or use its pop-out button. `DetachedWindow` renders chats, Activity, terminals and individual web tabs in same-origin Electron windows. Catalog tools use the existing tool-window IPC. Use `useChatWindow()` or the element's owner document for events and overlays.
- On Windows, dragging a widget outside Chatter uses the standard desktop placement. `NativeWidgetWindows` centers it on the drop point and preserves its shape and manual size. Menu placements reuse saved geometry. Desktop, taskbar and tray widgets keep their native controls.
- `PaneSlot` moves live panel content between documents. The return button keeps the terminal session alive and restores the original split when possible. Closing the window ends the session. A browser tab keeps one native view and returns to the browser on close.
- `ChatLibrarySidebar.tsx` connects the chat list, search, menus and desktop notifications. `ChatConversationHeader.tsx` renders the active chat header and exports the empty state.
- `ChatMessageFeed.tsx` connects virtual rows, typing indicators, message actions and suggested macros. `ChatComposerPanel.tsx` groups confirmations, queued turns and the composer. `lib/use-chat-avatars.ts` supplies persona images and avatar updates.

- `ChatMessageItem.tsx` renders a single message, its editors and actions. `ChatMessagesScroll.tsx` handles virtualization and scroll position.
- `ChatDialogs.tsx` hosts lazy dialogs and confirmations. Open them through `useChatDialogs` so only the subscribers render. Settings belong to the view. Attachments, media, confirmations and invites belong to the selected chat.
- `ChatSidebar.tsx` hosts the panel and drawer. `ChatSidebarList.tsx` renders virtual rows, folders, drag targets and pagination sentinels. Keep callbacks passed to the memoized list stable during streaming.
- `lib/use-chat-library.ts` owns loading, activity, mutations and the shell's library data. Native menus, widgets and themes share these operations. `lib/use-chat-search.ts` owns the search draft, filters and request cancellation. `ChatSidebarSearch.tsx` renders filters and results.
- `ChatContextMenus.tsx` handles chat and message menus. `ChatRoomSidebar.tsx` owns the participant menus, drafts and drag state. `lib/useChatRoom.ts` handles room membership, settings and invitations for the current chat.
- `ChatModelControls.tsx` renders model selection, reasoning and context usage. `lib/use-chat-models.ts` shares model settings with shells and keeps context data tied to the selected chat.
- `lib/useChatVoice.ts` manages microphone ownership, dictation, wake word, calls and tray actions. `lib/use-chat-voice-replies.ts` tracks reply ownership, worker delivery and playback across chat switches.
- `lib/use-chat-history.ts` owns the history cache, prefetch, paging and jumps to messages. Check both the view selection and the cache revision before applying a response. Returning to the same chat creates a new selection.
- `lib/use-chat-message-actions.ts` handles edits, deletes, forks, variants and exports for the native UI and shell. A failed deletion restores only the removed message or attachment.
- `lib/use-chat-attachments.ts` prepares files and retains each draft in its desktop view. `lib/use-chat-send.ts` handles text, voice, questionnaire answers and regeneration. Questionnaire submission waits for persistence.
- `lib/use-chat-delivery.ts` tracks temporary message IDs and acknowledgement timers per chat. `lib/use-chat-followups.ts` handles queue updates, retries and submission from the composer. Read the draft atom at submit time.
- `ChatFindBar.tsx` handles Ctrl/Cmd+F, search requests and match navigation within the active chat. The sidebar has its own search.
- `ChatComposer.tsx` renders draft input, file previews, dictation and call controls. `ChatFollowupQueue.tsx` renders queued turns and their editor. Use `ChatDraft` to subscribe at the field or button that needs the text.
- `ChatConfirmations/useChatDesktopActions.tsx` shares one handler for desktop and room actions. It combines proposals with requests from `useChatConfirmations.ts`, which owns submission locks and notification actions. Keep original card props and actions available for custom interfaces.
- `lib/use-chat-shell-state.ts` publishes the state for themes and widgets. `lib/chat-shell-content.ts` prepares message and context data. Home-only themes omit messages, call details and the context summary, even with a widget active. `lib/use-chat-shell-actions.ts` checks permissions and routes both surfaces to the same chat operations.

### Chat events

`lib/use-chat-streams.ts` subscribes to `api.subscribeRoomEvents` once per mounted view. `useEffectEvent` gives the listener the latest committed handlers. `lib/room-stream-state.ts` tracks background streams and replacements before the active chat check. `lib/room-stream-buffer.ts` orders the deltas. `lib/chat-message-events.ts` updates the cache and turns acknowledgements, streaming activity and completed replies into message rows.

`lib/use-chat-stream-recovery.ts` reconciles history with live events on selection and reconnect, and handles task results and changes from other clients. `lib/use-chat-connection.ts` owns reconnect and server update notices.

### Feed Optimization

- Messages are rendered via memoized `MessageItem` (`React.memo`), so changes to input, TTS, popover states, or WS events don't re-render the entire history.
- Active states are passed to `MessageItem` as booleans (`isTtsPlaying`, `isReasoningOpen`, `isToolCallsOpen`, `isRegenHintOpen`), not as global ids. This way, toggling TTS/reasoning/tool calls only affects the involved messages.
- Initial history load takes the last `MESSAGE_PAGE_SIZE = 50` messages.
- Scrolling near the start of the visible history reveals cached messages, then requests older pages through `GET /api/v1/chats/:id/messages?limit=&offset=`.
- `lib/chat-sidebar-service.ts` loads previews and maintains a separate cursor for each folder and the unfiled section. `CHAT_LIST_PAGE_SIZE` is 25. Search uses the separate `/api/v1/chats/search` endpoint.
- `ChatMessagesScroll` preserves the reading position when older messages are prepended.
- Auto-scroll down is skipped when prepending older messages.
- Archived messages (`msg.archived === true`) are displayed with reduced opacity (0.55) and an "archived" label in metaRow. Archived messages are not sent to the AI context, but remain in the DB and are available for viewing and searching.

### Reasoning, tool calls, and subagents

Assistant messages can have additional fields:

- `reasoning_content?: string | null`
- `tool_calls?: Array<{ id?: string; name: string; arguments: unknown; result_preview?: string }>`
- `result_preview` — truncated tool result (up to 250 characters) for popover display. During streaming, comes from `toolCallsHistory` (truncation via `formatToolResultPreview`); on chat reload — reconstructed from the trace format `tool_calls_json` (truncation via `slice(0, 250)`).
- `subagents?: SubagentTrace[] | null` — full traces of ad-hoc subagents (created via `spawn_subagent`). Each element contains: `task`, `system_prompt`, `tools`, `tools_used`, `answer`, `summary`, `aborted?`, `trace` (step-by-step tool calls).

UI:

- The `Reasoning` button appears only if `reasoning_content` is non-empty.
- During token streaming, the `Reasoning` button turns into the same toggle control with text `Reasoning...`: chevron and popover expansion work immediately, without waiting for `done`.
- `RoomStreamBuffer` keeps the ordered stream for each chat. `useChatStreams` handles `chat_agent_reasoning` and `chat_agent_token` events. `MessageItem` renders reasoning and the answer separately.
- The tools button appears only if `tool_calls.length > 0`.
- The `N subagent(s)` button appears only if `subagents.length > 0`. Opens a panel with a detailed trace of each subagent: task, prompt (truncated to 500 characters), list of provided tools, list of executed tools, answer.
- Aborted subagents are marked with `⏹ aborted`.
- All three blocks open as absolute popovers over the message width (`reasoningPanel`) and don't expand the feed.
- Popover animation is done via `AnimatePresence` + `motion.div`, expansion direction — top to bottom (`y: -16 -> 0`).
- Toggles are managed via `openSubagentsId` state (similar to `openReasoningId` / `openToolCallsId`).

### Regeneration

Both regeneration buttons in `ChatMessageItem.tsx` call `handleRegenerate(messageId, hint?)` from `lib/use-chat-send.ts`. `RegenerationHint` keeps the draft local. The original response stays visible until the first activity. The hook passes `regenerate_message_id`, `skip_user_history`, `regenerate_from_history` and the optional `regenerate_hint` to `api.sendChatTrigger`. A failed send clears the pending state and leaves the original response available.

### Message Editing

In the message burger menu (where copy/download is), there is an "Edit" button. Works for messages of any role — both user and assistant.

1. Click "Edit" → the message content is replaced by a `<textarea>`.
2. The textarea height automatically adjusts to the original message height (auto-size via `scrollHeight`).
3. **Ctrl+Enter** — save, **Escape** — cancel. "Save" / "Cancel" buttons under the field.
4. Optimistic update: UI updates instantly; on network error — rollback to old text.
5. API: `PUT /api/v1/chats/:chatId/messages/:messageId` ← `{ content }` → `{ ok, token_count }`.
6. After saving, `token_count` is updated from the server response.

### Chat Fork (dialog branch)

In the message kebab menu (next to "Edit" / "Delete"), there is a **"Create branch"** button. Creates a new chat as a copy of the current one from the beginning through this message inclusive.

**Flow:**

1. Click "Create branch" → `POST /api/v1/chats/:currentChatId/fork` ← `{ from_message_id }`.
2. The backend copies all messages from the beginning to `from_message_id` into a new chat (see [backend README → Chat Fork](../backend-api/README.md#chat-fork-dialog-branch)).
3. The new chat becomes active, the sidebar refreshes (`loadChats`), `selectChat(res.chat_id)` switches to the branch.
4. The button is disabled during the request (`forking` state).

**Default title:** numeric prefix `[N]` — `"Report"` → `"[2] Report"`, `"[2] Report"` → `"[3] Report"`. A custom `title` can be passed in the body.

**What is copied:** messages (including `token_count`, `reasoning_tokens`, `archived`), attachments (**files are physically copied** — deletion in the branch doesn't break the original), images/audio (shared references — no deletions yet). FTS is updated automatically.

## Token Accounting

Display of token counts in messages and the overall chat context. Calculated on the server (gpt-tokenizer, o200k_base), the desktop only displays.

### Where It's Displayed

| Location | What it shows |
|---|---|
| Each message's metaRow | `Ntk` — token count for the message (counted from the expanded trace: content + tool_calls + tool_results) |
| "Reasoning" button | `Reasoning · Ntk` — reasoning_content tokens (separate from the main token_count) |
| Top bar (right) | `12 345tk · 1 876pk` — total tokens of all active messages (`tk`) + system prompt size (`pk`) |

### When It Updates

- On chat load (`getChatMessages`) — tokens come in each message's DTO + a separate `getChatContextTokens(chatId)` request for the top bar.
- After AI response (`done` event) — the assistant message gets `token_count` and `reasoning_tokens` from the response, top bar updates.
- The user message gets `token_count` right in `done` (field `user_token_count` of the response) — doesn't require a chat reload.

### API

- `GET /api/v1/chats/:id/context-tokens` — returns `messages_tokens`, `reasoning_tokens`, `archived_tokens`, `active_messages`, `archived_messages`, `system_prompt_tokens`.
- `ChatContextTokens` type and `getChatContextTokens()` — in `lib/api.ts`.

### What Is NOT Counted

- `reasoning_content` is not included in the message's `token_count` — it's separately in `reasoning_tokens`.
- Archived messages are not included in `messages_tokens` (only in `archived_tokens`).
- Prompt add-ons (voice, avatar, image) are not included in `system_prompt_tokens` — only the base prompt is counted (prompt content + core memory + pinned macros).

## WebSocket Transport

The desktop client uses **WebSocket** for bidirectional communication with the server. Implementation in `lib/api.ts`.

**Connection:**
- `initWebSocket()` — called in `auth.tsx` after successful login/registration
- WS connects to `ws://host:3050/ws?token=jwt`, JWT is validated by the server
- Auto-reconnect with exponential backoff (1s → 2s → 4s → ... → 30s)
- On token refresh (401 in apiFetch) → `reconnectWebSocket()` with the new token
- On logout → `closeWebSocket()` (code 1000, no reconnect)
- Heartbeat: backend sends `{ type: 'ping' }` every 25s, desktop responds `{ type: 'pong' }`. Backend considers desktop online only if `lastPongAt` is fresh (grace window 75s); stale connections don't receive `execute_ipc`.

**Sending messages:**
- `streamChatMessage()` when WS is connected sends `{ type: 'chat_send', text, ... }`
- If WS is not connected — SSE fallback (POST + ReadableStream)

**Incoming messages (WS → client):**

| type | Description |
|---|---|
| `intermediate` | Intermediate AI text |
| `stream_token` | Chunk of regular response text. The chat event for a room stream is `chat_agent_token`. |
| `reasoning_token` | Chunk of reasoning text. The chat event for a room stream is `chat_agent_reasoning`. |
| `tool_status` | Tool execution status ("Searching for information...") |
| `display_state` | Avatar state change |
| `desktop_action` | UI control command / macro |
| `map_update` | Map data |
| `dice_roll` | d20 roll result (Dice Roll Mode). Arrives immediately after the roll; desktop stops the animation and fixes the value. See [Dice Roll Mode](#dice-roll-mode-d20-roleplay) |
| `task_result` | Scheduler task execution result: `{ chat_id, text, is_new_chat }`. If the same chat is open — reload messages; if different — unread badge. See [Tasks](#tasks-taskstool) |
| `done` | Final response: `reply_text`, ids, `reasoning_content?`, `tool_calls?`, `generated_images?`, `display_state?`, `dice_roll?` (fallback if the realtime event is lost) |
| `error` | Error |
| `execute_ipc` | Server request to execute IPC and return result |
| `ping` | Server heartbeat; client must respond `pong` |
| `pong` | Response to ping |

**Current stream callbacks:** `lib/api.ts` separates permanent WS handlers (`wsCallbacks`: connect/disconnect/task_result and fallback handlers) from active generation callbacks (`activeStreamCallbacks`). `streamChatMessage()` puts the current request's callbacks into `activeStreamCallbacks`; incoming `stream_token` / `reasoning_token` / `done` / `error` are delivered there first, and on `done` or `error` the active callbacks are cleared. This protects the token stream from accidental `initWebSocket()` re-registration.

**Token speed:** the actual throttle is set on the backend in `backend-api/src/services/ai.ts`: `STREAM_FLUSH_INTERVAL_MS = 50` (~20 WS/SSE chunks/sec). The desktop doesn't set a separate millisecond rate; it batches incoming chunks via `requestAnimationFrame` to do no more than one `setState` per frame.

**Reverse channel (execute_ipc):**
The server can request the desktop to execute an IPC command and return the result. Used for `return_output` macros, `explore_fs`, `read_file`, `write_file`, and confirmed `execute_pc_command`. `lib/api.ts` logs receiving `execute_ipc` and sending `ipc_result`; correlation with backend logs is done by `request_id`.
1. Server sends `{ type: 'execute_ipc', request_id, ipc_type, payload }`
2. Desktop executes IPC (`executeCommands` / `readDirectory` / `readFile` / `writeFile`)
3. Desktop responds `{ type: 'ipc_result', request_id, data }` or `{ error }`
4. Server resolves the pending Promise → AI gets the result as a tool response

**SSE fallback** — if WS is not connected, `streamChatMessage` uses a regular POST + SSE. SSE is unidirectional; the reverse channel (`execute_ipc`) is unavailable.

### Stop generation

- `stopChatStream()` sends `{ type: 'chat_stop' }` over WS when connected and also calls `POST /api/v1/chat/stop` as a fallback/backup.
- In `ChatPage`, `sending` means "There is an active chat request" and keeps the stop button visible until `done`, `error`, or aborted `done`.
- `showTyping` controls the typing bubble until the temporary assistant message takes over.

**Soft abort:** on generation stop, the bot doesn't delete the accumulated content. Instead:
- If `res.aborted === true` and there is a `res.message_id` — the temporary message is finalized with the real ID, all accumulated content (`reasoning_content`, `tool_calls`, `subagents`), and the text `_⏹ Generation stopped by user_`.
- If `message_id === 0` — the temporary message is deleted (nothing had time to generate).
- Affected flows: normal send, regenerate, regenerate-with-hint, voice.

## Tool Navigation

The "back" button in the ToolsPanel header is unified for all tools. Tools register their `onBack` callback via `registerToolNav(toolId, callback)` from `lib/tools.ts`.

| Context | Back button behavior |
|---|---|
| Tool with internal stack (notebook editor) | Calls `tool.onBack()` → return to note list |
| Tool without stack (notebook list) | Return to tools list |
| No active tool | Button hidden |

A new tool simply calls `registerToolNav('myTool', onBack)` in useEffect. If no callback is registered — back returns to the tools list.

## CSS Variables

All colors/spacing via CSS variables in `global.scss`. Key ones:
- `--bg-primary/secondary`, `--border-light/medium`, `--text-primary/body/muted/hint`
- `--accent`, `--accent-icon`, `--bg-input`, `--bg-bubble`, `--bg-modal-hover`

## Desktop Updates

Packaged builds use `electron-updater` with public GitHub Releases from `NikitaCherepov/chatter`.

- The Desktop version is read from `desktop-app/package.json`.
- Update checks run automatically after startup.
- Downloads are started by the user from the existing update modal.
- `electron-updater` reports download progress and installs the update through `quitAndInstall()`.
- NSIS `.blockmap` metadata enables differential downloads when possible.
- Desktop updates are independent from Chatter server Docker updates.

A published release must contain the NSIS installer, its `.blockmap`, and `latest.yml`. Draft releases are ignored by installed clients.

## Announcements & Onboarding (welcome modal)

Multi-slide announcements shown to users who haven't seen them yet. The first announcement (`welcome_v1`) serves as the onboarding flow after registration. New feature announcements work the same way — just add an entry to the registry.

### How it works

1. Desktop stores all announcements in [src/renderer/lib/announcements.ts](src/renderer/lib/announcements.ts) — the `DESKTOP_ANNOUNCEMENTS` array.
2. Server stores `seen_announcements: string[]` in `users.ui_settings` (JSON). Merged via `PUT /api/v1/user/ui-settings`.
3. On startup, `AnnouncementOverlay` in App.tsx compares `seen_announcements` from the server with the local registry. Unseen announcements are shown one by one.
4. After clicking "Done" on the last slide, the IDs are saved to the server and the modal closes.
5. When a different user logs in, `visible` resets so they see their own unseen announcements.

### Adding a new announcement

1. **Add an entry** to `DESKTOP_ANNOUNCEMENTS` in [src/renderer/lib/announcements.ts](src/renderer/lib/announcements.ts):

```ts
{
  id: 'new_feature_v1',          // unique ID, stored in seen_announcements
  slides: [
    {
      id: 'intro',               // unique within this announcement
      titleKey: 'onboarding.newFeature.intro.title',   // i18n key, Markdown
      bodyKey: 'onboarding.newFeature.intro.body',     // i18n key, Markdown
      image: someImportedImage,  // optional, e.g. import img from '...'
    },
    // more slides...
  ],
},
```

2. **Add i18n keys** in `desktop-app/src/renderer/i18n/locales/{en,ru,...}/translation.json` under `onboarding.newFeature.*`. Both `title` and `body` support Markdown rendered by `MarkdownRenderer`.

3. That's it. The modal automatically uses the new entry for users who haven't seen it. No server changes needed.

### Key files

| File | Role |
|---|---|
| `src/renderer/lib/announcements.ts` | Types (`Announcement`, `AnnouncementSlide`), registry array, `getUnseenAnnouncements()` helper |
| `src/renderer/components/OnboardingModal.tsx` | Reusable modal: slide navigation, `AnimatePresence` transitions, `MarkdownRenderer` for content, step indicator |
| `src/renderer/App.tsx` → `AnnouncementOverlay` | Checks unseen announcements after auth, shows modal, saves seen IDs to server on close |
| `backend-api/src/server.ts` → `VALID_UI_KEYS` | `seen_announcements` is a validated `string[]` field in `users.ui_settings` |

### Modal component API

```tsx
<OnboardingModal
  announcements={unseen}       // Announcement[]
  onDone={(seenIds) => {}}     // called on "Done" / close, passes IDs to save
/>
```

- Props: `announcements: Announcement[]`, `onDone: (ids: string[]) => void`
- Slide transitions: framer-motion `AnimatePresence` with horizontal slide
- Style: same size as SettingsModal (70vw × 75vh), all styles from `global.scss` variables
- Footer: absolute step indicator centered, nav buttons space-between (Back left, Next/Done right)

## Message text accents

Ordinary Markdown remains unchanged. A remark plugin recognizes a small allowlist
of Markdown link destinations and renders their labels as non-interactive spans:

```markdown
[Secondary text](style:muted)
[A short caption.](style:caption)
[Underlined text](style:underline)
[Information](style:info)
[Success](style:success)
[Warning](style:warning)
[Error](style:error)
[Highlighted words](style:highlight-warning)
[Done](style:badge-success)
```

Both `highlight-` and `badge-` support `info`, `success`, `warning`, and `error`.
Labels can contain ordinary inline Markdown such as bold and italic. Do not nest
styled links. Use short badges; use captions as separate paragraphs when needed.
These destinations do not execute actions or open links. Unknown destinations do
not receive styles. Raw HTML and arbitrary CSS are not enabled.

Colors follow the current light/dark theme. Telegram receives the label as normal
Markdown, with its wording preserved. Code examples remain literal.

The shared grammar/fallback lives in `shared/message-accents.ts`. After editing,
run `node scripts/sync-message-accents.mjs` and commit its three local copies.
Use `node scripts/sync-message-accents.mjs --check` to verify them. Copies keep
the independently packaged bot, backend and desktop builds self-contained.

The model instruction is `MESSAGE_FORMATTING_HINT` in `system-prompt.ts`.
No existing character prompts or stored messages are rewritten.

## Message image layouts

Use ordinary Markdown image titles to opt into a layout. No HTML, custom CSS,
new dependencies or server-side media copies are needed.

Picture beside prose (one paragraph; a single newline is allowed):

```markdown
![A cat at a piano](https://example.com/cat.jpg "layout:side")
**Cat and piano** — Description beside the picture, with ordinary **Markdown**.
```

Gallery with captions, up to three responsive columns:

```markdown
![Brutalism](https://example.com/building.jpg "layout:gallery")
![Art Nouveau](https://example.com/door.jpg "layout:gallery")
![Cyberpunk](https://example.com/street.jpg "layout:gallery")
```

Adjacent gallery-only paragraphs are combined too. Side images may also have
a blank line before their one description paragraph. Other paragraphs, code,
tables and unmarked images retain their normal behaviour. A side layout wraps
vertically in narrow containers. Gallery thumbnails are cropped to 4:3; clicking
opens the original. Server-relative image assets use the existing authentication
URL helper; external images do not receive server credentials and use no-referrer.
Only HTTP(S) and root-relative image URLs are accepted. Alt text/captions are text,
not HTML. Remote images are loaded lazily. Telegram retains standard image links
and captions without desktop layouts. The database still stores original Markdown.

Ordinary inline images fit within 640 × 360 CSS pixels without cropping. Side
images keep their full proportions and are at most 240px tall. Galleries stop
growing at 960px wide; all layouts still shrink to fit their message container.

## Declarative message containers (experimental)

The Markdown renderer also accepts `grid`, `flex`, and `box` tags, each on its
own line (not inside a quote/list/code block). These are a small allowlisted
grammar, not raw HTML or JSX. Markdown between them works normally, including
multiple paragraphs, accents, tables, and images. Each direct child is an item;
wrap related content in a box:

```markdown
<grid columns="2" gap="3">
<box border radius="lg" padding="3">
**First card**

An ordinary paragraph, with [an accent](style:info).
</box>
<box border radius="lg" padding="3">
<flex justify="between" gap="2">
**Second card**

[Ready](style:badge-success)
</flex>

Another paragraph.
</box>
</grid>
```

Common attributes: `gap` and `padding` from `"0"` to `"6"` in 4px steps;
`radius="none|sm|md|lg|xl"`; bare `border`; `align="start|center|end|stretch"`;
`background="surface|muted|info|success|warning|error|#RRGGBB"`.
Grid accepts `columns="1"` through `"4"` and collapses to fewer columns when
space is limited. Flex accepts `direction="row|column"`, `wrap="yes|no"`,
and `justify="start|center|end|between"`. Empty boxes can be self-closing.
Use quoted literals, no expressions. Unknown attributes reject the tag;
arbitrary styles, event handlers and executable code are never interpreted.
Nesting is limited to eight layout containers; unfinished streamed containers
temporarily extend to the end of their Markdown parent. Telegram strips the
layout delimiters while retaining Markdown content; code samples stay literal.
Original messages are stored unchanged. No new dependencies or cross-project
imports are introduced: grammar/fallback uses the existing synced accents module,
while the DOM layout transformer and CSS remain desktop-only.

## Isolated React/HTML previews (experimental)

A completed fenced `interactive` block automatically displays a React UI.
`jsx`, `tsx` and `html` fences remain code until **Preview** is pressed. A manual
approval applies only to that exact source. **Code** and **Copy** remain available;
switching to code hides the preview without resetting state. **Stop** destroys it;
**Restart** starts a fresh instance. Incomplete fences never run.

````markdown
```interactive
export default function Counter() {
  const [count, setCount] = React.useState(0);
  return <button onClick={() => setCount(count + 1)}>Count: {count}</button>;
}
```
````

Use standard JSX/TSX, native HTML elements, inline styles and SVG. React is
provided to the component; imports from `react` work too. Export a default
component (a named `App` is also accepted). External packages, CDN resources,
network assets and app APIs are unavailable. HTML previews execute self-contained
HTML/CSS/JS. Existing Markdown `grid/flex/box` directives are unchanged and are
not React components. Telegram keeps fenced code as escaped code, without execution.

Implementation: `MarkdownCode` + `remark-interactive-code` feed `InteractivePreviews`.
Each preview is a separate sandboxed Electron `WebContentsView` in an in-memory,
offline session, with no preload or Node integration. A dedicated protocol serves
only its in-memory document; CSP sandbox uses an opaque origin, denies network,
frames, workers, media, forms and objects. Permissions, downloads, navigation and
new windows are denied. No messages/actions from generated code are accepted.
The trusted renderer can only create, position and destroy previews through
sender-validated IPC. The main chat CSP is not relaxed. Compilation/evaluation
occurs exclusively in the preview renderer, never in the chat/main process.

The compiler and React are bundled locally by `npm run build:interactive`, included
in desktop build/dev scripts and packaged under `dist/interactive`. No backend,
Docker or runtime dependency installs are involved. Source is limited to 100,000
characters; at most four previews are retained (hidden ones can be stopped to
make room). A main-process watchdog terminates blocked preview renderers.
State is ephemeral, not saved or sent to the model.

Inline preview height is controlled only by CSS: 75% of the available window
height, bounded between 160px and 800px. No content-height polling or resize
feedback loop is used. The native viewport owns genuine overflow; its wrapper
does not add a second scrollbar. The document has no implicit body padding, so
an authored `100vh` layout is not enlarged by extra wrapper spacing. **Expand**
repositions the same running view in a modal; returning to chat preserves state.
Native views cannot participate in DOM CSS z-index. Overlapping foreground
select menus, popovers, context menus and tooltips temporarily hide the native
surface (not the running UI); closing the overlay reveals the same instance.
Mark custom foreground panels with `data-native-overlay`; standard menu/listbox/
tooltip roles are recognized too. Non-overlapping panels do not hide previews.

This is defense in depth,
not a claim that arbitrary code is risk-free: CPU/memory abuse and engine
vulnerabilities remain reasons to keep Electron current and the feature experimental.

Checks: `pnpm exec tsx desktop-app/tests/interactive-code.test.mts` from repository
root; after building runtime/main, run `electron tests/interactive-preview.electron.cjs`
from `desktop-app` with `ELECTRON_RUN_AS_NODE` unset. That test uses a hidden,
account-free window and checks execution, offline isolation and hang recovery.
