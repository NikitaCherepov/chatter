import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dbPath = path.join(os.tmpdir(), `chatter-survey-fork-${process.pid}-${Date.now()}.sqlite`);
process.env.API_DB_PATH = dbPath;
const { db } = await import('../src/db.js');
const chats = await import('../src/services/chats.js');
const memory = await import('../src/services/memory-foundation.js');
const prefs = await import('../src/services/player-instructions.js');
try {
  db.prepare("INSERT INTO users(id,name,status) VALUES (81,'Owner','approved'),(82,'Member','approved')").run();
  const persona = memory.createPersona(81, 'Player');
  memory.setActivePersona(81, persona.id);
  const chatId = chats.createUserChat(81, 'Source');
  await chats.appendChatMessage(81, chatId, 'user', 'Fork here');
  const anchor = chats.getChatMessages(81, chatId)[0];
  await chats.appendChatMessage(81, chatId, 'assistant', 'Later message');
  const target = { scope: 'chat' as const, target_id: chatId };
  const form = { id: 'preferences', title: 'Preferences', questions: [{ id: 'style', type: 'text', label: 'Preferred style?' }] };
  const generate = async () => JSON.stringify(form);
  const pending = await prefs.createPlayerSurvey(81, { ...target, brief: 'Unanswered request' }, generate);
  const original = await prefs.createPlayerSurvey(81, { ...target, brief: 'Original request', include_history: true }, generate);
  await prefs.answerPlayerSurvey(81, original.id, { style: 'Detailed' }, async () => 'Approved notes');
  prefs.applyPlayerSurvey(81, original.id, 'Approved notes');
  const follow = await prefs.followUpPlayerSurvey(81, original.id, generate, 'More about examples');
  await prefs.answerPlayerSurvey(81, follow.id, { style: 'Use examples' }, async () => 'Follow-up draft');
  const general = await prefs.createPlayerSurvey(81, { scope: 'persona', target_id: persona.id }, generate);
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role) VALUES (?,82,'member')").run(chatId);
  const other = await prefs.createPlayerSurvey(82, target, generate);
  const sourceRows = db.prepare("SELECT * FROM player_instruction_surveys WHERE user_id=81 AND scope='chat' AND target_id=? ORDER BY rowid").all(chatId) as any[];
  const fork = chats.forkChat(81, chatId, anchor.id, undefined, false)!;
  assert.equal(fork.forked_messages, 1);
  const branch = { scope: 'chat' as const, target_id: fork.chat_id };
  const copies = prefs.listPlayerSurveys(81, branch);
  assert.equal(copies.length, 3, 'all saved chat surveys follow settings, even when branching at an older message');
  const copiedPending = copies.find(survey => survey.brief === pending.brief)!;
  const copiedOriginal = copies.find(survey => survey.brief === original.brief && !survey.follow_up_request)!;
  const copiedFollow = copies.find(survey => survey.follow_up_request)!;
  assert.equal(copiedPending.answers, null);
  assert.equal(copiedPending.draft, null);
  assert.ok(copies.every(survey => ![pending.id, original.id, follow.id, general.id, other.id].includes(survey.id)));
  for (const source of sourceRows) {
    const copy = copies.find(survey => survey.brief === source.brief && Boolean(survey.follow_up_request) === Boolean(JSON.parse(source.input_json).follow_up_request))!;
    const stored = db.prepare('SELECT * FROM player_instruction_surveys WHERE id=?').get(copy.id) as any;
    assert.equal(stored.chat_id, fork.chat_id);
    assert.equal(stored.target_id, fork.chat_id);
    for (const field of ['user_id', 'scope', 'model_id', 'brief', 'include_history', 'base_instructions', 'questionnaire_json', 'answers_json', 'draft', 'applied_text', 'created_at']) {
      assert.deepEqual(stored[field], source[field], field);
    }
    const input = JSON.parse(stored.input_json);
    const expected = JSON.parse(source.input_json);
    if (expected.parent_survey_id) expected.parent_survey_id = copiedOriginal.id;
    assert.deepEqual(input, expected, 'preserve context, evidence, original request and previous rounds');
  }
  assert.throws(() => prefs.listPlayerSurveys(82, branch), /chat_not_found/);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM player_instruction_surveys WHERE user_id=82 AND scope='chat' AND target_id=?").get(fork.chat_id) as any).n, 0, 'never copy another member’s private surveys');
  assert.equal(prefs.listPlayerSurveys(81, { scope: 'persona', target_id: persona.id }).length, 1, 'general persona surveys are shared settings, not duplicated');
  await assert.rejects(() => prefs.regeneratePlayerSurvey(82, copiedFollow.id), /survey_not_found/);
  await prefs.regeneratePlayerSurvey(81, copiedFollow.id, async (_user, _model, _system, input) => {
    assert.equal(JSON.parse(input).parent_survey_id, copiedOriginal.id);
    return 'Branch-only notes';
  });
  prefs.applyPlayerSurvey(81, copiedFollow.id, 'Branch-only notes');
  assert.equal(prefs.getPlayerInstructions(81, branch).text, 'Branch-only notes');
  assert.equal(prefs.getPlayerInstructions(81, target).text, 'Approved notes');
  prefs.deletePlayerSurvey(81, copiedFollow.id, true);
  assert.equal(prefs.getPlayerInstructions(81, branch).text, 'Approved notes');
  assert.equal(prefs.listPlayerSurveys(81, target).find(survey => survey.id === follow.id)?.draft, 'Follow-up draft');
  const branchAnchor = chats.getChatMessages(81, fork.chat_id)[0];
  const nextFork = chats.forkChat(81, fork.chat_id, branchAnchor.id, undefined, false)!;
  assert.equal(prefs.listPlayerSurveys(81, { scope: 'chat', target_id: nextFork.chat_id }).length, 2);
  prefs.deletePlayerSurvey(81, original.id);
  assert.ok(prefs.listPlayerSurveys(81, branch).some(survey => survey.id === copiedOriginal.id), 'source deletion never removes branch surveys');
  const chatCount = (db.prepare('SELECT COUNT(*) AS n FROM user_chats').get() as any).n;
  db.exec(`CREATE TEMP TRIGGER fail_survey_copy BEFORE INSERT ON player_instruction_surveys WHEN NEW.target_id != ${chatId} AND NEW.scope='chat' BEGIN SELECT RAISE(ABORT, 'copy_failed'); END`);
  assert.throws(() => chats.forkChat(81, chatId, anchor.id, undefined, false), /copy_failed/);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM user_chats').get() as any).n, chatCount, 'survey failure rolls back the entire fork');
  console.log('Survey forks: snapshots, parent links, pending/completed/applied states, privacy, independent edits, repeated forks and rollback passed');
} finally {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix); } catch {} }
}
