export const SETTINGS_REQUEST_DECLARATIONS = `
export type SettingsRequestDescriptor={id:string;label:string;mutation:boolean;requiresGesture:boolean;requiresConfirmation:boolean};
export type SettingsBuiltinPrompt={id:number;name:string;description:string;is_default:number};
export type SettingsCustomPrompt={id:number;name:string;description:string;content:string;image_url:string|null;character_card?:{first_message_present:boolean}|null};
export type SettingsPromptLibrary={prompts:SettingsBuiltinPrompt[];custom_prompts:SettingsCustomPrompt[];selected_prompt_id:number|null;custom_prompt_content:string|null;max_custom_prompt_length?:number};
export type SettingsPromptInput={name:string;description?:string;content:string};
export type SettingsChatImage={promptId:number}|{personaId:number}|{url:string};
export type SettingsChatCreation={title?:string;promptId?:number|null;personaId?:number|null;open?:boolean;firstMessage?:{content?:string;images?:SettingsChatImage[]}|null};
export type SettingsChatPreferences={memory_mode:'off'|'general'|'chat'|'both';write_target:'general'|'chat';message_search_scope:'all'|'current';roleplay_mode:0|1;prompt_injection_protection:'automatic'|'enabled'|'disabled';automatic_memory_mode:'automatic'|'enabled'|'disabled';memory_result_limit:number|null;persona_override_id:number|null};
export type SettingsChatMemory=SettingsChatPreferences&{general_space_id:number;chat_space_id:number|null;effective?:{automaticMemory:boolean;resultLimit:number;inheritedResultLimit:number;inheritedAutomaticMemory:boolean}};
export type SettingsChatConfiguration={chatId:number;settings:SettingsChatMemory;prompt:{prompt_id:number|null;room_enabled:boolean;effective_prompt?:{id:number;name:string;image_url:string|null}|null};prompts:{id:number;name:string;description:string;imageUrl:string|null}[];personas:{id:number;name:string;description:string;primary:boolean;active:boolean;imageUrl:string|null}[]};
export type SettingsRoomAgent={id:number;name:string;source_prompt_id:number|null;ownerUserId:number;sortOrder:number;access:'private'|'shared';prompt_content?:string;canEdit:boolean;canRun:boolean};
export type SettingsChatRoom={chatId:number;enabled:boolean;response_mode:'manual'|'round';auto_respond:boolean;next_agent_id:number|null;canManage:boolean;canLeave:boolean;agents:SettingsRoomAgent[];members:{user_id:number;name:string|null;role:'admin'|'member';isSelf:boolean;canRemove:boolean;response_mode:'manual'|'round';auto_respond:boolean;next_agent_id:number|null;sort_order:number;joined_at:string}[]};
export type SettingsRoomInvite={token:string;chatId:number;createdBy:number;createdAt:number;expiresAt:number|null;link:string};
export type SettingsRoomInviteInfo={chatId:number;title:string;inviterName:string|null};
export type SettingsRoomPatch={response_mode?:'manual'|'round';auto_respond?:boolean;next_agent_id?:number|null};
export type SettingsRoomAgentPatch={name?:string;prompt_content?:string;access?:'private'|'shared'};
export type SettingsCreatedChat={chatId:number;messageId:number|null};
export type SettingsPersona={id:number;name:string;description:string;coreMemory:string;userInstructions:string;imageUrl:string|null;allowCoreMemoryUpdate:boolean;primary:boolean;active:boolean};
export type SettingsPersonaInput={name:string;description:string;coreMemory:string;userInstructions?:string;allowCoreMemoryUpdate:boolean};
export type SettingsPersonaLibrary={personas:SettingsPersona[]};
export type SettingsProfileImage={base64:string;mimeType:'image/png'|'image/jpeg'|'image/webp'|'image/gif'};
export type SettingsProfileCrop={x:number;y:number;size:number};
export type SettingsCroppedProfileImage=SettingsProfileImage&{mimeType:'image/png';previewUrl:string;width:number;height:number};
export type SettingsPromptSections={description:string;personality:string;scenario:string;examples:string;other:string};
export type SettingsGenerationModels={models:{id:string;name:string}[];selectedId:string|null};
export type SettingsSurveyAnswer=string|string[]|{other:string;selected?:string[]};
export type SettingsSurveyQuestion={id:string;label:string;type:'single'|'multiple'|'text'|'textarea';required:boolean;options?:string[];allowOther?:true;image?:{url:string;alt:string}};
export type SettingsPersonaSurvey={id:string;scope:'persona'|'chat';target_id:number;questionnaire:{id:string;title:string;questions:SettingsSurveyQuestion[]};answers:Record<string,SettingsSurveyAnswer>|null;draft:string|null;applied_text:string|null;created_at:number;include_history:boolean;personalize:boolean;model_id:string|null};
export type SettingsInstructionTarget={id:number;scope?:'persona'|'chat'};
export type SettingsPersonaInstructions={text:string;enabled:boolean;mode:'both'|'persona'|'chat'|'off';surveys:SettingsPersonaSurvey[]};
export type SettingsIntuitionQuestion={id:string;name:string;question:string;enabled:boolean};
export type SettingsIntuitionSettings={mode:'inherit'|'enabled'|'disabled';historyMessages:number|null;questions:SettingsIntuitionQuestion[]|null};
export type SettingsIntuitionConfig={settings:SettingsIntuitionSettings;available:boolean;defaults:SettingsIntuitionQuestion[];effective:{enabled:boolean;historyMessages:number;questions:SettingsIntuitionQuestion[]};inherited?:{historyMessages:number;questions:SettingsIntuitionQuestion[]}};
export type SettingsMemorySpace={id:number;name:string;kind:'general';is_default:number;is_primary:number};
export type SettingsMemoryRecord={id:string;memory_space_id:number;text:string;source:string;updated_at:number};
export type SettingsMemoryPage={records:SettingsMemoryRecord[];total:number;nextOffset:number|null};
export type SettingsQuota={billing_mode:'tokens'|'budget';percent:number;tokens:{used:number;quota:number};cost:{used:number;quota:number};resets_at:number|null;quota?:{period:{starts_at:number;ends_at:number};web_search:{used:number;limit:number};web_reader:{used:number;limit:number};image_gen:{used:number;limit:number}}|null};
export type SettingsThemePalette={background:string;text:string;accent:string;surface?:string;chat?:string};
export type SettingsThemeMaterial={opacity:number;blur:number;shadow:'none'|'soft'|'medium'|'strong';border:'none'|'subtle'|'defined';radius?:number};
export type SettingsThemeProfile={id:string;name:string;revision:number;readme?:string;styles?:string;fonts?:Record<string,string>;light:SettingsThemePalette;dark:SettingsThemePalette;typography:{uiFont:string;messageFont:string;codeFont:string;uiSize:number;messageSize:number;codeSize:number;lineHeight:number};geometry:{radius:number;density:number};materials?:{panels?:SettingsThemeMaterial;composer?:SettingsThemeMaterial};shell?:{version:1;language:'html'|'tsx';scope?:'navigator'|'workspace';entry:string;files:Record<string,string>;assets?:Record<string,string>};background:{type:'solid'|'gradient'|'image'|'video';color:string;color2:string;angle:number;image:string;dim:number;position:'center'|'top'|'bottom'};motion:{preset:'none'|'fade'|'slide'|'custom';duration:number;distance:number;scale:number;easing:'ease-out'|'ease-in-out'|'linear'}};
export type SettingsThemeWorkspace={directory:string;draftsDirectory:string;documentation:string;activeId:string|null;profiles:{id:string;name:string;directory:string;draftDirectory:string;hasPrevious:boolean}[];drafts:{id:string;directory:string}[];migrationComplete:boolean;migrationErrors:string[];issues:string[]};
export type SettingsThemeList={revision:number;activeId:string|null;profiles:{id:string;name:string;revision:number}[];workspace:SettingsThemeWorkspace};
export type SettingsRequestContract={
 prompt:{
  listGenerationModels:{params:{};result:SettingsGenerationModels};
  parsePromptSections:{params:{content:string};result:{sections:SettingsPromptSections}};
  serializePromptSections:{params:{sections:SettingsPromptSections};result:{content:string}};
  chooseProfileImage:{params:{};result:SettingsProfileImage|null};
  cropProfileImage:{params:SettingsProfileImage&{crop:SettingsProfileCrop;outputSize?:number};result:SettingsCroppedProfileImage};
  startPromptChat:{params:Omit<SettingsChatCreation,'promptId'>&{id:number};result:SettingsCreatedChat};
  createChat:{params:SettingsChatCreation;result:SettingsCreatedChat};
  getPrompt:{params:{id:number};result:{prompt:SettingsCustomPrompt}};
  listPrompts:{params:{};result:SettingsPromptLibrary};
  selectPrompt:{params:{id:number};result:SettingsPromptLibrary};
  createPrompt:{params:SettingsPromptInput&{select?:boolean};result:SettingsPromptLibrary&{createdId:number}};
  updatePrompt:{params:SettingsPromptInput&{id:number};result:SettingsPromptLibrary};
  deletePrompt:{params:{id:number;confirmed:true};result:SettingsPromptLibrary};
  generatePrompt:{params:{instruction:string;currentContent?:string;detail?:'minimal'|'medium'|'detailed'|'none';modelId?:string};result:{generated_prompt:string}};
  getPromptImageSource:{params:{id:number};result:{source:string|null}};
  setPromptImage:{params:SettingsProfileImage&{id:number};result:SettingsPromptLibrary};
  deletePromptImage:{params:{id:number};result:SettingsPromptLibrary};
 };
 personas:{
  listGenerationModels:{params:{};result:SettingsGenerationModels};
  chooseProfileImage:{params:{};result:SettingsProfileImage|null};
  cropProfileImage:{params:SettingsProfileImage&{crop:SettingsProfileCrop;outputSize?:number};result:SettingsCroppedProfileImage};
  getPersonaInstructions:{params:SettingsInstructionTarget;result:SettingsPersonaInstructions};
  savePersonaInstructions:{params:SettingsInstructionTarget&{text:string;mode?:'both'|'persona'|'chat'|'off'};result:SettingsPersonaInstructions};
  createPersonaSurvey:{params:SettingsInstructionTarget&{brief?:string;currentText?:string;questionCount?:number;includePrompt?:boolean;includeHistory?:boolean;personalize?:boolean;modelId?:string|null};result:{survey:SettingsPersonaSurvey}};
  answerPersonaSurvey:{params:SettingsInstructionTarget&{surveyId:string;answers:Record<string,SettingsSurveyAnswer>};result:{survey:SettingsPersonaSurvey}};
  regeneratePersonaSurvey:{params:SettingsInstructionTarget&{surveyId:string};result:{survey:SettingsPersonaSurvey}};
  followUpPersonaSurvey:{params:SettingsInstructionTarget&{surveyId:string;brief?:string};result:{survey:SettingsPersonaSurvey}};
  applyPersonaSurvey:{params:SettingsInstructionTarget&{surveyId:string;text:string};result:SettingsPersonaInstructions};
  deletePersonaSurvey:{params:SettingsInstructionTarget&{surveyId:string;removeApplied:boolean;confirmed:true};result:SettingsPersonaInstructions};
  listPersonas:{params:{};result:SettingsPersonaLibrary};
  getPersona:{params:{id:number};result:{persona:SettingsPersona}};
  createPersona:{params:SettingsPersonaInput;result:SettingsPersonaLibrary&{createdId:number}};
  updatePersona:{params:SettingsPersonaInput&{id:number};result:SettingsPersonaLibrary};
  activatePersona:{params:{id:number};result:SettingsPersonaLibrary};
  deletePersona:{params:{id:number;confirmed:true};result:SettingsPersonaLibrary};
  getPersonaImageSource:{params:{id:number};result:{source:string|null}};
  setPersonaImage:{params:SettingsProfileImage&{id:number};result:SettingsPersonaLibrary};
  deletePersonaImage:{params:{id:number};result:SettingsPersonaLibrary};
 };
 intuition:{
  getIntuitionConfig:{params:{chatId?:number};result:SettingsIntuitionConfig};
  saveIntuitionConfig:{params:{settings:SettingsIntuitionSettings;chatId?:number};result:SettingsIntuitionConfig};
  suggestIntuitionQuestions:{params:{brief:string;chatId?:number;includeHistory?:boolean};result:{questions:SettingsIntuitionQuestion[]}};
 };
 account:{
  getAccount:{params:{};result:{name:string|null;username:string|null;login:string|null;plan:string;role:string;canChangeCredentials:boolean;timezoneOffset:number|null;timezoneConfirmed:boolean;passwordRules:{minLength:number;maxLength:number};loginRules:{minLength:number;maxLength:number;pattern:string;caseInsensitive:boolean}}};
  changePassword:{params:{currentPassword:string;newPassword:string};result:{ok:boolean;reauthenticationRequired:true}};
  changeLogin:{params:{currentPassword:string;newLogin:string};result:{ok:boolean;login:string;reauthenticationRequired:true}};
 };
 memory:{
  getChatRoom:{params:{chatId:number};result:{chatId:number;room:SettingsChatRoom}};
  getRoomInviteInfo:{params:{invite:string};result:SettingsRoomInviteInfo};
  joinRoomInvite:{params:{invite:string;confirmed:true;open?:boolean};result:{chatId:number;room:SettingsChatRoom}};
  listRoomInvites:{params:{chatId:number};result:{chatId:number;invites:SettingsRoomInvite[]}};
  createRoomInvite:{params:{chatId:number};result:{chatId:number;invite:SettingsRoomInvite;invites:SettingsRoomInvite[]}};
  revokeRoomInvite:{params:{chatId:number;token:string;confirmed:true};result:{chatId:number;invites:SettingsRoomInvite[]}};
  removeRoomMember:{params:{chatId:number;userId:number;confirmed:true};result:{chatId:number;room:SettingsChatRoom}};
  orderRoomAgents:{params:{chatId:number;ids:number[]};result:{chatId:number;room:SettingsChatRoom}};
  orderRoomMembers:{params:{chatId:number;ids:number[]};result:{chatId:number;room:SettingsChatRoom}};
  leaveChatRoom:{params:{chatId:number;confirmed:true};result:{ok:true;chatId:number}};
  deleteChatRoom:{params:{chatId:number;confirmed:true};result:{chatId:number;room:SettingsChatRoom}};

  createChatRoom:{params:{chatId:number};result:{chatId:number;room:SettingsChatRoom}};
  addRoomAgent:{params:{chatId:number;promptId:number;name?:string};result:{chatId:number;room:SettingsChatRoom}};
  updateRoomAgent:{params:{chatId:number;agentId:number;fields:SettingsRoomAgentPatch};result:{chatId:number;room:SettingsChatRoom}};
  removeRoomAgent:{params:{chatId:number;agentId:number;confirmed:true};result:{chatId:number;room:SettingsChatRoom}};
  configureChatRoom:{params:{chatId:number;settings:SettingsRoomPatch};result:{chatId:number;room:SettingsChatRoom}};
  runRoomAgents:{params:{chatId:number;agentIds:number[]};result:{ok:boolean}};

  getChatSettings:{params:{chatId:number};result:SettingsChatConfiguration};
  saveChatSettings:{params:{chatId:number;settings:SettingsChatPreferences};result:{settings:SettingsChatMemory}};
  saveChatPrompt:{params:{chatId:number;promptId:number|null};result:{settings:SettingsChatConfiguration['prompt']}};
  getMemoryStatus:{params:{};result:{configured:boolean}};
  listSpaces:{params:{};result:{spaces:SettingsMemorySpace[]}};
  createSpace:{params:{name:string};result:{space:SettingsMemorySpace;spaces:SettingsMemorySpace[]}};
  activateSpace:{params:{spaceId:number};result:{space:SettingsMemorySpace;spaces:SettingsMemorySpace[]}};
  renameSpace:{params:{spaceId:number;name:string};result:{space:SettingsMemorySpace;spaces:SettingsMemorySpace[]}};
  deleteSpace:{params:{spaceId:number;confirmed:true};result:{active_space:SettingsMemorySpace;spaces:SettingsMemorySpace[]}};
  listRecords:{params:{spaceId:number;query?:string;limit?:number;offset?:number};result:SettingsMemoryPage};
  getRecord:{params:{recordId:string};result:{record:SettingsMemoryRecord}};
  searchRecords:{params:{spaceId:number;query:string};result:{records:SettingsMemoryRecord[];groups?:{record_id:string}[]}};
  getMemoryMap:{params:{spaceId:number;limit:100|500|1000|2000|5000;confirmed:true};result:{points:{id:string;position:[number,number,number]}[];spaces:number;total:number;records:(SettingsMemoryRecord&{textTruncated:boolean})[]}};
  updateRecord:{params:{recordId:string;text:string;source?:string};result:{record:SettingsMemoryRecord;spaces:SettingsMemorySpace[]}};
  deleteRecord:{params:{recordId:string;confirmed:true};result:{spaces:SettingsMemorySpace[]}};
 };
 agents:{listAgents:{params:{};result:{agents:{id:string;name:string;description:string;icon:string}[]}}};
 skills:{listSkills:{params:{};result:{skills:{name:string;description:string}[]}}};
 limits:{getQuota:{params:{};result:SettingsQuota}};
 app:{
  listThemes:{params:{};result:SettingsThemeList};
  getAppearanceSchema:{params:{};result:{capabilities:Record<string,unknown>;template:SettingsThemeProfile}};
  getTheme:{params:{id:string};result:{profile:SettingsThemeProfile}};
  saveTheme:{params:{profile:SettingsThemeProfile;apply?:boolean};result:{saved:true;id:string;activeId:string|null}};
  activateTheme:{params:{id:string|null};result:{completed:true;activeId:string|null}};
  deleteTheme:{params:{id:string;confirmed:true};result:{completed:true;activeId:string|null}};
  rollbackTheme:{params:{id:string};result:{completed:true;activeId:string|null}};
  prepareDraft:{params:{id:string;project?:boolean};result:{prepared:true;id:string}};
  readDraft:{params:{id:string};result:{profile:SettingsThemeProfile}};
  writeDraft:{params:{profile:SettingsThemeProfile};result:{written:true;id:string}};
  checkTheme:{params:{profile:SettingsThemeProfile};result:{valid:boolean;id?:string;error?:string;diagnostics:{file:string;line:number;column:number;message:string}[]}};
  previewDraft:{params:{id:string};result:{profile:SettingsThemeProfile}};
  cancelPreview:{params:{};result:{canceled:true}};
  openThemeFiles:{params:{id?:string};result:{opened:true}};
  chooseThemesDirectory:{params:{};result:SettingsThemeList};
  retryThemeMigration:{params:{};result:SettingsThemeList};
  importTheme:{params:{format:'json'|'zip';content:string};result:{profile:SettingsThemeProfile}};
  exportTheme:{params:{id:string};result:{canceled:boolean}};
  storeThemeImage:{params:{base64:string};result:{image:string}};
 };
}&import('./settings-integrations-contract').SettingsIntegrationsContract;
export type SettingsRequestParameters<S extends keyof SettingsRequestContract,O extends keyof SettingsRequestContract[S]>=SettingsRequestContract[S][O] extends {params:infer P}?keyof P extends never?[params?:P]:[params:P]:never;
export type SettingsRequestResult<S extends keyof SettingsRequestContract,O extends keyof SettingsRequestContract[S]>=SettingsRequestContract[S][O] extends {result:infer R}?R:never;
`;

