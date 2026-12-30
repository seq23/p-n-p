// Outreach's only transport: the Gmail API, as the mailbox named in OUTREACH_SEND_FROM. Never Resend,
// whose rules forbid cold outreach (https://resend.com/legal/acceptable-use).
// Copied from: seq23/boss-os src/worker/boss/outreach/gmail.ts (service-account sign-in, send) and
// compose.ts (headers and MIME), with the sending mailbox read from the environment.
// Docs: https://developers.google.com/workspace/gmail/api/guides/sending
//       https://developers.google.com/identity/protocols/oauth2/service-account
import { b64url, b64urlText } from './util.mjs';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
// What the Workspace admin grants the service account (domain-wide delegation): send, and read the
// mailbox for bounces and for replies that ignore Reply-To.
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly'];
const TIMEOUT_MS = 15_000;
const LIST_PAGES = 5;

const timed = (url, init = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

function pemToDer(pem) {
  const bin = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function mintToken(env, mailbox) {
  const sa = JSON.parse(env.GOOGLE_SA_JSON);
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlText(JSON.stringify({
    iss: sa.client_email, sub: mailbox, scope: GMAIL_SCOPES.join(' '), aud: TOKEN_ENDPOINT, iat, exp: iat + 3600,
  }))}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await timed(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }).toString(),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(`Google refused the mailbox sign-in (${res.status}).`);
  return json.access_token;
}

// One signed-in mailbox. Every method throws rather than answer with less than the truth.
export async function gmailSession(env, mailbox) {
  const authorization = `Bearer ${await mintToken(env, mailbox)}`;
  const call = async (path, init = {}) => {
    const res = await timed(`${GMAIL}${path}`, { ...init, headers: { authorization, ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`Gmail answered ${res.status}.`);
    const json = await res.json();
    if (!json || typeof json !== 'object') throw new Error('Gmail answered something unreadable.');
    return json;
  };
  return {
    async send(mime, threadId) {
      const sent = await call('/messages/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: b64urlText(mime), ...(threadId ? { threadId } : {}) }) });
      if (!sent.id) throw new Error('Gmail did not confirm the send.');
      return sent;
    },
    // Gmail may write its own Message-ID: the one it really used is what a follow-up must answer.
    async messageId(id) {
      const got = await call(`/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Message-ID`);
      const value = (got.payload?.headers || []).find((h) => String(h.name).toLowerCase() === 'message-id')?.value?.trim();
      return /^<[^<>\s]+@[^<>\s]+>$/.test(value || '') ? value : null;
    },
    async list(query) {
      const ids = [];
      let page = '';
      for (let i = 0; i < LIST_PAGES; i += 1) {
        const got = await call(`/messages?q=${encodeURIComponent(query)}&includeSpamTrash=true&maxResults=100${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
        ids.push(...(got.messages || []).map((m) => m.id));
        page = got.nextPageToken || '';
        if (!page) return ids;
      }
      throw new Error('The mailbox holds more new mail than one check can read.');
    },
    async read(id) {
      const got = await call(`/messages/${encodeURIComponent(id)}?format=raw`);
      if (typeof got.raw !== 'string' || !got.raw) throw new Error('Gmail returned an empty message.');
      const bin = atob(got.raw.replace(/-/g, '+').replace(/_/g, '/'));
      return { raw: Uint8Array.from(bin, (c) => c.charCodeAt(0)), at: Number(got.internalDate) > 0 ? new Date(Number(got.internalDate)) : null };
    },
  };
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
// RFC 2047 for anything beyond plain printable ASCII, folded so no encoded word is over 75 characters.
export function encodeHeader(value) {
  if (/^[\x20-\x7e]*$/.test(value) && !value.includes('=?')) return value;
  const words = [];
  let chunk = [];
  for (const char of value) {
    const bytes = new TextEncoder().encode(char);
    // 39 bytes keeps "Subject: " plus one encoded word inside RFC 2047's 76-character line.
    if (chunk.length + bytes.length > 39) { words.push(chunk); chunk = []; }
    chunk.push(...bytes);
  }
  words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${b64(w)}?=`).join('\r\n ');
}

// multipart/alternative, base64 parts. `headers` values are already checked for line breaks.
export function buildMime({ headers, subject, text, html }) {
  const boundary = `=_outreach_${crypto.randomUUID().replace(/-/g, '')}`;
  const body = (content) => {
    const bytes = new TextEncoder().encode(content);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/(.{76})/g, '$1\r\n');
  };
  const part = (type, content) => `--${boundary}\r\nContent-Type: ${type}; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${body(content)}\r\n`;
  const head = [...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`];
  return `${head.join('\r\n')}\r\n\r\n${part('text/plain', text)}${part('text/html', html)}--${boundary}--\r\n`;
}
