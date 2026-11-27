export const THEME_CHAT_SETTINGS_GUIDE = `# Per-chat settings

These optional hooks expose the existing native chat preferences, character/persona binding,
intuition and instructions. They supply behavior and drafts, not a menu, modal or required
layout. Reuse your theme's existing fields, forms and dialogs. Choose only the features you
want. Tool-panel settings and multi-agent room management are separate APIs.

## Preferences and character

import {useChatSettings} from '@chatter/ui';
const chat = useChatSettings(); // current chat; or useChatSettings(chatId)
// chat.chatId / ready / loading / error / config / prompts / personas / reload()
// chat.memory and chat.prompt are independent shared form controllers.

chat.memory.set('memory_mode','both');
chat.memory.set('persona_override_id',personId); // null inherits the active global persona
const saved = await chat.memory.save(); // {ok:true,value} or {ok:false,error}
chat.prompt.set('promptId',promptId); // null inherits the globally selected prompt
await chat.prompt.save();

Each form has draft, saved, dirty, busy, loading, error, errors, canSave, conflict, set, replace,
bind, submit, discard and rebase from the normal settings SDK. Nothing saves automatically.
Use await save() and inspect ok before closing your own dialog. reload() refreshes canonical
data without silently discarding a dirty draft. Consumers of the same chat share drafts;
different chat IDs have independent forms. Server/account/theme changes invalidate owners.
With no selected chat the hook does not read or save any chat. Switching chat never submits
the previous draft or writes into the new chat. An already submitted write targets its
original chat. The native server remains responsible for access checks.
The host PATCH includes only changed preference fields, preserving unrelated native edits.

Editable memory fields (chat.memory.draft):
- memory_mode: off | general | chat | both.
- write_target: general | chat (destination when memory_mode is both).
- message_search_scope: all | current.
- roleplay_mode: 0 | 1.
- prompt_injection_protection: automatic | enabled | disabled.
- automatic_memory_mode: automatic | enabled | disabled.
- memory_result_limit: null (inherit), or integer 1..20.
- persona_override_id: null (inherit), or an available persona ID.

config.settings also contains read-only general_space_id, chat_space_id and effective memory
preferences. Inheritance is preserved, not replaced with the current global value. bind maps
the empty select option to null for character/persona IDs and the memory limit. With manual
controls use set(key,null) for Automatic; do not save the string "null" or "". roleplay_mode
is numeric, so use set(key,checked?1:0)
for a checkbox. prompts/personas contain display metadata, not instruction contents or secrets.
config.prompt.effective_prompt describes the resolved character when provided by the server.
prompt.readOnly is true for multi-agent rooms: their characters belong to room agents, and
the normal prompt selector must be disabled. The host and server both reject that write.
The two forms save independently; there is no implied atomic Save All across endpoints.

## Intuition

const intuition = useIntuitionEditor(chatId);
// Same controller as global intuition: draft/set/save/discard, questions, addQuestion,
// removeQuestion/updateQuestion/useDefaults, suggest, proposal and useProposal.
intuition.set('mode','inherit');
await intuition.save();
await intuition.suggest('Useful signals for this conversation',true); // optional history

Pass an explicit positive chatId. Omitting it edits global intuition. Per-chat mode accepts
inherit, enabled and disabled. config.inherited and config.effective explain inheritance.
Generation produces a proposal; useProposal edits the draft, and save is a separate action.
Revisions and native query-cache updates use the existing intuition mechanism.

## Instructions and questionnaires

const instructions = useChatInstructions(chatId);
instructions.set('text','My instructions for this conversation');
instructions.set('mode','both'); // both | persona | chat | off
await instructions.save();
await instructions.create({brief:'Ask about the player',includeHistory:true,includePrompt:true});

This is the same headless editor as usePersonaInstructions, with an independent chat scope.
It provides surveys, select, answers.save, proposal, create, regenerate, followUp,
apply and remove; see docs/settings-instructions.md for that shared workflow. Generation
and answering do not apply instructions. apply is explicit. Persona/chat survey IDs cannot
be mixed; the host checks scope and target. Save uses the native expected-text conflict guard.
The persona hook defaults to persona scope and keeps its existing behavior.

## Lower-level / HTML

Open the existing memory settings session, then requestSettings('memory','getChatSettings',
{chatId}). saveChatSettings accepts {chatId,settings} (the eight editable fields only);
saveChatPrompt accepts {chatId,promptId}. Read before saving; responses are typed in chatter.d.ts.
Intuition operations accept optional chatId. Existing persona instruction/survey operations
accept scope:'chat', with id equal to the chat ID; omitted scope still means persona. This
reuses their existing bridge, model selection, confirmations and survey workflow.
`;
