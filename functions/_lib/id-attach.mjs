// A photo ID put on a request card: one way for the card's "Add ID" (admin.mjs addId) and the
// customer's page (/agree/<code>). Cleaned of location data, kept in the private IDS bucket, added
// beside whatever the card already holds, never over it. Deleted on the usual clock (id-auto.mjs).
import { cleanImage } from './image-clean.mjs';
import { logEvent } from './requests.mjs';

export const ID_MAX_BYTES = 10 * 1024 * 1024;
export const extraIds = (row) => { try { const l = JSON.parse((row && row.extra_ids) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
export const cardHasId = (row) => Boolean(row && (row.id_object || (row.id_file && !row.id_deleted_at) || extraIds(row).length));

const readRow = (db, key) => db.prepare('SELECT source, id_object, id_file, id_deleted_at, extra_ids FROM requests WHERE request_key = ?1 AND deleted_at IS NULL').bind(key).first();

// -> { ok: true, extra } or { ok: false, reason: 'card' | 'nofile' | 'big' | 'type' | 'changed' }.
export async function attachId(env, key, file, { by, who }) {
  let row = key ? await readRow(env.DB, key) : null;
  if (!row) return { ok: false, reason: 'card' };
  if (!env.IDS || !file || typeof file !== 'object' || !file.size) return { ok: false, reason: 'nofile' };
  if (file.size > ID_MAX_BYTES) return { ok: false, reason: 'big' };
  const image = cleanImage(new Uint8Array(await file.arrayBuffer()), file.type || 'image/jpeg');
  if (!image) return { ok: false, reason: 'type' };
  const idObject = `ids/${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')}.${image.type === 'image/png' ? 'png' : 'jpg'}`;
  await env.IDS.put(idObject, image.bytes, { httpMetadata: { contentType: image.type } });
  // Written only if the card still reads as it did: a delete or another upload in between is read again,
  // and a card deleted meanwhile takes no photo (nothing would ever delete it). A photo no card took is
  // named nowhere, so the hourly orphan sweep deletes it (id-auto.mjs).
  const unchanged = 'request_key = ?1 AND deleted_at IS NULL AND id_object IS ?2 AND extra_ids IS ?3 AND id_deleted_at IS ?4';
  for (let tries = 0; row && tries < 4; tries += 1, row = await readRow(env.DB, key)) {
    // An ID already on file: this one is added beside it (owner, 6 Dec 2026), never replaces it.
    const extra = Boolean(row.id_object || (row.id_file && !row.id_deleted_at));
    const seen = [key, row.id_object, row.extra_ids, row.id_deleted_at];
    // A new first photo starts fresh: no clock, no keep, not "deleted automatically" (id-auto.mjs).
    const write = extra
      ? env.DB.prepare(`UPDATE requests SET extra_ids = ?5 WHERE ${unchanged}`).bind(...seen, JSON.stringify([...extraIds(row), { o: idObject, t: image.type }]))
      : env.DB.prepare(`UPDATE requests SET id_object = ?5, id_type = ?6, id_size = ?7, id_deleted_at = NULL, id_deleted_auto = 0, id_ready_since = NULL, id_keep_until = NULL, id_keep_forever = 0 WHERE ${unchanged}`).bind(...seen, idObject, image.type, image.bytes.length);
    if (!(await write.run()).meta.changes) continue;
    await logEvent(env.DB, key, `${extra ? 'Another ID' : 'ID'} photo added by ${by} (kept in private storage)`, who);
    return { ok: true, extra };
  }
  return { ok: false, reason: 'changed' };
}
