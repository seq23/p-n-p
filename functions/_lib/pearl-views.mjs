// The Ask Pearl button and sheet (panel screens 1-4). Everything from the database reaches the
// page as text (textContent), never as markup. No mic button: the iPhone keyboard has one. A change
// Pearl offers (part B, screen 5) is a card with Yes, do it and Not now.
const CSS = `
.pearlpill{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:40;min-height:48px;padding:0 20px;border:0;border-radius:999px;background:var(--ink);color:#fff;font:600 17px/1 Inter,system-ui,sans-serif;box-shadow:0 4px 14px rgba(40,30,20,.28)}
body:has(.pearlroot){padding-bottom:80px}
body:has(input:not([type=radio]):not([type=checkbox]):focus,textarea:focus,select:focus,.idview:not([hidden]),#admin-menu:target,[data-menu-btn][aria-expanded="true"],.undo-slot>*) .pearlpill,body.pearlon .pearlpill{display:none}
body.pearlon{overflow:hidden}
.pearlsheet{position:fixed;inset:0;z-index:50;display:grid;grid-template-rows:auto 1fr auto;background:var(--cream);color:var(--ink);font-size:18px;line-height:1.4;text-align:left}
.pearlsheet[hidden]{display:none}
.pearlsheet button,.pearlsheet input,.pearlsheet a.pbtn{font:inherit;font-size:17px;min-height:48px;border-radius:10px;box-sizing:border-box}
.pearlsheet button,.pearlsheet a.pbtn{display:flex;align-items:center;justify-content:center;width:100%;margin:0;padding:8px 12px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-decoration:none;text-align:center}
.pearlhead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid var(--line)}
.pearlhead button{width:auto}
.pearlmid{overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 14px;overflow-wrap:anywhere}
.pearlmid h3{font-size:18px;margin:14px 0 4px}
.pearlmid p{margin:0 0 8px}
.pearlrow{display:block;padding:10px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
a.pearlrow{position:relative;padding-right:24px}
a.pearlrow::after{content:"\\203A";position:absolute;right:4px;top:10px;color:var(--accent);font-weight:700}
.pearlrow small{display:block;color:var(--muted);font-size:16px}
.pearlacts{display:grid;gap:8px;margin-top:12px}
.pearlfoot{border-top:1px solid var(--line);padding:8px 14px calc(8px + env(safe-area-inset-bottom));display:grid;gap:8px;background:var(--cream)}
.pearlbtns{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pearlsheet .pearlbtns .pearlmore{display:none}
.pearlfoot form{display:flex;gap:8px;margin:0}
.pearlsheet .pearlfoot input{flex:1;min-width:0;margin:0;padding:8px 10px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
.pearlsheet .pearlfoot form button{width:auto;background:var(--ink);color:#fff;border-color:var(--ink)}
@media (max-width:359px){.pearlbtns{grid-template-columns:1fr}.pearlbtns .pearlx{display:none}.pearlsheet .pearlbtns .pearlmore{display:flex}.pearlbtns.all .pearlx{display:flex}.pearlsheet .pearlbtns.all .pearlmore{display:none}}
@media (max-height:520px){.pearlsheet .pearlbtns{display:none}}
/* The card (panel screen 5) and its buttons. */
.pearlcard{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:12px}
.pearlmid .pearlcard h3{margin:0 0 8px;color:var(--ink)}
.pearlcard small{color:var(--muted);font-size:15px;margin-right:6px}
.pearlmid .pearlcard p{margin:0 0 6px}
/* While a card waits for her, the quick buttons step aside so Yes and Not now are on the screen. */
.pearlsheet:has(.pearlcard) .pearlbtns{display:none}
.pearlquote{white-space:pre-wrap;margin:8px 0;padding:6px 12px;border-left:4px solid var(--accent)}
.pearlwarn{font-weight:700}
.pearlwarn:empty{display:none}
.pearlsheet .pearlacts .pearlyes{background:var(--ink);color:#fff;border-color:var(--ink)}
@media (prefers-color-scheme:dark){.pearlsheet{--cream:#1b1917;--ink:#f3eee6;--card:#26231f;--line:#4a443c;--muted:#bdb4a7;--accent:#e6ad92}
.pearlsheet .pearlacts .pearlyes,.pearlsheet .pearlfoot form button{background:#f3eee6;color:#1b1917;border-color:#f3eee6}}
@media print{.pearlroot{display:none}body:has(.pearlroot){padding-bottom:0}}`;

