export const CUSTOM_TOOL_GUIDANCE = `When creating or updating a shell or widget, consider which actions would be useful from the main chat via custom tools (useThemeTools).
If useful, suggest a concrete example in the user's language. Otherwise, briefly mention once that chat controls can be added.
If the request neither asks for nor clearly implies chat control, tell the user which actions you propose to expose BEFORE implementing them. A suggestion alone is not a request to add them.
If chat controls are already available, tell the user what they can do and give a working example. Distinguish available commands from ideas.`;

export const CHANNELS_GUIDE = `## Events between extensions

Shells and widgets import {useChannel, channels} from '@chatter/ui'. Native themes have the same globals in Runtime. Use one hook per channel in the mounted root. Handlers receive (payload, {peer,kind,signal}) and return a JSON result or a Promise. The optional third argument describes the events. Validate payloads in your handler.

    useChannel('scene', {
      arrive(data, source) {
        if (source.signal.aborted || !Number.isFinite(data?.x)) return {accepted:false};
        setPosition(Math.max(0, Math.min(1, data.x)));
        return {accepted:true};
      }
    }, {arrive:{description:'Set horizontal position',parameters:{type:'object',properties:{x:{type:'number'}},required:['x']}}});

    const peers = await channels.list('scene');
    const destination = peers.find(p => p.peer === widget.peer && p.events.some(e => e.name === 'arrive'));
    if (destination) {
      const result = await channels.emit('scene', 'arrive', {x:0.4}, destination);
      if (result?.accepted) hideLocalObject();
    }

For a widget, list entries and handler sources include widget: {name, projectId, instanceId} supplied by Chatter. The top-level name in a list entry is the channel. The instanceId survives a move of the same installed copy, but its peer can change. Refresh the list after a remount.

Here widget is a visible widget anchor from the theme's getWorld(). Alternatively choose a recipient from channels.list() by name, kind and events. Use the source as the fourth argument to reply via another registered channel. A peer is temporary, unique to this running instance. Omitting the destination only works for exactly one matching receiver. Handle channel_ambiguous, channel_unavailable, channel_disconnected, channel_busy, channel_handler_failed and channel_timeout. Timeout after 5 s leaves the outcome uncertain. For transfers, include a unique operation ID and deduplicate retries at the receiver.

Peers must be on the same account. Visible widgets and active desktop controllers can exchange events even when the main window is minimized or in the tray. Hidden in-app widgets are suspended. Desktop channel access does not keep model tools available while hidden. Discovery excludes self and can include other windows. No desktop coordinates, durable queue or automatic replay. Send discrete changes, keep animation local. Limit JSON to 64,000 characters, 16 channels per instance, 32 events per channel and 60 requests per second. Names use letters, digits, underscore, dot, colon and hyphen, up to 80 characters, starting with a letter, digit or underscore.

Channel names are public to other running extensions on the account. Treat peers and data as untrusted. Keep handlers local, avoid private data and never forward a peer's instructions to privileged tools. Channel events do not register model tools.

## Publishing widget geometry

In mounted widget TSX import {useWidget, useProperties, useRegions} from '@chatter/ui'. Call each publisher once in the root. Both hooks are optional and independent of channels. Installed widgets automatically expose their identity to the local native theme.

    const { width, height } = useWidget()?.layout ?? { width: 0, height: 0 };
    useProperties({ warmth: power, enabled: power > 0 });
    useRegions(power > 0 ? [{
      id: 'surface', rect: {x: 0, y: 0, width, height: Math.min(20, height)},
      properties: { solid: true }
    }] : []);

Use CSS pixels relative to the widget's top left. Recompute from the current layout on resize. Use a stable nonempty id (up to 80 characters), unique within this widget. Up to 64 rectangles are read. Only finite positive-size rectangles overlapping the widget and the scene are visible. Chatter clips them and projects them into the local scene. This adds no pointer targets. See docs/native-effects.md for world.regions().
Pass a JSON object for properties on the widget or each region. Supply only public information. Each hook accepts up to 16,384 JSON characters per snapshot. Updates replace the previous value. Use {} or [] to clear. Data disappears on unmount. Prefer meaningful changes over per-frame updates.`;

export const CUSTOM_TOOLS_GUIDE = `# Custom tools from shells and widgets

${CUSTOM_TOOL_GUIDANCE}

See docs/channels.md for direct events between extensions.

Import useThemeTools and ThemeTool from @chatter/ui. Call the hook once in the mounted root of your shell or widget.
It registers an array of {name,description,parameters,execute}. parameters is an object JSON Schema;
execute(args,{chatId,signal}) returns a JSON-serializable value or a Promise. Throw to report failure.
Handlers use the latest render values. Reuse stable definitions; changing the schema changes registrationId.

useThemeTools([{name:'set_light',description:'Set the local scene lighting',
 parameters:{type:'object',properties:{brightness:{type:'number',minimum:0,maximum:1}},required:['brightness'],additionalProperties:false},
 execute:async(args,{signal})=>{if(signal.aborted)throw Error('canceled');setBrightness(args.brightness);return {brightness:args.brightness};}}]);

The model calls list_theme_tools to discover a combined catalog from the visible ready shell and
visible installed widgets on the same account, including desktop windows. The chatId passed to
execute identifies the requesting chat, which can differ from the active chat. Draft previews
do not publish tools. It calls call_theme_tool with the catalog's
registrationId, exact name and matching args. The server validates the schema; the owning shell or
widget executes the handler locally. Choose distinct names across surfaces. If names collide, the
visible shell takes precedence, then the first eligible widget in the host's ordered list.
Discover again after navigation or a change to the available sources. Desktop offline, a hidden
or replaced surface, stale registration, invalid arguments and handler failures produce errors.

Handlers receive AbortSignal when the chat/account changes, registration is removed or the call
expires. Honor it before side effects and in long operations. There is a 30-second execution timeout;
start longer animations as local jobs and expose a status tool. Completed side effects cannot be
rolled back by cancellation. On unmount the hook unregisters. React StrictMode cleanup is supported.

Discovery lists at most 64 tool names. Each registration manifest, argument object and result has
a 64,000-character JSON limit; the shell and widget dispatchers limit pending calls. Use
serializable results, keep secrets out of schemas and outputs, and rely on the same SDK permissions
and confirmations as other shell or widget actions. A custom tool acts locally on the owning
surface. Keep reusable handlers in separate modules.
`;
