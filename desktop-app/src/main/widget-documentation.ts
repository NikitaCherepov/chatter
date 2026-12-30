// Focused references are read on demand. Keep executable examples out of the default tool response.
export const WIDGET_EXAMPLES = {
  counter: `import React from 'react'
import { defineWidget, WidgetSurface } from '@chatter/ui'

export default defineWidget({
  render: 'controller',
  controller() {
    const [count, setCount] = React.useState(0)
    const [text, setText] = React.useState('')
    return { count, text, increment: () => setCount(n => n + 1), setText: (value: string) => setText(value) }
  },
  view({ count, text, increment, setText }) {
    return <WidgetSurface>
      <button onClick={increment}>{count}</button>
      <input aria-label="Note" defaultValue={text} onChange={event => setText(event.currentTarget.value)} />
    </WidgetSurface>
  }
})
`,
  agent: `import React from 'react';
import { Button, WidgetSurface, defineWidget, useAgent } from '@chatter/ui';

export default defineWidget({
  controller() {
    const { ready, running, text, error, run, stop } = useAgent();
    return { ready, running, text, error, stop, start: () => run({
      input: 'Suggest one idea for a short creative writing exercise.',
      systemPrompt: 'Reply in two sentences.', maxTokens: 512,
    }) };
  },
  view(agent) {
    return (
      <WidgetSurface actions={agent.running && <Button onClick={agent.stop}>Stop</Button>}
        controls={<Button disabled={!agent.ready || agent.running}
          onClick={agent.start}>Suggest an exercise</Button>}>
        <div aria-busy={agent.running}>{agent.text}</div>
        {agent.error && agent.error !== 'ai_canceled' && <small role="alert">{agent.error}</small>}
      </WidgetSurface>
    );
  },
});
`,
  task: `import React from 'react';
import { Button, Select, WidgetSurface, defineWidget, useThemeStorage, useToolResource } from '@chatter/ui';

type Tasks = { tasks: { id: number; payload: string }[] };
type Result = {
  error?: string;
  latest_run?: { status: 'done' | 'error'; error: string | null } | null;
  last_success?: { result_text: string } | null;
};

export default defineWidget({
  controller() {
    const [id, setId, storage] = useThemeStorage('taskId', '');
    const list = useToolResource<Tasks>('get_my_tasks',
      { status: 'all', limit: 50, response_format: 'json' }, { scope: 'account' });
    const result = useToolResource<Result>('get_task_result', { task_id: Number(id) }, {
      scope: 'account', enabled: storage.ready && Boolean(id), live: true,
    });
    const options = (list.data?.tasks ?? []).map(task => ({
      value: String(task.id), label: task.payload.slice(0, 100),
    }));
    const text = result.data?.last_success?.result_text ?? '';
    return {
      id, options, ready: storage.ready, loading: list.loading, running: result.running,
      setId: (value: string) => setId(value), refresh: result.refresh,
      error: storage.error || result.error || result.data?.error || result.data?.latest_run?.error || list.error,
      pending: result.data?.latest_run === null, text: text.slice(0, 16000), truncated: text.length > 16000,
    };
  },
  view({ id, options, ready, loading, running, setId, refresh, error, pending, text, truncated }) {
    return (
      <WidgetSurface controls={<Select ariaLabel="Задача" placeholder="Выберите задачу"
        options={options} value={id} onChange={setId} disabled={!ready || !options.length} />}
        actions={<Button disabled={!id || running} onClick={refresh}>Обновить</Button>}>
        {text && <div>{text}{truncated && '… (показано начало)'}</div>}
        {error && <small role="alert">{error}</small>}
        {pending && <small>Задача ещё не выполнялась</small>}
        {!loading && !error && !options.length && <small>Сохранённых задач нет</small>}
      </WidgetSurface>
    );
  },
});
`,
};

