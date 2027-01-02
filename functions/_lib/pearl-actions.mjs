// Pearl part B (22 Dec 2026): six small actions, each done only after a tap on its own card.
// The model names one tool and one customer. Code finds the job, builds the card and keeps the
// pending action; the tap sends back nothing but the card's id, and the job is read again before
// anything is written. Money is whole cents worked out here, never by the model.
// The writes are the ones the admin's own pages use; no rule is copied.
import { b64urlText, money, lineTotal, invoiceTotal, needsPrice } from './util.mjs';
import { loadEdit } from './admin-edit.mjs';
import { previewAutoDraft, makeAutoDraft, hasInvoice } from './auto-draft.mjs';
import { tickHow, applyTick, setHandTick, markCalled, stepLabel, MONEY_STEPS } from './steps.mjs';
import { addNote } from './calendar.mjs';
import { logEvent } from './requests.mjs';
import { shortName } from './requested.mjs';
import { serviceWords } from './callback-list.mjs';
import { normalizePhone, chicagoDate } from './reminders.mjs';
import { menuFor, fullText, quickCtx, smsHref, dayWords, BLANK, SIGN_OFF } from './quick-texts.mjs';
import { currentHolds } from './holds.mjs';
import { rentalDates } from './phone-requests.mjs';
import { findJob, SAY, words, same, near, POINTING } from './pearl-tools.mjs';

export const ACTIONS = ['add_note', 'mark_called', 'tick_step', 'draft_invoice', 'draft_text', 'send_invoice_copy'];
export const CARD_MINUTES = 10;
export const KEEP_DAYS = 30;
// The only steps Pearl ticks. Not money steps, and not "setup": that one emails the customer a
// thank-you the next morning.
export const TICKABLE = ['takedown', 'pickup', 'picked'];
const NOTE_MAX = 2000;
// A card still "doing" after this long was cut off: the phone, the signal or the server gave up.
export const STUCK_MS = 120000;
export const NOT_SURE_SENT = "I'm not sure the last copy went. Check Sent copies first.";
const WHAT = {
  add_note: 'note added', mark_called: 'marked called', tick_step: 'step ticked',
  draft_invoice: 'invoice draft made (not sent)', draft_text: 'text made ready for Messages', send_invoice_copy: 'invoice copy emailed',
};
// "Omar L." already ends the sentence.
const endName = (name) => `${shortName(name).replace(/\.$/, '')}.`;
export const ACT_SAY = {
  notYet: "I can't make changes yet. You can do it on the card.",
  working: "I'm still working on that one. Tap Yes again in two minutes.",
  stillUndoing: "I'm still undoing that one. Tap Undo again in two minutes.",
  cantSee: "I got cut off on that one and I can't read the job yet. Tap again in a moment. I won't do it twice.",
  who: 'Before I change anything, tell me who is holding this phone: Valerie or Owner.',
  noCard: "I don't have that card. Ask me again.",
  already: 'Already done.',
  old: 'That card is more than 10 minutes old. Ask me again.',
  newDay: 'It is a new day since I made that card. Ask me again.',
  moved: 'This job changed since I made that card, so I did not do it. Ask me again.',
  busy: 'Another change to this job is still saving. Try again in a moment.',
  unsure: "I'm not sure that saved. Open the card and look before you try again.",
  changed: 'This changed after I did it. Open the card.',
  notNow: 'Okay, I did nothing.',
  noUndo: 'There is nothing to undo on that card.',
  noteWords: 'I only save your words whole, as you typed them. Put the name first, like: add a note to Dana: the gate code is on the side.',
  textWords: 'I only use your words whole, as you typed them, so I made no card. Put the name first, like: text Dana: we are running late.',
  textWho: 'I could not tell for sure who that text is for, so I made no card. Put the name first, like: send Dana the running late text.',
  tooLong: 'That is longer than I can take in one go, so I made no card. Make it shorter and ask again.',
};

const cardLink = (key, label = 'Open the card') => ({ label, href: `/admin/#c-${b64urlText(key)}` });
const invoiceLink = (id) => ({ label: 'Open the invoice', href: `/admin/invoices/${id}` });
const say = (text, buttons) => ({ answer: { say: text, ...(buttons ? { buttons } : {}) } });
// No card over her words: the screen puts what she typed back in the box.
const again = (text) => ({ answer: { say: text, again: true } });
const iso = (ms) => new Date(ms).toISOString();
const phoneDigits = (p) => normalizePhone(p).replace(/\D/g, '');
const gone = (d) => Boolean(d.pr.void || d.st.status === 'void' || (d.inv && d.inv.status === 'void'));
// The saved texts that tell the customer something happened, and where the card shows it did.
const NOT_YET = {
  conf: { why: 'The card shows no deposit in yet', shown: (d) => d.s.depositIn },
  depback: { why: "The card doesn't show everything back in good shape", shown: (d) => d.s.returned && !(d.ret && d.ret.damaged) },
  today: {
    why: "The card doesn't show the games due back today",
    shown: (d, facts, today) => (facts.dates.ret || (d.bookings.find((b) => b.kind === 'rental_return') || {}).date) === today,
  },
};
function closed(d, job) {
  if (gone(d)) return say(`${shortName(d.r.name)}'s job is cancelled, so I left it alone.`, [cardLink(job.key)]);
  if (d.st.archived_at) return say('That card is put away. Bring it back first.', [cardLink(job.key)]);
  return null;
}
const jobNotes = async (db, key) => (await db.prepare('SELECT id, booking_id, body, hidden_at, updated_at FROM booking_notes WHERE request_key = ?1 OR booking_id IN (SELECT id FROM bookings WHERE request_key = ?1) ORDER BY id').bind(key).all()).results || [];

