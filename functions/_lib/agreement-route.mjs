// /agree/<code>: the customer's private page. No sign-in; the 128-bit code in the address is the key,
// so every caller is treated as a stranger: the code is looked up, the invoice is re-read, what may
// be done is worked out here (never taken from the form), and tries are counted.
//   GET            the page as the invoice stands now (never writes to the invoice)
//   GET ?copy=pdf  the latest signed copy
//   POST action=agree (f = fingerprint of what was on screen, name) -> 303 back to the page
//   POST action=id    (id_photo)                                    -> 303 back to the page
// Nothing here changes money, lines, dates or status, and the code and names are never logged.
import {
  agreementsOn, isCode, loadAgreement, pageState, recordAgreement, latestAgreement, agreementPdf, copyEmailed,
  sendAgreementCopy, allowTry, agreedWhen,
} from './agreement.mjs';
import { closedPage, failedPage, unreadPage, slowPage, signPage, contractPage, agreedPage } from './agreement-page.mjs';
import { attachId, extraIds, ID_MAX_BYTES } from './id-attach.mjs';
import { paidByInvoice, paymentsByInvoice } from './ledger.mjs';
import { payStepsOf } from './pay-steps.mjs';
import { getSettings, htmlResponse } from './util.mjs';
import { sameSite } from './guard.mjs';

const ID_PER_LINK = 2;
const HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const page = (body, status = 200) => htmlResponse(body, status, HEADERS);
const back = (code, query = '') => new Response(null, { status: 303, headers: { ...HEADERS, Location: `/agree/${code}${query}` } });
const ipOf = (request) => request.headers.get('CF-Connecting-IP') || '';

// The card the invoice came from, when the customer may still add a photo ID to it.
async function idAsked(env, invoice) {
  if (!env.IDS || invoice.ask_id === 0 || !invoice.request_key || invoice.id_uploads >= ID_PER_LINK) return false;
  const card = await env.DB.prepare('SELECT id_object, id_file, id_deleted_at, extra_ids FROM requests WHERE request_key = ?1 AND deleted_at IS NULL').bind(invoice.request_key).first();
  if (!card) return false;
  if (invoice.ask_id === 1) return true;
  return !(card.id_object || (card.id_file && !card.id_deleted_at) || extraIds(card).length);
}

// -> { code, id, d, settings, state } ; state 'closed' for every code that opens nothing.
async function open(env, code) {
  const settings = await getSettings(env.DB);
  if (!agreementsOn(settings) || !isCode(code)) return { state: 'closed', settings };
  const row = await env.DB.prepare('SELECT id FROM invoices WHERE agree_code = ?1').bind(code).first();
  if (!row) return { state: 'closed', settings, miss: true };
  const d = await loadAgreement(env, row.id);
  return { id: row.id, d, settings, state: pageState(d, settings) };
}

