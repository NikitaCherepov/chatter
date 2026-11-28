export const CUSTOM_TOOLS_GUIDE = `# Custom theme tools

Import useThemeTools and ThemeTool from @chatter/ui. Call the hook once in a persistent root.
It registers an array of {name,description,parameters,execute}. parameters is an object JSON Schema;
execute(args,{chatId,signal}) returns a JSON-serializable value or a Promise. Throw to report failure.
Handlers use the latest render values. Reuse stable definitions; changing the schema changes registrationId.

useThemeTools([{name:'set_light',description:'Set the local scene lighting',
 parameters:{type:'object',properties:{brightness:{type:'number',minimum:0,maximum:1}},required:['brightness'],additionalProperties:false},
 execute:async(args,{signal})=>{if(signal.aborted)throw Error('canceled');setBrightness(args.brightness);return {brightness:args.brightness};}}]);

The model discovers these through list_theme_tools, then calls call_theme_tool with the returned
registrationId, name and args. The server validates the schema before dispatch. No dynamic system
prompt injection or backend theme-code execution. Only the visible ready shell in the originating
chat can execute. Desktop offline, hidden/replaced shell, stale registration, invalid arguments and
handler errors produce errors. No registration means no custom tools are available.

Handlers receive AbortSignal when the chat/account changes, registration is removed or the call
expires. Honor it before side effects and in long operations. There is a 30-second execution timeout;
start longer animations as local jobs and expose a status tool. Completed side effects cannot be
rolled back by cancellation. On unmount the hook unregisters. React StrictMode cleanup is supported.

Up to 64 tools, 64,000 characters of manifest/arguments/result, 16 in-flight calls. Use JSON results,
not functions, DOM nodes, binary assets or secrets. Custom tools have the same limited capabilities
as theme code; they do not grant filesystem, network or arbitrary application privileges. They do
not bypass existing SDK permissions/confirmations. Theme effects are local, not multiplayer sync.
Tools are optional; no theme UI or preset is required. Keep reusable handlers in separate modules.
`;