export const PEARL_BUTTONS = [
  ['Who owes me', 'who_owes', ''], ['Call backs', 'call_backs', ''], ['Tomorrow', 'day_list', 'tomorrow'],
  ['This weekend', 'day_list', 'weekend'], ['Games out', 'games_out', ''], ['What I forgot', 'not_done', ''],
];

// Kept as a string so the tests run the very code the phone runs.
export const PEARL_JS = `(function(){
var root=document.querySelector('[data-pearl]');if(!root)return;
var sheet=root.querySelector('[data-pearl-sheet]'),out=root.querySelector('[data-pearl-out]'),box=root.querySelector('[data-pearl-q]'),who=root.querySelector('[data-pearl-who]'),busy=false,opened=false;
function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function show(nodes){out.textContent='';nodes.forEach(function(n){out.appendChild(n);});out.scrollTop=0;}
function row(x){var n=el(x.href?'a':'div','pearlrow',x.t);if(x.href)n.setAttribute('href',x.href);if(x.d)n.appendChild(el('small',null,x.d));return n;}
function button(b){if(b.href){var a=el('a','pbtn',b.label);a.setAttribute('href',b.href);return a;}
  var n=el('button',null,b.label);n.setAttribute('type','button');n.onclick=function(){var p={tool:b.tool};for(var k in (b.inputs||{}))p[k]=b.inputs[k];send(p);};return n;}
function post(path,params){return fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params).toString()})
  .then(function(r){if(r.redirected||r.status===401)throw new Error('signin');return r.json();});}
/* Yes, Not now and Undo send the card's id only. A lost answer leaves the buttons: the server acts once. */
function act(step,id,note,lost){if(busy)return;busy=true;note.textContent='Working...';
  post('/admin/pearl/'+step,{id:id}).then(function(a){busy=false;if(a.retry)note.textContent=a.say;else draw(a);},
  function(e){busy=false;note.textContent=e&&e.message==='signin'?'Please sign in again.':lost;});}
function tap(label,cls,go){var n=el('button',cls,label);n.setAttribute('type','button');n.onclick=go;return n;}
function card(c){var w=el('div','pearlcard');w.appendChild(el('h3',null,c.title));
  c.rows.forEach(function(r){var p=el('p');p.appendChild(el('small',null,r[0]));p.appendChild(el('span',null,r[1]));w.appendChild(p);});
  if(c.quote)w.appendChild(el('blockquote','pearlquote',c.quote));
  if(c.warning)w.appendChild(el('p','pearlwarn',c.warning));
  var note=el('p','pearlwarn',''),acts=el('div','pearlacts');note.setAttribute('role','status');w.appendChild(note);
  acts.appendChild(tap('Yes, do it','pearlyes',function(){act('do',c.id,note,"I couldn't hear back. Tap Yes again: it will only happen once.");}));
  acts.appendChild(tap('Not now',null,function(){act('no',c.id,note,"I couldn't hear back. Nothing happens unless you tap Yes.");}));
  w.appendChild(acts);return w;}
function draw(a){if(a.card){show([card(a.card)]);return;}
  var nodes=[el('p',null,a.say||'')],held=[];
  if(a.notThis){var no=el('button',null,'Not this one');no.setAttribute('type','button');no.onclick=function(){send({forget:'1'});};nodes.push(no);}
  (a.items||[]).forEach(function(x){nodes.push(row(x));});
  (a.blocks||[]).forEach(function(b){var w=el('div');w.appendChild(el('h3',null,b.title));b.items.forEach(function(x){w.appendChild(row(x));});if(b.more){w.hidden=true;held.push(w);}nodes.push(w);});
  var acts=el('div','pearlacts');(a.buttons||[]).forEach(function(b){acts.appendChild(button(b));});
  if(a.undo){var note=el('p','pearlwarn','');note.setAttribute('role','status');nodes.push(note);acts.appendChild(tap('Undo',null,function(){act('undo',a.undo,note,"I couldn't hear back. Tap Undo again.");}));}
  if(held.length){var all=el('button',null,'See the whole list');all.setAttribute('type','button');all.onclick=function(){held.forEach(function(w){w.hidden=false;});all.hidden=true;};acts.appendChild(all);}
  nodes.push(acts);show(nodes);}
function send(params){if(busy)return;busy=true;show([el('p',null,'Looking...')]);var was=params.q||params.said;
  post('/admin/pearl/ask',params)
  .then(function(a){busy=false;draw(a);if(a.again&&was&&!box.value)box.value=was;},function(e){busy=false;show([el('p',null,e&&e.message==='signin'?'Please sign in again.':(navigator.onLine===false||(e&&e.name==='TypeError')?'No internet. Try again.':"That didn't work. Try again."))]);});}
function open(){sheet.hidden=false;document.body.classList.add('pearlon');if(!opened&&!who){opened=true;send({tool:'today'});}}
function close(){sheet.hidden=true;document.body.classList.remove('pearlon');opened=false;}
root.querySelector('[data-pearl-open]').onclick=open;
root.querySelector('[data-pearl-close]').onclick=close;
root.querySelectorAll('[data-tool]').forEach(function(b){b.onclick=function(){var p={tool:b.getAttribute('data-tool')};if(b.getAttribute('data-day'))p.day=b.getAttribute('data-day');send(p);};});
var more=root.querySelector('[data-pearl-more]');more.onclick=function(){more.parentNode.classList.add('all');};
root.querySelector('[data-pearl-form]').onsubmit=function(e){e.preventDefault();var q=box.value.trim();if(!q||busy)return;box.blur();send({q:q});box.value='';};
if(who)who.querySelectorAll('button').forEach(function(b){b.onclick=function(){fetch('/admin/pearl',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'device='+b.getAttribute('data-person')}).then(function(){who.remove();who=null;opened=true;send({tool:'today'});},function(){show([el('p',null,'No internet. Try again.')]);});};});
})();`;