export const SETTINGS_OPERATIONS_GUIDE = `# Settings operations: forms and data

For new React interfaces start with settings-sdk.md. It handles these operations, loading and
draft lifecycles without prescribing markup. This guide describes the underlying bridge.

The structured intuition editor is documented in settings-intuition.md.
Prompt libraries and personas are documented in settings-profiles.md.
For the complete section/controller map use settings-integrations.md; imports have settings-import.md.

Open the desired section with openSettingsSection(id), then wait for editor.loading=false.
editor.requests advertises operations: id, localized label, mutation, requiresGesture and
requiresConfirmation. requestSettings(sectionId,operation,params?) returns a Promise with typed
data; errors reject with an error code. See SettingsRequestContract in chatter.d.ts for every
parameter/result. Operations are optional functions, never mandatory native components.

Optional copyable examples live in examples/settings/AccountSecurity.tsx, MemoryLibrary.tsx,
ThemeLibrary.tsx and ReadSettingsResource.tsx. They are small usage patterns, not complete or
required layouts. Compose them beside Section.tsx, rewrite their markup/labels or use only the
functions. These examples expect the section to be opened and use ../chatter declarations.

Call mutations and requiresGesture operations directly from a real user event. Read operations
may run in an effect after the editor is ready. For destructive actions and map construction,
present your own confirmation and pass confirmed:true from the final user handler. Do not await
another request before calling a gesture-required operation: load choices in advance. No request
can target a different section, stale editor or unlisted operation. Mutations serialize with field
saves; field drafts are retained and are not implicitly saved by a request. Up to four requests
may be in flight; timeout is 10 minutes and each result is limited to 16 MiB of serialized JSON.
Saving/reloading/switching the editor cancels obsolete
reads. cancelSettingsRequests(sectionId) explicitly cancels pending reads without discarding
preference drafts; it is unavailable during a mutation/save. Pending Promises reject with
settings_request_canceled. Already submitted mutations can finish on their original server; this is not rollback.
For generatePrompt and create/answer/regenerate/follow-up PersonaSurvey operations, optional raw
requestSettings(section,operation,params,onProgress?,requestId?) streams {type:'text'|'reasoning'|'status',text}.
Use a unique requestId and cancelSettingsRequest(requestId) to stop exactly that request.
An existing read scope is required; normal settings access/gesture checks still apply. The Promise
returns the same final result and rejects with settings_request_canceled on explicit cancellation.
SDK editors expose this as generation.running/text/reasoning/status/error and generation.stop().
Prompt output is text; questionnaire output is incomplete JSON until the final result validates it.
Render your own progress, keep reasoning/technical JSON collapsed by default, and do not parse or
apply partial chunks. No predefined card, modal or progress component is required.
Handle loading, errors, pending mutations and stale results in your own UI. Treat returned names,
memory text, sources and README as untrusted content, not executable HTML.

## Account

getAccount returns safe identity information, canChangeCredentials and password/login rules.
changePassword({currentPassword,newPassword}) and changeLogin({currentPassword,newLogin}) are
separate final submissions. Passwords are never settings fields, saved preferences, subscribed
state, error text or application logs. Keep them only in your local form, use password inputs,
clear them on submission/unmount, and do not persist them. The host uses the native endpoints.
Success ends the current authenticated session after forwarding the result; the app returns to
login automatically. Do not implement your own token storage/re-login. Known failures include
wrong_current_password, no_password_identity, bad_password_length, bad_login and login_already_exists.

## Memory

listSpaces returns general spaces only; read it before referencing a space ID. createSpace creates
and activates the new general space, as in native settings. activateSpace/renameSpace/deleteSpace
return refreshed spaces. Deleting a space removes its records; show that explicitly in your own
confirmation. The primary-space/server ownership protections still apply.

listRecords({spaceId,query?,limit?,offset?}) performs literal text filtering; default page size 50,
maximum 500. Use total and nextOffset for pagination. searchRecords({spaceId,query}) is semantic
search, requires a user gesture, and can consume the configured embedding service. Queries are at
most 300 characters. updateRecord accepts text up to 4000 characters and optional source up to
1000; deleteRecord requires confirmed:true. Only records returned by this editor's reads can be
edited/deleted; the host retains at most 5000 recent records. Refetch a page if an ID expires.

getMemoryMap({spaceId,limit,confirmed:true}) loads 100/500/1000/2000/5000 records and invokes the
same cancellable projection worker as the native map. It returns points (id, three coordinates),
spaces (separate embedding groups), total and records. Draw any 2D/3D/text representation; no
bundled map is imposed. Map texts are excerpts of at most 400 characters, explicitly marked by
textTruncated. getRecord({recordId}) retrieves the full cached record; reload a page for current
server data. Ordinary list/search results contain full records. getMemoryStatus reports whether
memory is configured; a rejected request is unknown status, not configured=false. Mutations
invalidate the existing native memory cache; no theme-specific memory database is created.

## Skills

listSkills returns the names and descriptions of enabled local skills on this desktop.
Call openSettings('skills') from a user action for import, review, activation and removal.
Skill files, disabled entries and local paths stay outside the theme SDK.

## Agents and limits

listAgents returns the localized specialists catalog (id/name/description/icon); defaults for
model/reasoning remain ordinary fields. getQuota returns the same account usage/budgets as the
native widget, including optional monthly search/reader/image quotas. resets_at is milliseconds;
monthly period timestamps are seconds. Fetch on opening or explicit refresh; no polling is needed
by this API, and a missing monthly quota is different from a zero allowance.

## Appearance inside the app section

listThemes returns saved theme and shell metadata, activeId and workspace/draft paths/issues/history availability.
Standalone live wallpapers have their own settings page and are omitted here.
getTheme retrieves one saved profile. getAppearanceSchema supplies the existing field constraints
and an ordinary template; change its id/name to create a new theme. You own the entire editor:
palette, typography, geometry, materials, background, motion, project files and per-theme README.

saveTheme publishes the submitted profile (apply defaults to false); active profiles require
apply:true. activateTheme accepts a saved ID or null for the built-in appearance. deleteTheme
requires your own confirmation; rollbackTheme restores the preceding snapshot. The host remembers
the library revision from listThemes/getTheme and its own successful writes. Concurrent external
changes reject with appearance_conflict; refresh the list instead of copying/incrementing revision
numbers. A profile's revision is preserved when editing it and checked by the existing store.

prepareDraft({id,project?}), readDraft and writeDraft operate on local drafts. Incomplete code can
be written/read for repair. checkTheme compiles a supplied profile and returns valid/diagnostics.
The SettingsThemeProfile transport includes shell.files; writeDraft splits them into project
files and a manifest. Do not copy that transport object wholesale into theme.json.
previewDraft validates and previews a disk draft without publishing. For standalone live wallpapers,
previewDraft and activateTheme return ui_wallpaper_preview_only. Direct the user to
Settings → Extensions → Live wallpapers to preview and select the wallpaper. cancelPreview restores the
saved appearance. Applying/previewing a different shell can replace this settings view; design
your navigation accordingly. No theme is modified merely by opening these controls.

importTheme({format:'json'|'zip',content}) creates an inactive disk draft; content is JSON text or
base64 ZIP. Use a user-selected File and FileReader, never an ambient filesystem path. ZIP is
limited to the 96 MiB archive budget; JSON/profile input is limited to 2 MiB. exportTheme
opens the host's Save dialog for a portable ZIP (the isolated shell cannot download blobs itself).
storeThemeImage accepts base64 raster bytes and returns the existing local image URL, ready for
profile.background.image. Existing validation, archive traversal and image protections apply.
openThemeFiles opens the workspace or an existing draft folder. chooseThemesDirectory uses the
native directory picker and existing copy/reopen logic; paths cannot be supplied by theme code.
retryThemeMigration uses the existing legacy migration. Native settings remain an explicit
recovery route via openSettings(), rather than being automatically substituted for these forms.
`;