async function copy(env, at) {
  if (at.state === 'closed' || !at.d.latest) return page(closedPage(), 404);
  const bytes = await agreementPdf(env, at.d.latest);
  return new Response(bytes, { status: 200, headers: { ...HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${String(at.d.invoice.number).replace(/[^A-Za-z0-9-]/g, '')}-agreement.pdf"` } });
}

async function show(env, request, code) {
  const url = new URL(request.url);
  const at = await open(env, code);
  // Guessing codes: each miss is counted for the address it came from.
  if (at.miss && !(await allowTry(env.DB, `miss:${ipOf(request)}`, 60))) return page(slowPage(), 429);
  if (url.searchParams.get('copy') === 'pdf') return copy(env, at);
  if (at.state === 'closed') return page(closedPage(), 404);
  const { d, settings } = at;
  if (at.state === 'contract') return page(contractPage(d));
  if (at.state === 'sign') return page(signPage(d, { code, notice: url.searchParams.get('n') || '' }));
  const paid = (await paidByInvoice(env.DB, [at.id]))[at.id] || 0;
  const payments = (await paymentsByInvoice(env.DB))[at.id] || [];
  const idNote = url.searchParams.get('id');
  return page(agreedPage(d, {
    code, settings, pay: payStepsOf(d.invoice, d.lines, { paid, payments }),
    when: agreedWhen(d.latest.agreed_at, { long: true }),
    mailed: await copyEmailed(env.DB, d.latest),
    ask: await idAsked(env, d.invoice),
    idNote: idNote === 'ok' && d.invoice.id_uploads > 0 ? 'ok' : (idNote === 'no' ? 'no' : ''),
  }));
}

async function agree(env, request, code, at, form, waitUntil) {
  const ip = ipOf(request);
  if (!(await allowTry(env.DB, `post:${ip}`, 20)) || !(await allowTry(env.DB, `link:${at.id}`, 10))) return page(slowPage(), 429);
  const result = await recordAgreement(env, at.id, {
    settings: at.settings, name: form.get('name'), fingerprint: form.get('f'), ip, userAgent: request.headers.get('User-Agent') || '',
  });
  if (!result.ok) return back(code, result.reason === 'closed' ? '' : `?n=${result.reason}`);
  if (result.fresh) {
    // The agreement is saved; the copy and its email follow, and the hourly run retries a failed one.
    const send = (async () => {
      const row = await latestAgreement(env.DB, at.id);
      await agreementPdf(env, row);
      await sendAgreementCopy(env, row);
    })().catch((e) => console.error('agreement copy left for the hourly run', result.id, e && e.message));
    if (waitUntil) waitUntil(send); else await send;
  }
  return back(code);
}

async function addPhoto(env, request, code, at, form) {
  if (at.state !== 'agreed' || !(await idAsked(env, at.d.invoice))) return back(code);
  if (!(await allowTry(env.DB, `id:${ipOf(request)}`, 10))) return page(slowPage(), 429);
  // The place is taken first, so two taps at once cannot pass the limit.
  const slot = await env.DB.prepare('UPDATE invoices SET id_uploads = id_uploads + 1 WHERE id = ?1 AND id_uploads < ?2').bind(at.id, ID_PER_LINK).run();
  if (slot.meta.changes !== 1) return back(code);
  let added = { ok: false };
  try {
    added = await attachId(env, at.d.invoice.request_key, form.get('id_photo'), { by: 'the customer on their invoice page', who: 'Customer' });
  } catch (e) {
    console.error('customer ID photo not stored', at.id, e && e.message);
  }
  if (!added.ok) await env.DB.prepare('UPDATE invoices SET id_uploads = id_uploads - 1 WHERE id = ?1 AND id_uploads > 0').bind(at.id).run();
  return back(code, added.ok ? '?id=ok' : '?id=no');
}

export async function handleAgree({ request, env, params, waitUntil }) {
  const code = String((params && params.code) || '');
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    try {
      return await show(env, request, code);
    } catch (e) {
      console.error('agreement page not read', e && e.message);
      return page(unreadPage(), 503);
    }
  }
  if (method !== 'POST') return new Response('not allowed', { status: 405, headers: { ...HEADERS, Allow: 'GET, HEAD, POST' } });
  if (!sameSite(request)) return new Response('cross-site request refused', { status: 403, headers: HEADERS });
  try {
    // Nothing this page takes is bigger than one photo.
    if (Number(request.headers.get('Content-Length') || 0) > ID_MAX_BYTES + 65536) {
      return isCode(code) ? back(code, '?id=no') : page(closedPage(), 404);
    }
    const at = await open(env, code);
    if (at.miss && !(await allowTry(env.DB, `miss:${ipOf(request)}`, 60))) return page(slowPage(), 429);
    if (at.state === 'closed') return page(closedPage(), 404);
    const form = await request.formData();
    const action = form.get('action');
    if (action === 'agree') return await agree(env, request, code, at, form, waitUntil);
    if (action === 'id') return await addPhoto(env, request, code, at, form);
    return back(code);
  } catch (e) {
    console.error('agreement post failed', e && e.message);
    return page(failedPage(), 500);
  }
}
