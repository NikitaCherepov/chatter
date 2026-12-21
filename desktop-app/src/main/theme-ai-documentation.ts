export const THEME_AI_GUIDE = `# AI generation in themes and widgets

Use useAgent and useImageGenerator from @chatter/ui. These are headless controllers: your
theme or widget owns the controls, progress display, result rendering and placement. Call them from a
user action or user-requested/enabled automation (timers, events, scenario decisions); a new
click is not required for every cycle. Do not start incidental requests on every render or
merely because a view mounted. Generations use the account's configured
providers, access rules and quota/billing. Availability depends on server configuration.
Both the backend and desktop must support this API. The request deadline is 10 minutes;
an upstream provider may have its own earlier deadline. No network credentials enter the theme.

## Independent agent

const agent = useAgent();
const answer = await agent.run({
  systemPrompt:'Invent a fictional character. Return a concise biography.',
  input:'A retired skyship navigator', modelId:null, reasoningLevel:'low', maxTokens:4096
});
if (answer.ok) console.log(answer.value.text);
// agent.ready, running, text, reasoning, status, result, error
// agent.stop(); agent.clear();

text and reasoning accumulate while streaming; result contains text, aborted and usage after
completion. run returns SettingsResult<ThemeAgentResult> ({ok:true,value} or {ok:false,error}).
One hook runs one job at a time; repeated clicks return ai_busy. Each hook owns its output.
Pass an AbortSignal as the second argument to run(options, signal) to cancel that call only.
stop preserves partial output. Unmounting or changing server/account/theme scope cancels the
job; late results never enter a different scope. clear cancels and clears local output.

runAgent is independent of the main conversation: it does not create or modify chats, copy
their history, change the selected model/prompt/persona, or send a message. Supply the input
and systemPrompt explicitly. Omit modelId to use the account's preferred model (or auto);
null explicitly requests auto routing. An explicit model must be available to this account.
reasoningLevel is optional. maxTokens
is an optional output ceiling (256..65536), still subject to provider/model capabilities.
Omit tools or use [] to run the streaming, tool-free agent.
For a visible character chat, deliberately use the prompt/chat SDK after success;
see docs/character-chats.md. Prompt and instruction SDK editors expose streaming and stop via their generation controller; see docs/settings-sdk.md. Their existing final result shapes remain unchanged.

## Private agent history in installed themes

const sessions = useAgentSessions(); // @chatter/ui
const previous = await sessions.get('game42:pilot');
const next = await agent.run({
  sessionId:'game42:pilot', requestId:'turn17', systemPrompt:'You are the pilot.',
  input:'Since the last turn: the engine stopped. Choose your action.'
});
if (next.ok) console.log(next.value.session);

A session belongs to this account and installed theme. Use a distinct sessionId for each
game and character. Neither previews with sample data nor widgets can access sessions.
Both IDs accept 1..160 ASCII letters, digits, dot, underscore, colon and hyphen. The optional
requestId identifies one logical turn. Reuse it only when retrying the same request.
Keep the system prompt stable and send only new observations in input. The server persists
input and assistant text on success and manages context compaction. Provider caching varies.
During history summarization status is context.compacting. After saving the summary it
changes to context.compacted and the reply gets a fresh timeout. Stopping a reply keeps
the completed summary but adds no incomplete turn. Use stop() for manual cancellation.
No nonempty tools or scope. Without sessionId each run remains independent.
Result.session reports turnCount, contextTokens and totalTokens. On older servers check
sessions.get before running. A response without session metadata cannot confirm persistence.

sessions.get(id) resolves to {session,turns,more}. A missing session returns session:null.
Turns are chronological, use sessions.get(id, turns[0].id) for earlier pages when more.
sessions.clear(id) clears history, sessions.remove(id) deletes the session. Both resolve to
{ok:true}. All three reject on errors. Confirm destructive actions with the user.
The account owner can inspect or remove these sessions in Settings. Never include secrets.

## Agent with tools

Pass a nonempty array of tool names and optionally maxLoops (1–50, default 20):

const controller = new AbortController();
const outcome = await agent.run({
  input:'Look up the current humidity using the authorized device-reading tool.',
  tools:['get_smart_devices'], maxLoops:3,
}, controller.signal);

The SDK uses the same spawn_subagent executor and account quotas, eligible tool catalog, feature
flags and approvals as an ordinary tool invocation. Installed widgets default to account
scope; pass scope:'chat' to apply the current conversation's permissions. Themes use chat
scope. A chat-scoped run is canceled if its conversation changes.

The tool executor returns the final answer and usage with toolsGranted and toolsRejected,
without incremental text or reasoning. Recursive agent tools are rejected. The executor
uses the saved subagent model and reasoning setting, with the same model access checks
and automatic fallback for removed models as subagents launched from chat. The request
does not accept name, modelId, reasoningLevel or maxTokens; supplying
one returns ai_tool_option_unavailable with the option name. systemPrompt has a limit of
16,384 characters, and the complete tool request must fit the normal runtime payload limit.
maxLoops and scope apply only when the options include tool names.

## Registered specialist

Both widgets and shells can call a specialist with the ordinary runtime tool hook:

const specialist = useTool('invoke_subagent');
// Inside a user action, with agentName selected from the current catalog:
const outcome = await specialist.run({agent: agentName, task: instruction});

useToolCatalog() provides the allowed names in the invoke_subagent tool's
function.parameters.properties.agent.enum. The specialist supplies its own prompt, tools
and iteration limits. It uses the account's subagent model and reasoning preferences.
Choose useAgent().run({input, tools, maxLoops}) when the caller should set the tool list
and iteration budget. Both follow the permissions of the selected runtime scope.

## Generate an image

const images = useImageGenerator();
const generated = await images.generate({prompt:'Portrait of a skyship navigator',aspectRatio:'1:1'});
if (generated.ok) {
  const image = generated.value;
  // <img src={image.preview.source}/> -- authenticated network access is not needed.
  // Set an avatar with prompts.setImage(id,{base64:image.preview.base64,mimeType:image.preview.mimeType})
  // or personas.setImage(id,...) from the existing library controllers.
  // Or use firstMessage:{images:[{url:image.url}]} when explicitly creating a character chat.
}
// images.ready, running, status, image, error; images.stop(); images.clear();

generate returns SettingsResult<ThemeGeneratedImage>. image includes assetId, owned url,
mimeType, dimensions, promptUsed and preview:{source,base64,mimeType,width,height}.
The original is registered in the normal media store. preview is a WebP up to 1024px, suitable
for rendering and existing avatar setters; url identifies the full original for chat APIs.
Do not put the server URL directly in an isolated <img>; render preview.source instead.
Nothing is posted or applied automatically. references optionally accepts up to four owned
image URLs already registered on this server; external URLs/data URLs are not accepted.
Images start as temporary assets (normal unused-media cleanup, currently about one hour).
Using them in an avatar or chat uses existing persistent media references. Saving a URL in
theme storage alone does not retain the original. Quotas apply even if a generated image is
later discarded; canceling is best effort and does not undo completed provider work.

## HTML / lower-level API

const key = 'character-biography'; // unique among this view's pending requests
const pending = chatter.runAgent({input:'Write a biography'}, event => {
  // event.type: text | reasoning | status; event.text is a delta for text/reasoning.
}, key);
// Wire this to a Stop control while pending is still running.
const stop = () => chatter.cancelAiRequest(key);
const result = await pending; // Rejects with ai_canceled if stopped.
const image = await chatter.generateImage({prompt:'A portrait'}, undefined, 'portrait');

Raw methods return the result directly and reject on errors. Supply a request key to cancel
them; use unique keys for simultaneous jobs. The bridge accepts at most four pending requests
per view (shared with settings/documents), scopes them to the current account/server/theme,
and cancels work when the view is destroyed. Hidden staging views cannot start generation.
The raw chatter.runAgent method supports streaming generation without tools. Use the React
useAgent controller for tool-backed runs, or call spawn_subagent through the runtime tool API.
See ai-sdk.d.ts and theme-ai-types.d.ts for exact signatures. Settings requests including
generatePrompt also have a 10-minute deadline; timeout/cancellation now aborts the HTTP call.

## Automation and local mechanics

A mounted shell or widget may orchestrate user-enabled timer or event-driven AI decisions with useDecision,
useAgent or the lower-level chatter.runDecision/runAgent APIs. Keep a loop's calls sequential,
handle failures and stop scheduling when disabled or disposed. Respect simulation pause and
visibility when those are part of the theme's behavior; raw JavaScript timers do not do this
for you. Unless using sessionId, runAgent does not inherit conversation history; supply its input
explicitly. Omit tools for pure generation, or pass eligible tools through the React useAgent
controller when a task needs them.
A custom module Worker does not receive React hooks or window.chatter automatically; its
mechanics and any bridge to the shell are authored by the theme. No external scheduler is
required for local routines. Use the server's schedule_task tool for explicitly configured execution and delivery when Desktop is closed. See WIDGETS.md in the widget workspace for the distinction.

## Predicate decisions

const decision = useDecision(); // from @chatter/ui
const result = await decision.run({input:'A guest waves at the bartender',questions:[
 {id:'greeting',question:'Is the guest greeting the bartender?'}
]});
if(result.ok && result.value.answers[0].probability > 0.8) showGreeting();
// decision.probabilities.greeting, ready/running/result/error, stop(), clear()

This calls the server-configured Decision model, not the conversation model. Each probability
is independently in [0,1]; answers need not sum to one. The SDK returns probabilities; the theme
authors sampling, thresholds and action execution, including in its enabled automation. Supply 1-20 unique question IDs
(lowercase letters/digits/underscore, starts with a letter), max 64 characters; question max 1000
characters; JSON input max 120000 characters. Calls share the existing AI request cancellation
and scope ownership. They consume normal quota and may return decision_unavailable when the
server has no configured Decision provider. Never use inference to bypass SDK permissions or
approvals. Start from a user action or enabled automation, not on every render; debounce event-driven classification.
`;