export function pearlSheet({ who = '' } = {}) {
  const buttons = PEARL_BUTTONS.map(([label, tool, day], i) => `<button type="button"${i > 2 ? ' class="pearlx"' : ''} data-tool="${tool}"${day ? ` data-day="${day}"` : ''}>${label}</button>`).join('');
  const ask = who ? '' : '<div data-pearl-who><p>Who is this?</p><div class="pearlacts"><button type="button" data-person="valerie">Valerie</button><button type="button" data-person="owner">Owner</button></div></div>';
  return `<div class="pearlroot noprint" data-pearl><style>${CSS}</style>
<button type="button" class="pearlpill" data-pearl-open aria-haspopup="dialog">Ask Pearl</button>
<div class="pearlsheet" data-pearl-sheet role="dialog" aria-modal="true" aria-label="Ask Pearl" hidden>
<div class="pearlhead"><strong>Ask Pearl</strong><button type="button" data-pearl-close>Close</button></div>
<div class="pearlmid">${ask}<div data-pearl-out aria-live="polite"></div></div>
<div class="pearlfoot"><div class="pearlbtns">${buttons}<button type="button" class="pearlmore" data-pearl-more>More</button></div>
<form data-pearl-form><input data-pearl-q type="text" maxlength="301" enterkeyhint="send" autocomplete="off" aria-label="Ask Pearl" placeholder="Type, or tap the keyboard mic"><button type="submit">Ask</button></form></div>
</div><script>${PEARL_JS}</script></div>`;
}
