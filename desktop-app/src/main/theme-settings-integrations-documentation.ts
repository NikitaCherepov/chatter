/** Focused guides for the remaining native SettingsModal capabilities. */
export const SETTINGS_INTEGRATION_GUIDES: Record<string, string> = {
  'settings-integrations.md': `# All settings sections through the headless SDK

Read settings-sdk.md for shared drafts and lifecycle. Every native SettingsModal section is
available to a theme. None requires switching to the native interface. Billing remains the
same unavailable placeholder as the native app; it has no payment actions.

## Choose a controller

| Section | React controller | Main capabilities |
| --- | --- | --- |
| account | useSettingsSection('account') + useSettingsApi('account') | name/timezone, password/login changes |
| personas / prompt | usePersonas / usePrompts and their editors | see settings-profiles.md |
| memory | useSettingsApi('memory') / useSettingsResource | see settings-operations.md |
| limits / agents | useSettingsResource | quota/catalog, scalar settings via useSettingsSection |
| voice / browser / app / intuition | useSettingsSection; domain hooks where documented | existing fields and actions |
| models | useModelsSettings(), useModelSettings(modelId) | seven generation parameters, supportedParameters, reset |
| restrictions | useRestrictions() | editable feature flags; true means the named capability is disabled |
| autoConfirmation | useAutoConfirmation('pc' or 'servers') | separate profiles, custom thresholds, server overrides |
| macros / pc / servers / sshkeys / runbooks | see settings-automation.md | libraries, forms and operations |
| mcp / mail / smart_home / connections | see settings-connections.md | connection editors and discovery |
| data | useDataImport() | see settings-import.md |
| chatLayout | useChatLayoutsSettings(), useChatLayoutEditor(id?) | save/activate/remove/preview layouts |
| admin | useAdminSettings() | ChatGPT OAuth connection list/add/reconnect; administrators only |
| about | useAboutSettings() | app version, update check, trusted links |
| billing | useSettingsPanel('billing') | available:false, messageKey for the native placeholder |

## Common collections and actions

useSettingsPanel(section) is the common controller; named collection hooks are aliases.
It returns data, loading, busy, error, progress, refresh(), clearError(), cancel(), actions.
The exact data/action types live in settings-integrations-sdk.d.ts and
settings-integrations-contract.d.ts. Read only the relevant section rather than implementing
raw request dispatch. Do not render the requests descriptor list as UI or call every operation:
some operations require an existing entity, parameters or an explicit user decision.

const library = useMacros();
if (library.loading) return <Spinner/>;
if (library.error) return <Retry error={library.error} onRetry={library.refresh}/>;
return library.data?.items.map(item => <MyCard key={item.id} item={item}
  onDelete={() => setDeleteCandidate(item)}/>);
// After the theme's own confirmation dialog:
const result = await library.actions.remove({id: candidate.id, confirmed:true});
if (!result.ok) showError(result.error);

Actions return {ok:true,value} or {ok:false,error}. Successful writes receive the refreshed
canonical state into the shared collection automatically. data is undefined while loading.
progress is null or {phase,message?,done?,total?}; show it only when present. cancel() cancels
pending bridge requests, not a rollback of a write already committed or of an installed package.

Entity editors provide draft, saved, dirty, conflict, errors, bind(key), set, replace, save,
submit, discard, rebase, loading, busy, error and library. Save is explicit; discard never writes.
Creation IDs are retained so later saves update the same entity. Use a stable custom key for
independent simultaneous new forms. Repeated cards/fields/footers belong in theme-owned shared
components. Do not regenerate controllers or copy loading/error/save effects per tab.

function MacroForm({id}:{id?:number}) {
 const form=useMacroEditor(id);
 return <form onSubmit={form.submit}>
  <input {...form.bind('title')}/>
  <textarea value={form.draft?.commands.join('\n')??''}
   onChange={e=>form.set('commands',e.target.value.split('\n'))}/>
  <MyFormFooter controller={form}/>
 </form>;
}

Only render the editors your design needs. Labels, markup, dialogs, icons, layout and animation
remain theme-owned. Existing SDK/host validation and role restrictions still apply.

## Models, layouts and administration

useModelSettings(id).bind(parameter) handles optional numeric parameters: blank means null
(provider default), not the string "". supportedParameters is on item; unsupported knobs should
not be invented. Temperature/top-p/penalties and integer limits use the same native ranges.
reset() is a user-confirmed reset action; ask first. Reasoning selection remains useModels()
in chat-sdk.md/session.md; generation defaults are a separate section.

useChatLayoutEditor(id?) keeps a profile draft, preview()/cancelPreview(), save({apply?:true}).
Its library.actions.activate({id,revision}) accepts id:null for the default layout. Removal
requires {id,revision,confirmed:true}. The returned catalog revision is used for activate/remove;
a profile's own revision is used for save. Preview changes the real host layout, not a second
simulated copy. It does not save anything until the user chooses Save/Apply.

useAdminSettings().actions.authorize({id?}) opens the existing trusted OAuth flow; credentials
stay in the host. Afterwards refresh the list. No admin section is offered to non-admin users.
useAboutSettings().actions.checkUpdates({}) returns the updater's available/disabled/error
status; openLink({id}) opens only one of data.links. Do not fabricate URLs from arbitrary input.

HTML themes use chatter.requestSettings(section,operation,params) directly and render results
in their own markup. Success returns the operation result (not the React {ok,value} wrapper).
See runtime.md for isolated bridge subscriptions and real-user gesture requirements.
`,
  'settings-automation.md': `# Automation settings

Start with settings-integrations.md. Collections use shared loading/actions; editor hooks own
shared drafts and validation. All controls and confirmation dialogs are drawn by the theme.

## Macro and runbook libraries

useMacros(): data.items, data.canExecute. useMacroEditor(id?,key?) edits title, description,
commands:string[], enabled, pinned, return_output. actions.explain({id}) explains saved commands;
actions.describe({commands,title?,description?}) suggests metadata without saving it.
actions.execute({id,confirmed:true}) runs only an existing saved macro on this PC, using the
native executor; no arbitrary command array is accepted for execution. Respect canExecute.

useRunbooks(): data.items with scope:'personal'|'public' and canEdit; data.canPublish and
commandToolsEnabled. useRunbookEditor(id?,{public?,key?}) edits the appropriate scope. Public
and personal records may have identical IDs; always preserve scope. remove({id,public?,confirmed:true}),
publish({id,confirmed:true}) and copy({id}) act on the saved library; copy imports a public
record into the personal library. Publishing/public edits require the native administrator role.
extractCommands({content}), reviewCommands({id,public?}) and server attachRunbook are available
only if commandToolsEnabled; this native feature is currently disabled. Do not show them when
false. Saving text while command tools are disabled preserves existing hidden commands.

## PC permissions and automatic confirmation

usePcSettings() edits fs_scan_enabled, file_read_enabled, auto_approve_all; library.data.items
are PC command policies. library.actions.createPolicy({pattern,exact?:true}) treats exact input
literally (regex characters escaped); otherwise validates a regular expression. removePolicy
requires {id,confirmed:true}. Policy controls are unavailable while auto_approve_all is true.
Enabling auto_approve_all requires a separate confirmation; then call form.save({confirmed:true}).
A plain save/submit cannot silently enable it.

useAutoConfirmation('pc'|'servers') edits enabled, strictness and customThresholds:{auto,know}.
Thresholds are fractions 0..1, not percentages. library.data includes revision and availability;
use the supplied thresholds/pcThresholds rather than hard-coding preset values. The two scopes
are independent. setServerOverride(serverId,boolean|null) affects the server scope; null removes
that override. resetOverrides() is a user-confirmed reset of server overrides only. It does not
reset the PC profile. Concurrent changes produce a conflict rather than overwriting silently.

## Servers and SSH keys

useServers(): data.items and data.keys; useServerEditor(id?,key?) edits name, host, port,
username, default_ssh_key_id, use_ssh_key_for_login, auto_approve_all and optional password /
sudo_password. Stored secrets are not returned: has_password / has_sudo_password indicate their
presence. Omit an unchanged secret; an explicit sudo_password:'' clears it. Enabling global
approval requires form.save({confirmed:true}) after the theme's confirmation dialog.

Server actions: test({id}) returns {ok,error?}; listPolicies({id}) returns that server's rules;
removePolicy({id,confirmed:true}); remove({id,confirmed:true}); attachRunbook({id,runbookId})
when commandToolsEnabled. PC and server policy IDs are separate and cannot be interchanged.

useSshKeys(): data.items has public keys and has_private_key, never private-key text.
useSshKeyEditor(key?) creates keys; after saving the credential form clears. scanLocal({}) is a
user action and returns {keys:[{id,name,publicKey,hasPrivateKey}]}; importLocal({id}) accepts
only that opaque scan handle, never an arbitrary path. A rescan invalidates old handles.
copyPublicKey({id}) copies the public key in the host; remove({id,confirmed:true}) deletes it.
`,
  'settings-connections.md': `# Account, MCP, mail and smart-home connections

Use the common collection/action contract in settings-integrations.md. Connection secrets are
input-only; never persist them in theme storage, user-facing errors, debug output or a README.

## Telegram/account linking

useConnections(): data={linked,tgUsername,canUnlink,code?,expiresIn?}. generateCode({}) refreshes
the linking code; draw your own code/QR/countdown and refresh() to check linkage. Respect canUnlink.
Before unlink({dataOwner:'desktop'|'telegram',confirmed:true}), ask which account keeps the data
and show the native implications; do not pick a data owner automatically. The host saves the
new authentication state. The result tells whether reauthentication is required.

## Mail and smart home

useMailSettings(): data.items, data.activeId. useMailAccountEditor(key?) handles provider
('google'|'yandex'|'custom'), email, app_password and optional label/login/IMAP/SMTP fields.
Custom mail needs its host/port/security fields. save creates/configures the account using the
native service; its password input clears afterwards. activate({id}) selects the account and
remove({id,confirmed:true}) deletes it. Passwords cannot be read back.

useSmartHomeSettings(): data.providers reports provider/has_token/synced_at; data.items lists
safe device metadata/capabilities. setToken({token}) connects Yandex; setBroker({url}) connects
Zigbee/MQTT; disconnect({provider,confirmed:true}) and sync({provider}) accept 'yandex'|'zigbee'.
Sync returns output.synced and refreshed state. This is settings/discovery, not a new tool panel.

## MCP

useMcpSettings(): data.policy, data.items (remote connections), data.local, data.servers
(approved catalog), localAvailable and optional localError. A local-manager error does not hide
remote connections; show it beside the local list and offer refresh. Respect enabled/allow_custom/show_catalog.
useMcpCatalogSettings(search,cursor,enabled) loads catalog pages; actions.catalog has the same
parameters. Registry browsing and GitHub import are restricted by current server policy.

useMcpConnectionEditor(id?,key?) supplies the shared create/edit form for remote connections.
useLocalMcpEditor(localId) supplies args, toggles, environment edits/removals, revision and save.
Its envNames lists stored names without revealing values; successful saves clear newly entered
secrets. Use these editors before writing a custom request lifecycle.

Remote actions: save({id?,value:{name?,url?,server_id?,token?,headers?,enabled?,mode?,
timeout_seconds?,selected_tools?,tool_mode_exceptions?,approval_policy?}}), remove({id,confirmed:true}),
refresh({id}), authorize({id}), cancel({id}). authorize opens the trusted provider authorization
URL; refresh afterwards to observe new credentials/tools. has_credentials is a boolean, not a token.
Modes are 'search'|'eager'; selected_tools:null means all, [] means none. approval_policy is
{allow_all:boolean,tools:string[],resources:string[]}; it is not a string preset.

Local actions: installLocal({input,confirmed:true}), updateLocal({id,version?,confirmed:true}),
configureLocal({id,patch}), removeLocal({id,confirmed:true}), refreshLocal({id}), getLocalSettings({id}).
Local input is the typed LocalMcpInput in local-mcp-spec.d.ts (source or package plus setup
values/env). Install/update phases arrive in progress. Approved installations are reconstructed
from the host catalog when custom installations are prohibited; a supplied catalog_id cannot
whitelist a different command/package. Local availability and policy are checked again at execution.

getLocalSettings returns optional args, argsEditable, setup fields, envNames, mode, timeout_seconds
and config_revision. Managed package arguments are deliberately absent when argsEditable:false;
use fields and patch.manifest_values instead. Fields have key/label/secret/required/hasValue and
non-secret value/default; stored secret values are never returned. useLocalMcpEditor exposes
fields, bindManifest(key) and setManifestValue(key,value); these reuse the existing package
resolver, preserve untouched values and clear submitted secret inputs after saving. Stored environment
values stay in the host. configureLocal patch.env merges supplied values into stored environment;
removeEnv:string[] explicitly removes variables; omitted values survive. Carry config_revision
from getLocalSettings so a stale edit fails. Never render a raw request list or invoke every
operation during mount: installs, authorization and credential edits require user actions.
`,
  'settings-import.md': `# Data import with a theme-owned interface

useDataImport() returns the common collection state plus ticket, choose(kind), apply(id?) and
discard(id?). Supported kinds are 'character' (JSON/PNG character cards), 'personas' (JSON),
'chats' (one or more JSONL files) and 'backup' (SillyTavern ZIP). This uses the existing importers;
there is no second parsing/import implementation in themes.

1. choose(kind) must be called from a real user click. The trusted native file picker is the
only mandatory native surface; it selects files, not an import UI. Cancellation preserves the
previous preview. No paths/raw file bytes are given to the theme.
2. ticket={id,kind,files:[{name,size}],preview}. Draw your own preview/warnings/confirm dialog.
preview is discriminated by kind; settings-import-types.d.ts lists every field, count and warning.
For a backup, check preview.storage?.sufficient and display warnings before enabling import.
3. After the user's explicit confirmation, apply() imports that ticket. It returns the operation
output and clears a successfully consumed preview. For backups, progress has phase/done/total;
all consumers of the same section share it. apply never switches to a native settings modal.
4. discard() cancels/discards the selected preview. cancel() cancels pending SDK requests;
backup imports also receive server cancellation. Already committed imports are not undone.

Only one pending preview is retained per settings session. Choosing another kind replaces it
and releases the previous backup preview on the server. A ticket cannot be forged into a path.
Desktop transport caps are backup ZIP <=256 MiB and other selected sources <=50 MiB total;
importer validation may be tighter (chat batches: 20 files, 16 MiB each, 32 MiB total). Large file
bytes stay in the trusted importer rather than crossing the theme's JSON bridge.

const importer=useDataImport();
<button disabled={importer.busy} onClick={()=>void importer.choose('backup')}>Choose ZIP</button>
{importer.ticket && <MyImportPreview ticket={importer.ticket}
 onConfirm={()=>void importer.apply()} onCancel={()=>void importer.discard()}/>}
{importer.progress && <MyProgress {...importer.progress}/>}

Results preserve importer details: character output.promptId; personas created/updated/activePersonaId;
chats output.chats with id/name/status/messageCount; backup output.result with counts/warnings/chat_ids.
Data refreshes the host catalogs after import. Opening an imported chat remains a separate user action.
For HTML use requestSettings('data','choose',{kind}), inspect result.ticket, then
requestSettings('data','apply',{id:ticket.id,confirmed:true}); see settings-integrations.md.
`,
};