// Everything on the job a card could be out of date about. Any difference refuses the tap or undo.
async function fingerprint(db, key, d) {
  const copies = d.inv ? (await db.prepare('SELECT send_key, state FROM invoice_copy_sends WHERE invoice_id = ?1 ORDER BY send_key').bind(d.inv.id).all()).results || [] : [];
  const all = JSON.stringify([d.r, d.st, d.inv, d.lines, d.payments, d.bookings, d.ret, d.stored, await jobNotes(db, key), copies]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(all));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A note, or a text she words herself, is what she typed after the customer's name: all of it,
// character for character. The model writes none of it. Its copy is only compared with that, and
// any difference means no card: she is asked to type it again.
const straight = (s) => String(s).replace(/[‘’‛′ʼ]/g, "'").replace(/[“”„‟″]/g, '"');
// For comparing only: quote shapes, spacing, capitals, outer quotes and the closing stop made equal.
const plain = (s) => straight(s || '').replace(/\s+/g, ' ').trim().replace(/^["']+|["'.!?\s]+$/g, '').toLowerCase();
const RECIPIENT = new Set(['her', 'him', 'them']);
// The customer, by name or as "her", "him" or "them", counts only where the command puts them, at
// the very start: "text Omar", "can you text her", "let them know". A name or a "her" found later
// is part of the message: taking it for the customer would cut off the start of her words.
const ASKING = String.raw`^\s*(?:(?:hey|hi|ok|okay)[\s,]+)?(?:pearl[\s,:]+)?(?:(?:please|pls|plz)[\s,]+)?(?:(?:can|could|would|will)\s+(?:you|u)\s+(?:(?:please|pls|plz)\s+)?|i\s+(?:need|want)\s+(?:you\s+)?to\s+)?(?:just\s+)?`;
const VERB = String.raw`(?:(?:(?:add|leave|make|write|save|put)\s+(?:a\s+)?)?(?:(?:quick|new)\s+)?note(?:\s+(?:to|for|on))?|add\s+(?:this\s+)?to|send\s+(?:a\s+|the\s+)?(?:(?:quick|short|text|payment)\s+){0,2}?(?:text|message|note|reminder)(?:\s+to)?|(?:a\s+)?(?:quick\s+)?(?:text|message|txt|msg)(?:\s+(?:to|for|back))?|send|shoot|write(?:\s+to)?|reply(?:\s+to)?|tell|remind|ask)`;
const TO_THEM = new RegExp(String.raw`${ASKING}(?:${VERB}\s+(?:her|him|them)\b|let\s+(?:her|him|them)\s+know\b)`, 'i');
const BEFORE_NAME = new RegExp(String.raw`${ASKING}(?:(?:${VERB}|let)[\s,:\-–—]+)?(?:(?:the|mr\.?|mrs\.?|ms\.?|miss|dr\.?)\s+)?$`, 'i');
// What follows the customer may still be the command. "send Omar a text …": "a text" is skipped.
// "ask Omar for the gate code" is not a message she wrote, so only a colon, comma, dash or quote
// marks after "ask" say where her own words start. Returns where they start, or 0 for none.
function commandEnd(text, before, end) {
  const rest = text.slice(end);
  if (/\bask\b\W*(?:(?:her|him|them|the|mr|mrs|ms|miss|dr)\b\W*)?$/i.test(before)) return /^\s*(?:[:,–—"“]|-\s)/.test(rest) ? end : 0;
  const aText = /\b(?:send|shoot)\b\W*(?:(?:her|him|them|the|mr|mrs|ms|miss|dr)\b\W*)?$/i.test(before)
    && /^\s+a\s+(?:quick\s+)?(?:text\s+message|text|message)\b/i.exec(rest);
  return aText ? end + aText[0].length : end;
}
// Her sentence word by word, split as the finder splits a name, so "Omar:we" is two words.
const WORD = /[\p{L}\p{M}\p{N}]+(?:'s(?![\p{L}\p{N}])|(?<=s)'(?![\p{L}\p{N}]))?/giu;
const NAME_ENDS = /[:,–—]|\s-|-\s/;

const namedIn = (who) => {
  const named = words(who).filter((w) => w.length > 1);
  if (named.length > 1 && named[0] === 'the') named.shift();
  return named;
};
const pointing = (named) => named.every((w) => POINTING.has(w)); // no name at all, or only "her"

// The customer's name where the command puts it, found the way the finder found the customer: its
// own words (accents, 's and plurals), and the one-letter slip she confirmed on a name button.
function atCommand(text, name, named) {
  const said = [...text.matchAll(WORD)].map((m) => ({ w: words(m[0])[0], own: m[0].includes("'"), start: m.index, end: m.index + m[0].length }));
  let i = said.findIndex((t) => named.some((w) => same(t.w, w) || same(w, t.w)));
  if (i < 0) return null;
  const full = words(name);
  // Back over the rest of the name ("Omar Lane" when only "Lane" was picked), then only a command.
  let first = i;
  while (first > 0 && full.some((n) => same(said[first - 1].w, n) || near(said[first - 1].w || '', n))) first -= 1;
  const before = text.slice(0, said[first].start);
  return BEFORE_NAME.test(before) ? { said, i, full, before } : null;
}

// A saved text has none of her words to check, so this is what ties it to a customer: her sentence
// names them where the command puts them, or says "her", "him" or "them" there. Never whoever was
// opened last because the model left the name out, and never a name found inside her message.
function meantFor(sentence, name, who) {
  const text = straight(sentence);
  const named = namedIn(who);
  return pointing(named) ? TO_THEM.test(text) : Boolean(atCommand(text, name, named));
}

// Where the customer's name ends in her sentence, or 0 when the command does not put them there.
function nameEnd(text, name, who) {
  const named = namedIn(who);
  if (pointing(named)) {
    const to = (text.match(TO_THEM) || [''])[0];
    return to && commandEnd(text, to.replace(/\s+know$/i, ''), to.length);
  }
  const found = atCommand(text, name, named);
  if (!found) return 0;
  const { said, full, before } = found;
  let { i } = found;
  let j = full.findIndex((n) => same(said[i].w, n) || near(said[i].w || '', n));
  let k = named.indexOf(said[i].w);
  // "Omar Lane" and "Omar L." are one name; a colon, comma or dash ends it.
  while (said[i + 1] && !NAME_ENDS.test(text.slice(said[i].end, said[i + 1].start))) {
    const next = said[i + 1];
    const last = j < 0 ? '' : full[j + 1];
    if (last && (same(next.w, last) || (next.w === last[0] && text[next.end] === '.'))) j += 1;
    else if (k >= 0 && next.w && next.w === named[k + 1]) k += 1;
    else break;
    i += 1;
  }
  // "Omar's job: the gate code" names the job, not the start of her words.
  if (said[i].own && said[i + 1]?.w === 'job' && /^\s*[:,\-–—]/.test(text.slice(said[i + 1].end))) i += 1;
  const end = text[said[i].end] === '.' ? said[i].end + 1 : said[i].end;
  // "let Omar know we are late": "know" belongs to the command. "let Omar" without it asks nothing.
  if (!/\blet\s+(?:\S+\s+)?$/i.test(before)) return commandEnd(text, before, end);
  const know = /^\s+know\b/i.exec(text.slice(end));
  return know ? end + know[0].length : 0;
}

const trimmed = (s) => s.replace(/^[\s:,\-–—]+/, '').trim().replace(/^(?:"(.*)"|“(.*)”)$/s, (all, a, b) => a ?? b);
// Everything after the name (or the command's "her", "him", "them"), exactly as she typed it.
function tailAfter(question, name, who) {
  // straight() swaps one mark for one mark, so a place in the copy is the same place in hers.
  const end = nameEnd(straight(question), name, who);
  return end ? String(question).slice(end) : '';
}
const afterName = (question, name, who) => trimmed(tailAfter(question, name, who));

// "text Dana and say we are on our way": "and say" is still the command, and the rest is the text.
// Only straight after the name: after a colon or a quote mark every word is hers. The free model
// often picks a ready-made text for these, so its pick and its copy are not asked.
const SAY_THIS = /^(?:[\s,]|[-–—]\s*(?=and\s))*(?:and\s+(?:say|tell\s+(?:her|him|them)|let\s+(?:her|him|them)\s+know)|to\s+let\s+(?:her|him|them)\s+know|saying|to\s+say|to\s+tell\s+(?:her|him|them)|that\s+says)(?![\p{L}\p{N}'’])/iu;
function dictated(sentence, name, who) {
  const tail = tailAfter(sentence, name, who);
  const lead = SAY_THIS.exec(tail);
  return lead ? trimmed(tail.slice(lead[0].length)) : '';
}

// "text Omar and say we are on our way" is one person, whatever the model counts: the words after
// "and say" are the text, names and all. Returns the customer the command puts there, or ''. A
// second command inside those words ("..., tell Marcus too") is left to the model's two people.
export function dictatedTo(question, names) {
  const said = names.filter((n) => words(n).length);
  const who = said.find((n) => dictated(question, n, n));
  if (!who) return '';
  const told = straight(dictated(question, who, who)).toLowerCase();
  const also = said.filter((n) => n !== who).some((n) => {
    const name = straight(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:tell|text|txt|message|msg|send)\\s+${name}|${name}\\s+(?:too|as well))(?![\\p{L}\\p{N}])`, 'u').test(told);
  });
  return also ? '' : who;
}

// A colon, dash or quote mark straight after the name: everything after it is her message.
const MARKED = /^\s*(?:[:–—"“]|-\s)/;
// "let Ann know about the deposit" says what to write about, not what to write.
const TOPIC = /^(?:about|regarding|concerning|re)\b:?\s+(?!(?:\d|to\b|a\s+few|a\s+couple|an?\s+(?:hour|half|minute)|half\b|one\b|two\b|three\b|four\b|five\b|ten\b|fifteen\b|twenty\b|thirty\b|forty\b|fifty\b))/i;
// "the running late text" names a saved text. Anything more is her message, and hers wins.
const AROUND = new Set(['the', 'a', 'an', 'my', 'our', 'that', 'saved', 'quick', 'ready', 'text', 'message', 'reminder', 'one']);
function namesSaved(own, item) {
  const of = new Set(words(`${item.id} ${item.t}`));
  return words(own).every((w) => AROUND.has(w) || of.has(w));
}

// Code's own stop, behind the model's own reading: a "not" sitting on the command itself never
// ends in a card ("do not text Dana"). A "not" anywhere else is left alone, because "Dana can't
// make it, text her" and "tell Dana not to park there" both ask for something.
const HELD_VERB = '(?:text|tell|message|send|let|remind|write|note|add|ask|mark|check|tick|record|log|save|create|draft|update|mind)(?:s|ed|ing)?';
const BETWEEN = '(?:\\s+(?:need|needs|to|want|you|me|go|ahead|and|even|please|actually|yet|have|be|bother))*';
const NEGATION = new RegExp(`(?<![\\p{L}\\p{N}])(?:not|never|no|don't|dont)${BETWEEN}\\s+${HELD_VERB}(?![\\p{L}\\p{N}'])`, 'iu');
const FIRST_VERB = new RegExp(`(?<![\\p{L}\\p{N}'])${HELD_VERB}(?![\\p{L}\\p{N}'])`, 'iu');
function heldOff(tool, question) {
  const text = straight(question);
  const no = NEGATION.exec(text);
  if (!no) return false;
  // In a note or a text her words may say "not" themselves: only the first command counts.
  if (tool !== 'add_note' && tool !== 'draft_text') return true;
  const first = FIRST_VERB.exec(text);
  return first.index >= no.index;
}

function herWhole(copy, question, name, who) {
  if (!plain(copy)) return '';
  const rest = afterName(question, name, who);
  return plain(rest) === plain(copy) ? rest : '';
}

// The "__ minutes" in a ready-made text is never left for her to fill when her sentence says how
// long: "10 minutes", "forty minutes", "15 out", "an hour". Two times, or none, leave the blank to her.
const HOW_LONG = /(?<![\p{L}\p{N}:.$/])(?:(\d{1,3}(?:\s*(?:-|to)\s*\d{1,3})?|(?:twenty|thirty|forty|fifty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|sixty|ninety)(?:\s*(?:minutes?|mins?)|(?<=\d)(?=\s+(?:late|behind|out|away)(?![\p{L}\p{N}])))|((?:half\s+an|an?|one|two|\d)\s+(?:and\s+a\s+half\s+)?(?:hours?|hrs?)(?:\s+and\s+a\s+half)?))(?![\p{L}\p{N}])/giu;
function timed(body, said) {
  const found = [...said.matchAll(HOW_LONG)];
  if (found.length !== 1) return body;
  const [, n, hours] = found[0];
  return body.replace(`${BLANK} minutes`, () => hours || `${n} minute${n === '1' ? '' : 's'}`);
}

// The model sometimes names a saved text and hands back no words for a sentence that holds her
// message ("can you just text Omar we are late"). The saved text stands in only when it says what
// she said: she names it, her words are only how long, "on the way" or "she is booked", or what
// follows the name says what to write about. Anything else is her message, and the card shows it.
const STATUS = {
  late: /^(?:we|we're|i|i'm|am|are|running|late|behind|about|so|sorry)$/,
  omw: /^(?:we|we're|i|i'm|am|are|on|the|our|my|way|out|away|about|and|need|to|set|up)$/,
};
const BOOKED = /^(?:she|he|they|you)(?:\s+(?:is|are)|'s|'re)\s+booked[.!]*$/i;
const NOT_A_MESSAGE = /^(?:(?:for|of|to)(?![\p{L}\p{N}'])|(?:(?:please|pls|plz|now|again|back)[\s,.!?]*)+$)/iu;
function standsFor(message, item, items) {
  const text = straight(message).toLowerCase();
  if (NOT_A_MESSAGE.test(text) || namesSaved(text, item)) return true;
  // "the running late text for the 5:30 pickup" asks for a saved text.
  const asked = /^(?:the|a|an|my|our|that|this)\s.*?\b(?:text|reminder)\b/.exec(text);
  if (asked && items.some((x) => namesSaved(asked[0], x))) return true;
  if (item.id === 'conf') return BOOKED.test(text);
  if (!STATUS[item.id]) return false;
  const rest = text.replace(HOW_LONG, ' ');
  const says = rest !== text || (item.id === 'omw' && /\bon (?:the|our|my) way\b/.test(text));
  return says && (rest.match(/[\p{L}\p{N}']+/gu) || []).every((w) => STATUS[item.id].test(w));
}

// Which blank she still has to fill, shown as the sentence it sits in.
const blankNote = (body) => {
  const open = String(body).split(/(?<=[.!?])\s+|\n/).filter((x) => x.includes(BLANK));
  return open.length ? `Fill in the blank before you send: ${open.map((x) => `"${x}"`).join(' and ')}` : '';
};

async function textFacts(db, key, d) {
  const hold = (await currentHolds(db)).find((h) => h.request_key === key) || null;
  return {
    r: d.r, bookings: d.bookings, inv: d.inv ? { ...d.inv, balance: d.balance } : null, hold,
    dates: d.services.includes('rentals') ? rentalDates(d.r, d.bookings) : {},
  };
}

// One builder per tool -> { answer } (nothing to confirm) or the card's words and the payload.
const PLAN = {
  async add_note({ env, inputs, ctx, job, d }) {
    const note = typedBy(inputs, 'note', ctx, d.r.name).slice(0, NOTE_MAX);
    if (!note) return again(ctx.cut ? ACT_SAY.tooLong : ACT_SAY.noteWords);
    const n = (await jobNotes(env.DB, job.key)).filter((x) => !x.hidden_at).length;
    return { title: 'Add this note', before: n ? `${n} note${n === 1 ? '' : 's'} on this job` : 'No notes yet', after: 'This note is added', quote: note, payload: { note } };
  },

  async mark_called({ job, d }) {
    const no = closed(d, job);
    if (no) return no;
    const step = d.s.steps.find((s) => s.key === 'called');
    if (!step || step.done) return say(`${shortName(d.r.name)} is already marked called.`, [cardLink(job.key)]);
    return { title: 'Mark the call done', before: 'Called: not yet', after: 'Called: yes', payload: {} };
  },

  async tick_step(args) {
    const { inputs, job, d } = args;
    const wanted = String(inputs.step || '');
    if (wanted === 'called') return PLAN.mark_called(args);
    if (MONEY_STEPS.includes(wanted)) return say("I can't tick money steps. Open the card.", [cardLink(job.key)]);
    if (wanted === 'setup') return say("I can't tick Setup done: it emails them a thank-you the next morning. You can do it on the card.", [cardLink(job.key)]);
    if (wanted === 'returned') return say('Returns are checked in on the Returns page.', [{ label: 'Open Returns', href: `/admin/returns?k=${b64urlText(job.key)}` }]);
    const no = closed(d, job);
    if (no) return no;
    if (!TICKABLE.includes(wanted)) {
      const open = d.s.steps.filter((s) => !s.done && TICKABLE.includes(s.key));
      if (!open.length) return say("There's no step I can tick on this job. Open the card.", [cardLink(job.key)]);
      return say('Which step?', open.map((s) => ({ label: s.label, tool: 'tick_step', inputs: { pick: b64urlText(job.key), step: s.key } })));
    }
    const step = d.s.steps.find((s) => s.key === wanted);
    if (!step) return say(`This job has no "${stepLabel(wanted, d.services)}" step.`, [cardLink(job.key)]);
    if (step.done) return say(`"${step.label}" is ticked already.`, [cardLink(job.key)]);
    const how = tickHow(d.s, wanted);
    if (how.kind !== 'booking' && how.kind !== 'hand') return say('That step ticks itself. Nothing to tick here.', [cardLink(job.key)]);
    return { title: 'Tick this step', before: `${step.label}: not done`, after: `${step.label}: done`, payload: { step: wanted, how, label: step.label } };
  },

  async draft_invoice({ env, job, d }) {
    const no = closed(d, job);
    if (no) return no;
    if (await hasInvoice(env.DB, job.key)) return say('There is already an invoice for this job.', d.inv ? [invoiceLink(d.inv.id)] : [cardLink(job.key)]);
    const draft = await previewAutoDraft(env.DB, job.key);
    if (!draft) return say("I don't have enough on this request to make a draft.", [cardLink(job.key)]);
    const list = draft.lines.map((l) => `${l.description}: ${needsPrice(l) ? 'price to type' : money(lineTotal(l))}`);
    const unpriced = draft.lines.some(needsPrice);
    const total = invoiceTotal(draft.lines);
    list.push(unpriced && !total ? 'Total: no price yet' : `Total: ${money(total)}${unpriced ? ' before the missing prices' : ''}`);
    return { title: 'Make a draft invoice', before: 'No invoice', after: 'A draft with these lines. Nothing is sent.', quote: list.join('\n'), payload: { sig: draftSig(draft) } };
  },

  async draft_text({ env, inputs, ctx, job, d }) {
    const facts = await textFacts(env.DB, job.key, d);
    const c = quickCtx(facts);
    const menu = menuFor({ services: d.services, current: d.st.archived_at || gone(d) ? 'finished' : d.s.current });
    const items = [...menu.best.items, ...menu.groups.flatMap((g) => g.items)];
    // A tap on "Which text?" carries no model words: her sentence comes back with it.
    const sentence = ctx.tapped ? inputs.said : ctx.question;
    const told = sentence ? dictated(sentence, d.r.name, inputs.who) : '';
    // Cut off at the limit: part of what she dictated is missing.
    if (told && ctx.cut) return again(ACT_SAY.tooLong);
    let own = told || (inputs.words ? typedBy(inputs, 'words', ctx, d.r.name) : '');
    const tail = sentence && !told ? tailAfter(sentence, d.r.name, inputs.who) : '';
    if (MARKED.test(tail)) own = ctx.cut ? '' : trimmed(tail);
    const topic = !told && !MARKED.test(tail) && TOPIC.test(own || trimmed(tail));
    if (topic) own = '';
    // Words of hers that could not be copied whole never turn into a saved text: she is asked again.
    const lost = Boolean(inputs.words) && !own && !topic;
    if (lost && !inputs.quick) return again(ctx.cut ? ACT_SAY.tooLong : ACT_SAY.textWords);
    if (!own && sentence && !meantFor(sentence, d.r.name, inputs.who)) return again(ACT_SAY.textWho);
    if (phoneDigits(d.r.phone).length !== 10) return say(`There is no phone number on file for ${shortName(d.r.name)}, so I can't start a text.`, [cardLink(job.key)]);
    let q = told || lost ? null : items.find((x) => x.id === inputs.quick);
    // Her exact words win over a saved text, unless all they do is name it.
    if (q && own) { if (namesSaved(own, q)) own = ''; else q = null; }
    // A saved text she tapped is her choice. One the model picked has to say what she typed.
    else if (q && !topic && !inputs.chosen) {
      const message = trimmed(tail);
      if (message && !standsFor(message, q, items)) {
        if (ctx.cut) return again(ACT_SAY.tooLong);
        own = message;
        q = null;
      }
    }
    const words = q ? '' : own;
    const asked = sentence ? { said: sentence, who: inputs.who || '' } : {};
    const button = (x) => ({ label: x.t, tool: 'draft_text', inputs: { pick: b64urlText(job.key), quick: x.id, chosen: '1', ...asked } });
    // A saved text that states a fact is never picked for her unless the card shows that fact.
    // Her own tap on it is her say-so.
    const notYet = q && !ctx.tapped && NOT_YET[q.id];
    if (notYet && !notYet.shown(d, facts, ctx.today)) return say(`${notYet.why}, so I didn't pick "${q.t}". Which text?`, [...menu.best.items.filter((x) => x.id !== q.id), q].map(button));
    if (!q && !words) return say('Which text?', menu.best.items.map(button));
    const body = words ? `${words}\n${SIGN_OFF}` : timed(fullText(q, c), sentence ? afterName(sentence, d.r.name, inputs.who) : '');
    const warning = [blankNote(body), 'Nothing is sent until you press Send in Messages.', words && 'These are your words, as you typed them. Read it before you send.'].filter(Boolean).join(' ');
    return { title: 'Get this text ready', before: 'No text', after: 'It opens in your Messages', quote: body, warning, payload: { body, ...(words ? { words } : { quick: q.id }) } };
  },

  async send_invoice_copy({ env, job, d, copy }) {
    if (!d.inv) return say('There is no invoice for this job yet.', [cardLink(job.key)]);
    const to = copy.address(d.inv.customer_email);
    if (!to) return say('There is no email address on this invoice, so there is nowhere to send it.', [invoiceLink(d.inv.id)]);
    const blocked = copy.blocker(d.inv, d.lines);
    if (blocked) return say(blocked, [invoiceLink(d.inv.id)]);
    // 'sending' stays on a row when the mailer's answer never came back (admin.mjs sendInvoiceCopy).
    // The signed copy an agreement emails ('agreement-…') is not a copy of the invoice.
    const last = await env.DB.prepare("SELECT state, at FROM invoice_copy_sends WHERE invoice_id = ?1 AND channel = 'email' AND send_key NOT LIKE 'agreement-%' ORDER BY at DESC, rowid DESC LIMIT 1").bind(d.inv.id).first();
    return {
      title: 'Email a copy of the invoice',
      more: [['To', to], ['Invoice', d.inv.number], ['Total', money(invoiceTotal(d.lines))]],
      before: !last ? 'No extra copy emailed yet' : (last.state === 'sent' ? `Last copy emailed ${dayWords(chicagoDate(new Date(last.at)))}` : NOT_SURE_SENT),
      after: 'One email goes to this address',
      warning: "This sends an email. It can't be taken back.",
      payload: { invoiceId: d.inv.id, to },
    };
  },
};

const draftSig = (d) => JSON.stringify([d.lines, d.depositCents, d.dueDate]);

// Her own words for a card. A tap carries either what she already saw on a card, or (after "which
// Dana?") the model's copy with her sentence, checked here against the customer she picked.
function typedBy(inputs, field, ctx, name) {
  if (ctx.tapped && !inputs.said) return String(inputs[field] || '').trim();
  if (ctx.cut) return '';
  return herWhole(inputs[field], ctx.tapped ? inputs.said : ctx.question, name, inputs.who);
}

// The typed (or chosen) ask -> a card to confirm, or a plain answer. Writes only the pending card.
export async function propose(env, tool, inputs, ctx, copy) {
  if (!ctx.device) return { say: ACT_SAY.who, buttons: [{ label: 'Choose who I am', href: '/admin/pearl' }] };
  const db = env.DB;
  // Code can arrive before migration 0037: then there is nowhere to keep a card, so none is offered.
  const ready = await db.prepare('SELECT 1 FROM pearl_actions UNION ALL SELECT hidden_at FROM booking_notes LIMIT 1').first().then(() => true, (e) => { if (/no such (table|column)/i.test(String(e && e.message))) return false; throw e; });
  if (!ready) return { say: ACT_SAY.notYet, buttons: [{ label: 'Open the home page', href: '/admin/' }] };
  const own = tool === 'add_note' ? 'note' : (tool === 'draft_text' ? 'words' : '');
  if (!ctx.tapped && heldOff(tool, ctx.question)) return again(SAY.heldOff).answer;
  // A "her" inside the message never stands for whoever was opened last.
  if (own && !ctx.tapped && words(inputs.who).some((w) => RECIPIENT.has(w)) && !TO_THEM.test(straight(ctx.question))) {
    return again(own === 'note' ? ACT_SAY.noteWords : ACT_SAY.textWords).answer;
  }
  const found = await findJob(db, tool, { who: inputs.who, pick: inputs.pick }, { ...ctx, changing: true });
  if (found.answer) {
    // "Which Dana?" keeps what was asked for, so one tap on a name is enough. A copy that is not how
    // her sentence ends cannot be hers whole, whoever she picks, so she is asked to type it again.
    if (own && ctx.cut) return again(ACT_SAY.tooLong).answer;
    if (own && inputs[own] && !plain(ctx.question).endsWith(plain(inputs[own]))) return again(own === 'note' ? ACT_SAY.noteWords : ACT_SAY.textWords).answer;
    const keep = {};
    for (const k of ['step', 'quick', own]) if (k && inputs[k]) keep[k] = inputs[k];
    if (tool === 'draft_text' || (own && keep[own])) Object.assign(keep, { said: ctx.question, who: inputs.who });
    // "Which customer?" and "I can't find" offer nothing to tap, so her sentence goes back in the box.
    return { ...found.answer, ...(own && !found.answer.buttons ? { again: true } : {}), buttons: found.answer.buttons?.map((b) => (b.tool === tool ? { ...b, inputs: { ...b.inputs, ...keep } } : b)) };
  }
  const { job } = found;
  // Anything cut off on this job is read back first, and the new card says what happened.
  const left = (await db.prepare("SELECT * FROM pearl_actions WHERE request_key = ?1 AND status IN ('doing', 'undoing') AND claimed_at <= ?2 ORDER BY claimed_at DESC")
    .bind(job.key, iso(ctx.nowMs - STUCK_MS)).all()).results || [];
  const cut = [];
  for (const row of left) cut.push((await recover(env, row, ctx)).say);
  const earlier = [...new Set(cut)].join(' ');
  const d = await loadEdit(env, job.key);
  if (!d) return { say: SAY.dontHave };
  const plan = await PLAN[tool]({ env, inputs, ctx, job, d, copy });
  if (plan.answer) return plan.answer;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const digits = phoneDigits(d.r.phone);
  const card = {
    id,
    title: `${plan.title}: ${shortName(d.r.name)}`,
    rows: [
      ['Customer', `${d.r.name || 'No name'} · ${digits.length >= 4 ? `phone ends ${digits.slice(-4)}` : 'no phone on file'}`],
      ['Job', serviceWords(d.services)],
      ['Day', job.day ? dayWords(job.day) : 'No day yet'],
      ...(earlier ? [['Earlier', earlier]] : []),
      ...(plan.more || []),
      ['Before', plan.before],
      ['After', plan.after],
    ],
    quote: plan.quote || '',
    warning: plan.warning || '',
  };
  await db.prepare('INSERT INTO pearl_actions (id, device, who, tool, request_key, payload, card, fingerprint, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, ctx.device, ctx.who, tool, job.key, JSON.stringify({ ...plan.payload, today: ctx.today }), JSON.stringify(card), await fingerprint(db, job.key, d), iso(ctx.nowMs), iso(ctx.nowMs + CARD_MINUTES * 60000)).run();
  await db.prepare('INSERT INTO pearl_last (device, request_key, at) VALUES (?1, ?2, datetime(?3)) ON CONFLICT(device) DO UPDATE SET request_key = excluded.request_key, at = excluded.at')
    .bind(ctx.device, job.key, iso(ctx.nowMs)).run();
  return { say: '', card };
}

// The write each tool makes -> { before, after, say, buttons?, undo? } or { refused } / { unsure }.
const DO = {
  async add_note({ env, key, payload }) {
    const noteId = await addNote(env.DB, { id: null, request_key: key }, payload.note);
    return { before: {}, after: { noteId, note: payload.note }, say: 'Note added', undo: true };
  },
  async mark_called({ env, key }) {
    const row = await env.DB.prepare('SELECT called_at, confirmed_at, how, updated_at FROM request_steps WHERE request_key = ?1').bind(key).first();
    await markCalled(env.DB, key, { how: 'called' });
    return { before: { row: row || null }, after: { called: true }, say: 'Marked called', undo: true };
  },
  async tick_step({ env, key, payload }) {
    await applyTick(env.DB, key, payload.step, payload.how);
    return { before: { done: false }, after: { done: true, step: payload.step, how: payload.how }, say: `Ticked "${payload.label}"`, undo: true };
  },
  async draft_invoice({ env, key, payload, who }) {
    const db = env.DB;
    const draft = await previewAutoDraft(db, key);
    if (!draft || draftSig(draft) !== payload.sig) return { refused: 'The prices changed since I made that card. Ask me again.' };
    const status = await db.prepare('SELECT invoice_id, updated_at FROM request_status WHERE request_key = ?1').bind(key).first();
    const { results } = await db.prepare('SELECT id FROM bookings WHERE request_key = ?1 AND invoice_id IS NULL').bind(key).all();
    const invoiceId = await makeAutoDraft(env, key, { who });
    if (!invoiceId) return { refused: 'There is already an invoice for this job.' };
    return { before: { status: status || null, bookings: (results || []).map((b) => b.id) }, after: { invoiceId }, say: 'Draft invoice made, not sent', buttons: [invoiceLink(invoiceId)], undo: true };
  },
  async draft_text({ d, payload }) {
    const fill = blankNote(payload.body);
    return { before: {}, after: { text: payload.body }, say: fill ? `Ready. ${fill} Open it in Messages and press Send` : 'Ready. Open it in Messages and press Send', buttons: [{ label: 'Open in Messages', href: smsHref(d.r.phone, payload.body) }] };
  },
  async send_invoice_copy({ env, id, payload, copy }) {
    // The card's id is the send key: the same yes can never email twice.
    const sent = await copy.send(env, { invoiceId: payload.invoiceId, to: payload.to, key: id });
    if (!sent.ok) return sent.unsure ? { unsure: sent.error } : { refused: sent.error };
    return { before: {}, after: { to: payload.to }, say: sent.message };
  },
};

const UNDO = {
  async add_note({ env, key, after, now }) {
    await env.DB.prepare('UPDATE booking_notes SET hidden_at = ?1 WHERE id = ?2 AND request_key = ?3').bind(now, after.noteId, key).run();
  },
  // Put the row back as it was; with none before, the one Pearl made goes.
  async mark_called({ env, key, before }) {
    const row = before.row;
    if (!row) await env.DB.prepare('DELETE FROM request_steps WHERE request_key = ?1').bind(key).run();
    else await env.DB.prepare('UPDATE request_steps SET called_at = ?2, confirmed_at = ?3, how = ?4, updated_at = ?5 WHERE request_key = ?1').bind(key, row.called_at, row.confirmed_at, row.how, row.updated_at).run();
  },
  async tick_step({ env, key, after }) {
    if (after.how.kind === 'booking') await env.DB.prepare('UPDATE bookings SET done_at = NULL WHERE id = ?1 AND request_key = ?2').bind(after.how.bookingId, key).run();
    else await setHandTick(env.DB, key, after.step, false);
  },
  // Not the invoice page's Void button: that one cancels the whole job. Only Pearl's own draft is
  // voided and unhooked, and only while it is still a draft.
  async draft_invoice({ env, key, before, after }) {
    const db = env.DB;
    const voided = (await db.prepare("UPDATE invoices SET status = 'void', request_key = NULL WHERE id = ?1 AND status = 'draft' AND sent_at IS NULL").bind(after.invoiceId).run()).meta.changes === 1;
    if (!voided) return false;
    for (const bookingId of before.bookings) await db.prepare('UPDATE bookings SET invoice_id = NULL WHERE id = ?1 AND invoice_id = ?2').bind(bookingId, after.invoiceId).run();
    if (!before.status) await db.prepare('DELETE FROM request_status WHERE request_key = ?1 AND invoice_id = ?2').bind(key, after.invoiceId).run();
    else await db.prepare('UPDATE request_status SET invoice_id = ?3, updated_at = ?4 WHERE request_key = ?1 AND invoice_id = ?2').bind(key, after.invoiceId, before.status.invoice_id, before.status.updated_at).run();
    return true;
  },
};

// A history line that will not save never turns a finished change into "not sure".
const history = (db, key, what, who) => logEvent(db, key, what, who).catch((e) => console.error('pearl history', e && e.message));

const rowFor = async (db, id, device) => {
  if (!/^[0-9a-f]{32}$/.test(String(id || '')) || !device) return null;
  const row = await db.prepare('SELECT * FROM pearl_actions WHERE id = ?1').bind(id).first();
  return row && row.device === device ? row : null;
};

const SETTLED = {
  done: ACT_SAY.already,
  doing: "I'm already doing that one.",
  undoing: "I'm undoing that one.",
  cut: 'That one was cut off. Ask me again.',
  undone: 'That was undone. Ask me again if you still want it.',
  cancelled: 'You said Not now on that card. Ask me again.',
  refused: "I didn't do that one. Ask me again.",
  unsure: ACT_SAY.unsure,
};

// What is on the job now for one cut-off card: true done, false not done, null cannot tell.
const FOUND = {
  add_note: async (env, key, p) => Boolean(await env.DB.prepare('SELECT id FROM booking_notes WHERE request_key = ?1 AND body = ?2 AND hidden_at IS NULL').bind(key, p.note).first()),
  mark_called: async (env, key) => Boolean(await env.DB.prepare('SELECT 1 AS x FROM request_steps WHERE request_key = ?1 AND called_at IS NOT NULL').bind(key).first()),
  tick_step: async (env, key, p) => {
    const d = await loadEdit(env, key);
    if (!d) throw new Error('job not read');
    return Boolean(d.s.steps.find((s) => s.key === p.step)?.done);
  },
  draft_invoice: (env, key) => hasInvoice(env.DB, key),
  draft_text: async () => false,
  // The card's id was the send key, so this is that one email and no other.
  send_invoice_copy: async (env, key, p, id) => {
    const sent = await env.DB.prepare('SELECT state FROM invoice_copy_sends WHERE send_key = ?1').bind(id).first();
    if (!sent) return false;
    return sent.state === 'sent' ? true : null;
  },
};
const HAPPENED = {
  add_note: () => ['The note is on the job.', 'The note is not on the job.'],
  mark_called: () => ['It is marked as called.', 'It is not marked as called.'],
  tick_step: (p) => [`"${p.label}" is ticked.`, `"${p.label}" is not ticked.`],
  draft_invoice: () => ['There is an invoice for this job.', 'There is no invoice for this job.'],
  draft_text: () => ['', 'Nothing was sent: a text only goes when you press Send in Messages.'],
  send_invoice_copy: (p) => [`The copy was emailed to ${p.to}.`, 'No email went.', NOT_SURE_SENT],
};

// Reads the job and says what did or did not happen. Writes only Pearl's own row: nothing on the
// job is changed and nothing is sent again.
async function recover(env, row, ctx) {
  const key = row.request_key;
  const payload = JSON.parse(row.payload);
  const undoing = row.status === 'undoing';
  let found;
  try { found = await FOUND[row.tool](env, key, payload, row.id); } catch (e) {
    console.error('pearl recover', row.tool, e && e.message);
    return { say: ACT_SAY.cantSee, ...(undoing ? { undo: row.id } : { retry: true }) };
  }
  // An undo that did not finish can be tapped again; its own check refuses a half-done one.
  const next = undoing ? (found ? 'done' : 'undone') : 'cut';
  await env.DB.prepare('UPDATE pearl_actions SET status = ?3 WHERE id = ?1 AND status = ?2').bind(row.id, row.status, next).run();
  const [yesText, noText, unsureText] = HAPPENED[row.tool](payload);
  const say = `I got cut off on that one. ${found === null ? unsureText : (found ? yesText : noText)}`;
  if (undoing) return { say, buttons: [cardLink(key)], ...(found ? { undo: row.id } : {}) };
  const again = { pick: b64urlText(key) };
  for (const k of ['note', 'step', 'quick', 'words']) if (payload[k]) again[k] = payload[k];
  return { say, buttons: [...(found === true ? [] : [{ label: 'Make a new card', tool: row.tool, inputs: again }]), found === null ? lookAt(row, payload) : cardLink(key)] };
}

// Where she looks when Pearl is not sure: "Sent copies" is on the invoice, everything else on the card.
const lookAt = (row, payload) => (row.tool === 'send_invoice_copy' ? invoiceLink(payload.invoiceId) : cardLink(row.request_key));

const stuck = (row, nowMs) => row.claimed_at <= iso(nowMs - STUCK_MS);

// One claim per card, and one change at a time per job: two taps or two phones cannot both write.
const claim = async (db, row, from, to, nowMs, extra = '') => (await db.prepare(`UPDATE pearl_actions SET status = ?3, claimed_at = ?4 WHERE id = ?1 AND status = ?2 ${extra}
  AND NOT EXISTS (SELECT 1 FROM pearl_actions o WHERE o.request_key = ?5 AND o.id <> ?1 AND o.status IN ('doing', 'undoing') AND o.claimed_at > ?6)`)
  .bind(row.id, from, to, iso(nowMs), row.request_key, iso(nowMs - STUCK_MS)).run()).meta.changes === 1;
const setStatus = (db, id, status) => db.prepare('UPDATE pearl_actions SET status = ?2 WHERE id = ?1').bind(id, status).run();

// "Yes, do it". The tap carries the card id and nothing else.
export async function confirm(env, id, ctx, copy) {
  const db = env.DB;
  const row = await rowFor(db, id, ctx.device);
  if (!row) return { say: ACT_SAY.noCard };
  // A tap on a card that never finished: still running, or cut off and now read back.
  if (row.status === 'doing') return stuck(row, ctx.nowMs) ? recover(env, row, ctx) : { say: ACT_SAY.working, retry: true };
  // A second tap after a lost answer still gets its Undo.
  if (row.status !== 'pending') return { say: SETTLED[row.status] || ACT_SAY.noCard, buttons: [cardLink(row.request_key)], ...(row.status === 'done' && UNDO[row.tool] ? { undo: id } : {}) };
  if (row.expires_at <= iso(ctx.nowMs)) return { say: ACT_SAY.old };
  const payload = JSON.parse(row.payload);
  if (payload.today !== ctx.today) return { say: ACT_SAY.newDay };
  if (!(await claim(db, row, 'pending', 'doing', ctx.nowMs))) {
    const nowRow = await rowFor(db, id, ctx.device);
    return { say: nowRow.status === 'pending' ? ACT_SAY.busy : SETTLED[nowRow.status], ...(nowRow.status === 'pending' ? { retry: true } : {}) };
  }
  const key = row.request_key;
  const refuse = async (text) => { await setStatus(db, id, 'refused'); return { say: text, buttons: [cardLink(key)] }; };
  let started = false;
  try {
    const d = await loadEdit(env, key);
    if (!d) return await refuse(SAY.dontHave);
    if (d.r.isTest && !ctx.testMode) return await refuse('That is a TEST customer, and Pearl is not in test mode.');
    if ((await fingerprint(db, key, d)) !== row.fingerprint) return await refuse(ACT_SAY.moved);
    started = true;
    const out = await DO[row.tool]({ env, id, key, payload, d, copy, who: ctx.who });
    if (out.refused) return await refuse(out.refused);
    if (out.unsure) { await setStatus(db, id, 'unsure'); return { say: out.unsure, buttons: [lookAt(row, payload)] }; }
    const after = await loadEdit(env, key);
    await db.prepare("UPDATE pearl_actions SET status = 'done', before_json = ?2, after_json = ?3, after_fingerprint = ?4, confirmed_by = ?5, done_at = ?6 WHERE id = ?1")
      .bind(id, JSON.stringify(out.before), JSON.stringify(out.after), after ? await fingerprint(db, key, after) : null, ctx.who, iso(ctx.nowMs)).run();
    await history(db, key, `Pearl: ${WHAT[row.tool]}`, ctx.who);
    return { say: `${row.tool === 'draft_text' ? 'For' : 'Done for'} ${endName(d.r.name)} ${out.say}.`, buttons: [...(out.buttons || []), cardLink(key)], ...(out.undo ? { undo: id } : {}) };
  } catch (e) {
    console.error('pearl action', row.tool, e && e.message);
    await setStatus(db, id, started ? 'unsure' : 'pending').catch(() => {});
    return started ? { say: ACT_SAY.unsure, buttons: [lookAt(row, payload)] } : { say: "I couldn't read that job, so I did nothing. Try Yes again.", retry: true };
  }
}

// "Not now".
export async function cancel(env, id, ctx) {
  const row = await rowFor(env.DB, id, ctx.device);
  if (!row) return { say: ACT_SAY.noCard };
  const done = await env.DB.prepare("UPDATE pearl_actions SET status = 'cancelled' WHERE id = ?1 AND status = 'pending'").bind(id).run();
  return { say: done.meta.changes === 1 ? ACT_SAY.notNow : (SETTLED[row.status] || ACT_SAY.noCard) };
}

export async function undo(env, id, ctx) {
  const db = env.DB;
  const row = await rowFor(db, id, ctx.device);
  if (!row) return { say: ACT_SAY.noCard };
  if (row.status === 'undone') return { say: 'Already undone.' };
  if (row.status === 'undoing') return stuck(row, ctx.nowMs) ? recover(env, row, ctx) : { say: ACT_SAY.stillUndoing, undo: id };
  if (row.status !== 'done' || !UNDO[row.tool]) return { say: ACT_SAY.noUndo };
  const key = row.request_key;
  if (!(await claim(db, row, 'done', 'undoing', ctx.nowMs))) return { say: ACT_SAY.busy, undo: id };
  let started = false;
  try {
    const d = await loadEdit(env, key);
    if (!d || (await fingerprint(db, key, d)) !== row.after_fingerprint) {
      await setStatus(db, id, 'done');
      return { say: ACT_SAY.changed, buttons: [cardLink(key)] };
    }
    started = true;
    const ok = await UNDO[row.tool]({ env, key, before: JSON.parse(row.before_json), after: JSON.parse(row.after_json), now: iso(ctx.nowMs) });
    if (ok === false) { await setStatus(db, id, 'done'); return { say: ACT_SAY.changed, buttons: [cardLink(key)] }; }
    await db.prepare("UPDATE pearl_actions SET status = 'undone', undone_by = ?2, undone_at = ?3 WHERE id = ?1").bind(id, ctx.who, iso(ctx.nowMs)).run();
    await history(db, key, `Pearl: undone (${WHAT[row.tool]})`, ctx.who);
    return { say: `Undone. It is how it was before for ${endName(d.r.name)}`, buttons: [cardLink(key)] };
  } catch (e) {
    console.error('pearl undo', row.tool, e && e.message);
    await setStatus(db, id, started ? 'unsure' : 'done').catch(() => {});
    return { say: started ? ACT_SAY.unsure : "I couldn't read that job, so I did not undo it. Try again.", buttons: [cardLink(key)], ...(started ? {} : { undo: id }) };
  }
}

export const purgeActions = (db, nowMs) => db.prepare('DELETE FROM pearl_actions WHERE created_at < ?1').bind(iso(nowMs - KEEP_DAYS * 86400000)).run();
