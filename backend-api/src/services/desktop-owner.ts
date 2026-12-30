import { db } from '../db.js';
import { createOrUpdateUserForApiRegistration, updateUserRole } from './chats.js';
import { associateServerAccessKeyUser, createServerAccessKey, revealServerAccessKey } from './server-access-keys.js';
import { updateWebSearchRuntimeSettings } from './web-search-runtime.js';

// Only initialise an empty, dedicated desktop database. Never promote a server account.
export const desktopOwner = db.transaction(() => {
  db.exec('CREATE TABLE IF NOT EXISTS desktop_owner (id INTEGER PRIMARY KEY, key_id INTEGER NOT NULL)');
  const owner = db.prepare('SELECT id, key_id FROM desktop_owner').get() as { id: number; key_id: number } | undefined;
  if (owner) {
    const key = revealServerAccessKey(owner.key_id);
    if (!key) throw Error('desktop_owner_key_missing');
    return { id: owner.id, keyId: owner.key_id, key };
  }
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw Error('desktop_database_not_empty');
  const id = createOrUpdateUserForApiRegistration('Chatter');
  updateUserRole(id, 'admin');
  // The desktop browser is available, but the Docker-only search host isn't.
  updateWebSearchRuntimeSettings({ searxngEnabled: false });
  const { key, id: keyId } = createServerAccessKey('Local desktop');
  associateServerAccessKeyUser(keyId, id);
  db.prepare('INSERT INTO desktop_owner (id, key_id) VALUES (?, ?)').run(id, keyId);
  return { id, keyId, key };
});