export const WIDGET_GUIDES = {
  layout: `# Widget layout and interaction

## Choose the intended experience

Start with the user's goal. These are design directions, not required variants or new manifest flags. One defineWidget entry and controller can serve all placements.

- A playful or spatial object can draw freely with the overlay SDK. An overlay-only project needs no card or mini layouts. Check its motion and interactions on the intended surface.
- An everyday Chatter card can use the native components below. Design for the requested job and the sizes where it will be used. For a header or composer, choose one useful reading or action that fits.
- A workspace tool such as a notebook or dashboard can prioritize a resizable pane or a large screen. Use the extra room for lists, editing and details. In a narrow slot a concise summary or a cue to open the workspace can suffice. A full editor in miniature is unnecessary.

Chatter handles docking. The user can drag a card to a workspace edge or corner, choose Move to workspace in its menu, or expand the pane. useWidget()?.layout.placement is "workspace" in a pane. Use actual width and height to decide what fits, including in a narrow split. Keep ongoing work in controller().
For card size use useWidget()?.layout or a ref on your own root. Prefer the widgetViewport container queries below. Check short heights with menus, paused and end states open. Reserve room for actions or switch to a summary when the full scene cannot fit. For timed controls see sdk.testing before changing any timing for a test.

## Layout and controls

To match Chatter's design, use the shared controls below and the theme variables supplied by the host. Custom CSS can use var(--bg-primary), var(--text-primary), var(--accent) and font:var(--font-ui). See [the complete variable list and CSS example](docs/ui-components.md#theme-variables) for supported names and their purpose. These values follow Chatter's current light or dark theme.

- Start with WidgetSurface, WidgetRow and WidgetMetric from @chatter/ui. Put the primary input in WidgetSurface controls and compact actions such as Toggle in actions. The heading title and icon are optional.
- Use Select for choice lists, Button for actions, Toggle for confirmed binary state, and WidgetSlider for ranges. Label controls, including when a short layout hides a visible label. Native controls use the app's typography, colors and focus styles automatically. Share these components across placements and use widget CSS only for project-specific presentation.
Chatter owns the rectangle. The widget fills the available width and height and adapts its contents with responsive CSS. The host never resizes a widget to match its rendered contents. There is no mandatory full/mini renderer, no need to ask the host for a format, and no need to make separate apps for the four sizes.

Card presets in settings, window menus and preview are optional reference sizes:

| Size | Starting rectangle | Design guidance |
| --- | --- | --- |
| Mini | 96 × 72 px | Main useful reading/item and its primary action. Keep labels short. |
| Strip | 280 × 48 px | One horizontal row, concise readings and controls. |
| Compact | 180 × 120 px | Small card with the primary reading and a useful control group. |
| Full | 320 × 240 px initially | Full card with details and navigation. The user can enlarge it freely; there is no widget-specific maximum. |

These are starting rectangles and approximate design targets, not exact CSS breakpoints. Users can stretch widgets and the available screen or dock can constrain the rectangle. For a header card, consider intermediate sizes such as a wide shallow 196 × 64 slot. Judge space by both width and height. Keep essential actions available as labels and secondary details are reduced.

Use flex/grid and responsive container queries to rearrange the same components. Widget CSS media queries are scoped to the widget viewport; the named widgetViewport size container is also available. For example:

\`\`\`css
.device-card { display:flex; flex-direction:column; inline-size:100%; block-size:100%; min-inline-size:0; min-block-size:0; gap:8px; }
.device-card__body { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; flex:1; min-block-size:0; }
.device-card__controls { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
@container widgetViewport (max-height: 64px) and (min-width: 200px) {
  .device-card { flex-direction:row; align-items:center; }
  .device-card__body { display:flex; align-items:center; }
}
@container widgetViewport (max-width: 140px) {
  .device-card__body { grid-template-columns:minmax(0,1fr); }
  .device-card__secondary { display:none; }
}
\`\`\`

- useWidget()?.layout.width and height are read-only actual geometry when JS needs it. Render responsively from those values or CSS queries. Old shape/placement fields remain compatibility metadata, not separate renderers you must implement.
- Do not derive a desired outer size from content or send geometry requests. Legacy widget.json defaultSize/sizing do not control the host rectangle; new widgets start with Chatter's full preset. The SDK reports fixed sizing.
- Fill the assigned rectangle. A long list/body gets its own flexible scroll region; it must not grow or shrink the host. WidgetSurface supplies native styling and simple layout helpers; custom content still needs responsive CSS.
- The same entry and SDK work inside Chatter and on the desktop. Users choose placement and size. Do not branch into a different data implementation for an external window.
- When undocked, the card expands to its floating size. The view adapts to it. Keep in-flight tool requests and current values in controller(). Use useThemeStorage for durable values and await meta.flush() when an action must finish saving before closing.

## Interaction and overflow

- Decide the useful job of each size before writing it. A smaller widget should preserve the main reading or item and the action the user needs. A status badge, refresh control and total count alone are appropriate only when they fulfil the requested purpose. Remove secondary labels and decoration before removing the useful content.
- For a collection, keep every loaded item reachable. In a small preview, show one item with labelled Previous/Next controls and its position among the loaded items. In a full card, normally render the loaded list in a scrollable region. Slicing the array silently is not scrolling. If data is paginated, distinguish loaded items, total items and the current page; a total count is not an unread count unless the source says so.
- Give the actual scrolling region min-height:0 and overflow-y:auto inside a bounded flex/grid layout. Keep headers and primary actions outside it. Avoid competing outer and inner scrollbars. Keep the list bounded by the assigned rectangle; content must never change the host size.
- Controls with the same role in one toolbar should use the same box size and aligned centers. A compact account/device badge can be a single initial with a full-name tooltip and accessible name. Give it a fixed flex basis so it cannot stretch into an empty button. Do not duplicate the initial beside the same name. Keep Select addresses/labels on one line with ellipsis and keep its trigger proportional to adjacent controls.
- Make icon actions recognizable and label them with title and aria-label. Refresh rereads data; Previous/Next changes the displayed item; Expand/Collapse changes the content view. These are distinct actions. Preserve the selected item when returning from its details. Disable navigation at the ends or make wrapping explicit.
- Chatter does not automatically expand arbitrary custom content into a reader. Implement the detail view and an obvious Back/Close action. A dialog or popover may escape the embedded card inside the current application window, but cannot extend beyond a separate Windows window or resize it automatically. Provide a usable reader for that window's available space rather than assuming it has the main chat viewport.

Use SortableList from @chatter/ui for reorderable cards and rows (docs/drag-and-drop.md).
Use VirtualList for long lists. It owns scrolling. Give it flex:1 and min-height:0 under the toolbar.
Use useTools and ToolViewport for existing tools (docs/tool-surfaces.md). The host manages the widget's
workspace placement. A drag inside a widget reorders its own content.

For a collection, use a flex column filling the assigned height, a nonshrinking toolbar, and a body with flex:1, min-height:0 and overflow-y:auto. Share its row component with the small item preview. Do not silently discard items to make them fit.
`,
  spatial: `# Widget layers and navigation

## Choosing a simulation API

These are @chatter/ui imports available in defineWidget.controller() for App.tsx cards too. Before writing your own pathfinder, read the matching example with read_file({file_path: sdk.nativeEffects, ...sdk.sections.createCrowd}). Use the actual path and numbers from this result.

- Multiple residents walking around obstacles, queuing or sharing narrow passages: createCrowd. Keep one crowd in the controller, call step(dt) in useFrame (seconds), give agents distinct goals and send compact positions to view(). Choose the queue slots and service rules in your widget.
- One local route or collision map: useSpace. Travel across maps: world.travelBetween. Physical constraints: createPhysics. Ropes, webs and vines: world.createNetwork. Select the corresponding sdk.sections entry.

- Moving object: SpatialObject with draggable handles capture. Use onInteraction for clicks and ref.current?.travelTo(anchor, {movement:'direct', arcHeight:40, speed:700}) for a single hop over other objects. Pass the live message anchor. The SDK tracks it while scrolling and keeps the landing attached. No per-frame publishing or gesture offsets needed.
- Several copies sharing one moving object: let each publish its own SpatialObject with public properties. Choose one controller to draw the shared object for the whole trip. See "One shared prop" in docs/channels.md. Try installing a third copy during motion and removing the first.
- Flexible strands, webs and fabric: world.createNetwork() in SharedRuntime handles constraints, impulses and damping. For a mesh that springs back use {shapeMemory:0.03, damping:10, iterations:2} in local coordinates. Pin fixed edges with net.pin(). Keep the grip clear of toolbar buttons, which have priority over useInteraction. See "Flexible links, ropes and nets".
- For particles flowing out of a window use one SharedRuntime and publish positions. AttachedWindow with an owner id takes offsets from that window and tracks its movement, minimization and occlusion. For particles settling on the desktop, draw in the desktop wrapper using fromScreen in each view. Allow enough space below the emitter when drawing only inside Chatter.

For a local map or pixel world use useSpace in controller(). It handles weighted paths, solid shapes, trip cancellation and projection through space.viewport. To share an entrance or a growing vine see [local navigation and collisions](docs/native-effects.md#local-coordinates-paths-and-collision-shapes). Keep the map private. Publish only the points or shapes that other extensions need.
For one trip across maps use world.travelBetween. For connections between anchors use [transitions](docs/native-effects.md#transitions-between-anchors). Discover shared paths with world.transitions(). Offer missing ones with build.propose in world.planRoute. Build only a selected proposal, then replan.
For a moving companion use travelTo with acceleration, braking, gaits and onMotion. For plants and resources use useNeeds. For object actions shared across projects see useInteractions and world.nearestInteraction in docs/native-effects.md.
For autonomous choices, memory and interruptions, use useBehavior in controller() or SharedRuntime. See [autonomous actions](docs/native-effects.md#autonomous-actions-and-reactions). Keep behavior in the controller across view changes.

## Standalone spatial effects

Keep one SpatialObject mounted with depth="auto", anchorLoss="hold" and a stable id. Use the same view in WindowOverlay and DesktopOverlay for desktop access. Set width and height in screen units. In the controller choose a visible external ledge with world.nearestWindowEdge({x,y,size:{width,height}}) and fly with ref.current?.travelTo(hit.anchor,{movement:'fly'}) when a hit exists. The SDK handles pointer capture, layers and tracking. Direct local CSS imports work in visual layers.

Use inspect_ui({action:"open",surface:"widget",id:"my-widget",preset:"workspace"}) to inspect the effect in a sample chat. Open settings there to try a transition. A quick suggest_widget({id,screenshots:"full"}) also shows the demo. Desktop windows require a live test with permission. Keep the effects entry when testing.

For standalone graphics use shell.entry "effects.tsx" and export SharedRuntime and the desired layers. A card can also export named layers directly from App.tsx alongside its default defineWidget. Its controller() is already the shared controller. Read its returned data from useShared()?.state in a layer. Keep controller logic out of view().

Both use the [native effects SDK](docs/native-effects.md) with the same Background, Foreground, ContentOverlay, SettingsOverlay, WindowOverlay, DesktopOverlay and DesktopWallpaper as themes. For an optional bundled background use DesktopWallpaper with desktop permission. For a separate live wallpaper switch to get_theme_docs. Keep the widget manifest free of wallpaper:true. For a draggable object use SpatialObject in WindowOverlay. Export that component as DesktopOverlay too only when requested. This requires desktop permission. Controllers can also move visible message bubbles via ui.transform and ui.release, one owner per bubble. Put world.query, world.attach and useWorldObject in the controller. Share only public geometry and properties. Use channels for explicit messages to other projects.
`,
  services: `# Data, agents and tasks in widgets

## SDK and files

Read [the component reference](docs/ui-components.md) and the generated chatter-ui.d.ts for the shared controls. In view(), read layout with useWidget() and individual workspace values with useChatterState({select:s=>s.dark}). Keep useConversation() in the component showing the conversation. For long file lists, logs or custom feeds use VirtualList from @chatter/ui with items, getKey and renderItem. For chat history, pass its result to <MessageList conversation={chat} Message={Message}/> from @chatter/ui. Message receives {id,message}. The list loads on demand and virtualizes distant rows by default.
The shared chat and settings controllers use the app's normal permissions, scope checks and action guards. A widget can display useNotifications() and useConfirmations() data while Chatter handles its native notification and approval UI.

Additional browser libraries use the same host preparation as shells. See docs/packages.md. get_widget_docs returns packages.builtins and packages.downloadsAllowed. The global download switch is in Settings > Shells.

In view(), a d20 indicator can use useDice() from @chatter/ui for enabled/value/status/rolling/mode and setMode()/cycleMode(). It reuses the native chat roll and selector. See docs/chat-sdk.md for states and availability.

In view(), a speech indicator can read useSpeech().status and useSpeechLevel(messageId?) from @chatter/ui. Desktop, taskbar and tray widgets follow the current conversation in the main Chatter window. Render a resting state for null, including with a system voice that provides no audio samples. A silent sample can be zero. Pause, resume and stop are available in the main Chatter window. See [chat SDK](docs/chat-sdk.md).

A visible installed widget is identifiable by name, projectId and instanceId. To publish optional public JSON or local rectangles to a native theme, call useProperties and useRegions inside view() (docs/channels.md).
For an interactive object, set id and properties on SpatialObject to publish its current bounds automatically, including while dragging. For a custom drawing publish via useWorldObject instead. Register useChannel in SharedRuntime. Find a matching object with world.query({ kind: 'object', excludeSelf: true, properties: { habitat: 'pond' } }). When pond?.peer is present, await channels.emit('fishing', 'catch', payload, pond) addresses that exact copy. See docs/channels.md for retries and multiple instances.
The peer on a visible card anchor belongs to its view. If another extension checks that exact peer, send and receive those channel events in the view. A controller channel can have a different peer for the same instanceId.
For direct events between widgets, shells and native themes, use useChannel and channels from @chatter/ui. See [channels](docs/channels.md).
To expose an action to the main chat, use useThemeTools. See [custom tools](docs/custom-tools.md). Place an existing native tool in the widget with ToolViewport. See [native tool surfaces](docs/tool-surfaces.md). For widget-local sound or music, use useThemeAudio with project assets and the app's shared effect preferences. See [effects and audio](docs/effects.md).

### Direct tools and local state

In controller(), use useToolCatalog() to look up original tool names and argument schemas. useTool(name, {scope:'account'}).run(args) performs an account action. useToolResource(name,args,{scope:'account',enabled,intervalMs}) refreshes a read while visible. For a tool bound to the open conversation use {scope:'chat'}. Account permissions and standard confirmations apply. A tool call returns {ok:true,value} or {ok:false,error}. Check the tool-specific status inside value. [Tool reference](docs/runtime-tools.md)

useThemeStorage(key, initial) returns [value, setValue, meta] for JSON saved locally in this widget instance and account. Wait for meta.ready before acting on a saved selection or deciding that data is missing. To cache a local lookup across launches, save its successful value, query inputs and timestamp together; choose the refresh policy the user requested. A server-owned resource already has an authoritative source and can be reread on mount.

### AI inside a widget

Use useAgent() in controller(). It stays active between projections. Return display fields and named start and stop actions. It uses the account's model access and quota. Supply the input and any system instructions explicitly. Render the streamed agent.text and agent.status immediately. agent.reasoning is an optional provider stream. Use agent.stop() to cancel the current request and keep partial output, or agent.clear() to cancel and reset the display. Start requests from a user action or an explicitly enabled routine.

For a complete streaming example read sdk.examples.agent.

agent.run(options, signal?) returns {ok:true,value:{text,aborted,usage}} or {ok:false,error}. For a text-only request you can set name, modelId, reasoningLevel and maxTokens and display streamed text and reasoning. For an agent that needs tools, pass tools (names from the available catalog) and optionally maxLoops (1–50, default 20). Tool runs follow the runtime tool permissions and confirmations and deliver the answer on completion. See docs/ai.md for supported options. One hook runs one request at a time; stop() cancels it.

For predicate probabilities use useDecision().run({input,questions}) with questions as [{id,question}]. For owned images use useImageGenerator().generate({prompt,aspectRatio,references}) and display image.preview.source. These controllers also expose stop() and clear(). [The AI guide](docs/ai.md) and ai-sdk.d.ts define their results, status fields and provider limits.

### Displaying a background task

Use schedule_task once during setup when the work should run on the server. With response_format:"json", a successful call returns task_id and next_run_at (Unix seconds). Keep the ID with useThemeStorage, or choose an existing task from get_my_tasks({response_format:"json"}). A regular chat can use target_chat_id "current_chat" in its own personal conversation. A global widget that sets up delivery supplies a specific personal chat ID or uses target_mode "new_chat". Use get_my_tasks and update_my_task when editing an existing schedule. For a widget-only AI result, choose task_type "ai_instruction", notify_mode "never" and describe the result to save in payload. The scheduler records the final result without posting a chat message. last_success contains the latest successful output even when a later run failed; latest_run reports that failure.

The example at sdk.examples.task reads the current result and lets the user choose a different task. live:true rereads after a matching server change or reconnection. refresh() reads the result again. Scheduling, executing a task and sending a message are separate actions.
`,
};
