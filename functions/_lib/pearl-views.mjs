// Pearl in the corner: a round chat button on every signed-in admin screen. From 700px it opens a
// small window that leaves the page usable; on a phone it is a sheet from the bottom. The thread
// stays with the browser tab, stored only as cipher text and dropped at sign-out. Everything from the database reaches the
// page as text (textContent), never as markup. No mic button: the iPhone keyboard has one. A change
// Pearl offers is a card with Yes, do it and Not now; only the newest card's buttons act.
const CSS = `
.pearlpill{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:40;display:none;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:60px;height:60px;margin:0;padding:0;border:0;border-radius:50%;background:var(--ink);color:#fff;font:600 13px/1.1 Inter,system-ui,sans-serif;box-shadow:0 4px 14px rgba(40,30,20,.28);cursor:pointer}
.pearlpill.pearlshow{display:flex}
body:has(.pearlroot){padding-bottom:92px}
.pearltop{display:inline-flex;align-items:center;gap:6px;min-height:48px;margin:0 0 0 auto;padding:0 12px;border:0;border-radius:24px;background:var(--ink);color:#fff;font:600 1rem Inter,system-ui,sans-serif;white-space:nowrap;cursor:pointer}
header.top:has(.pearltop){gap:4px 8px}
@media(max-width:359px){header.top:has(.pearltop) .brand{font-size:1.15rem}header.top:has(.pearltop) .menubtn{padding:0 8px;font-size:1rem}.pearltop{padding:0 10px}.pearltop svg{display:none}}
body:has(input:not([type=radio]):not([type=checkbox]):focus,textarea:focus,select:focus,.idview:not([hidden]),#admin-menu:target,[data-menu-btn][aria-expanded="true"],.undo-slot>*) .pearlpill,body.pearlon .pearlpill{display:none}
.pearlshade{position:fixed;inset:0;z-index:49;background:rgba(30,24,18,.45);cursor:pointer}
.pearlshade[hidden]{display:none}
.pearlsheet{position:fixed;z-index:50;display:grid;grid-template-rows:auto minmax(0,1fr) auto;overflow:hidden;background:var(--cream);color:var(--ink);font-size:18px;line-height:1.4;text-align:left;box-shadow:0 6px 34px rgba(30,24,18,.32)}
.pearlsheet[hidden]{display:none}
@media (max-width:699px){body.pearlon{overflow:hidden}
.pearlsheet{left:0;right:0;bottom:var(--pearlkb,0px);height:calc(100vh - 56px);height:calc(var(--pearlvh,100dvh) - 56px);border-radius:16px 16px 0 0}}
@media (min-width:700px){.pearlshade{display:none}
.pearlsheet{right:16px;bottom:calc(16px + var(--pearlkb,0px));width:380px;height:min(600px,80vh,calc(var(--pearlvh,100vh) - 32px));border:1px solid var(--line);border-radius:16px}
body:has(.undo-slot>*) .pearlsheet{bottom:calc(96px + var(--pearlkb,0px))}}
.pearlsheet button,.pearlsheet input,.pearlsheet a.pbtn{font:inherit;font-size:17px;min-height:48px;border-radius:10px;box-sizing:border-box}
.pearlsheet button,.pearlsheet a.pbtn{display:flex;align-items:center;justify-content:center;width:100%;margin:0;padding:8px 12px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-decoration:none;text-align:center}
.pearlhead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid var(--line)}
.pearlhead button{width:auto}
.pearlmid{position:relative;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:12px 14px;overflow-wrap:anywhere}
.pearlmid h3{font-size:18px;margin:14px 0 4px}
.pearlmid p{margin:0 0 8px}
.pearlme,.pearlher{box-sizing:border-box;border-radius:16px;padding:10px 14px;margin:0 0 12px}
.pearlme{width:fit-content;max-width:85%;margin-left:auto;border-bottom-right-radius:4px;background:var(--ink);color:#fff;white-space:pre-wrap}
.pearlher{width:fit-content;min-width:70%;max-width:94%;border:1px solid var(--line);border-bottom-left-radius:4px;background:var(--card)}
.pearlmid .pearlme p,.pearlmid .pearlher>p:last-child{margin:0}
.pearlher>h3:first-child,.pearlher>div:first-child>h3{margin-top:0}
.pearlher:has(>.pearlcard){width:auto;max-width:100%;border:0;padding:0;background:none}
.pearlrow{display:block;padding:10px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
a.pearlrow{position:relative;padding-right:24px}
a.pearlrow::after{content:"\\203A";position:absolute;right:4px;top:10px;color:var(--accent);font-weight:700}
.pearlrow small{display:block;color:var(--muted);font-size:16px}
.pearlacts{display:grid;gap:8px;margin-top:12px}
.pearlacts:empty{display:none}
.pearlfoot{border-top:1px solid var(--line);padding:8px 14px calc(8px + env(safe-area-inset-bottom));display:grid;gap:8px;background:var(--cream)}
.pearlbtns{display:flex;flex-wrap:wrap;gap:6px}
.pearlsheet .pearlbtns button{width:auto;min-height:44px;padding:4px 14px;border-radius:999px;font-size:16px}
.pearlsheet .pearlbtns .pearlmore{display:none}
.pearlfoot form{display:flex;gap:8px;margin:0}
.pearlsheet .pearlnote{margin:0;font-size:13px;line-height:1.35;color:var(--ink)}
.pearlsheet .pearlfoot input{flex:1;min-width:0;margin:0;padding:8px 10px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
.pearlsheet .pearlfoot form button{width:auto;background:var(--ink);color:#fff;border-color:var(--ink)}
@media (max-width:359px){.pearlbtns .pearlx{display:none}.pearlsheet .pearlbtns .pearlmore{display:flex}.pearlsheet .pearlbtns.all .pearlx{display:flex}.pearlsheet .pearlbtns.all .pearlmore{display:none}}
/* The keyboard is up, or the screen is short: the chips give their room to the thread. */
.pearlsheet.kb .pearlbtns{display:none}
@media (max-height:520px){.pearlsheet .pearlbtns{display:none}}
/* The card (panel screen 5) and its buttons. */
.pearlcard{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:12px}
.pearlmid .pearlcard h3{margin:0 0 8px;color:var(--ink)}
.pearlcard small{color:var(--muted);font-size:15px;margin-right:6px}
.pearlmid .pearlcard p{margin:0 0 6px}
/* While the newest answer is a card waiting for her, the chips step aside so Yes and Not now show. */
.pearlsheet:has([data-pearl-out]>:last-child .pearlyes) .pearlbtns{display:none}
.pearlquote{white-space:pre-wrap;margin:8px 0;padding:6px 12px;border-left:4px solid var(--accent)}
.pearlwarn{font-weight:700}
.pearlwarn:empty{display:none}
.pearlsheet .pearlacts .pearlyes{background:var(--ink);color:#fff;border-color:var(--ink)}
@media (prefers-color-scheme:dark){.pearlsheet{--cream:#1b1917;--ink:#f3eee6;--card:#26231f;--line:#4a443c;--muted:#bdb4a7;--accent:#e6ad92}
.pearlsheet .pearlacts .pearlyes,.pearlsheet .pearlfoot form button{background:#f3eee6;color:#1b1917;border-color:#f3eee6}
.pearlme{background:#f3eee6;color:#1b1917}}
@media print{.pearlroot{display:none}body:has(.pearlroot){padding-bottom:0}}`;

export const PEARL_BUTTONS = [
  ['Who owes me', 'who_owes', ''], ['Call backs', 'call_backs', ''], ['Tomorrow', 'day_list', 'tomorrow'],
  ['This weekend', 'day_list', 'weekend'], ['Games out', 'games_out', ''], ['What I forgot', 'not_done', ''],
];

// Kept as a string so the tests run the very code the phone runs.
export const PEARL_JS = `(function(){
var root=document.querySelector('[data-pearl]');if(!root)return;
var sheet=root.querySelector('[data-pearl-sheet]'),out=root.querySelector('[data-pearl-out]'),box=root.querySelector('[data-pearl-q]'),who=root.querySelector('[data-pearl-who]'),busy=false,opened=false;
var mid=root.querySelector('[data-pearl-mid]'),shade=root.querySelector('[data-pearl-shade]'),pill=root.querySelector('[data-pearl-open]'),live=null;
var win=typeof window!=='undefined'?window:{},vv=win.visualViewport;
function phone(){return Boolean(win.matchMedia&&win.matchMedia('(max-width:699px)').matches);}
function focus(n){if(n&&n.focus)n.focus({preventScroll:true});}
function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function fill(n,nodes){n.textContent='';nodes.forEach(function(k){n.appendChild(k);});return n;}
function say(cls,nodes){var n=fill(el('div',cls),nodes);out.appendChild(n);return n;}
/* Newest at the bottom. A short answer shows its end; a long list shows where it starts. */
function see(n){if(mid)mid.scrollTop=live&&live.yes?mid.scrollHeight:n.offsetTop-12;}
/* Only the newest card (or Undo) can be tapped. An older one says what became of it. */
function settle(c,text){c.acts.textContent='';c.note.textContent=text;if(live===c)live=null;if(c.entry){c.entry.done=text;save();}}
function retire(){if(live)settle(live,live.tried?"I couldn't hear back on this one. Check the job to see if it happened.":live.yes?'Not done. A newer card took its place.':'');}
/* The thread stays in this tab only, and only as cipher text: the key comes with a signed-in page and
   is never stored, so what is left after sign-out cannot be read. Signing out also removes it. */
var STORE='pnp_pearl',kept=[],dead=false,restoring=null,chain=Promise.resolve(),keyp=null,store=null;
var k=root.getAttribute&&root.getAttribute('data-k'),sub=win.crypto&&win.crypto.subtle;
try{store=win.sessionStorage;}catch(e){}
function bytes(t){var s=atob(t.replace(/-/g,'+').replace(/_/g,'/')),a=new Uint8Array(s.length),i;for(i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a;}
function base(a){var s='',i;for(i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s);}
function drop(){try{store.removeItem(STORE);}catch(e){}}
if(k&&sub&&store){keyp=sub.importKey('raw',bytes(k),'AES-GCM',false,['encrypt','decrypt']);keyp.catch(function(){});}
function save(){if(!keyp||dead)return;chain=chain.then(function(){var iv=win.crypto.getRandomValues(new Uint8Array(12));
  return keyp.then(function(key){return sub.encrypt({name:'AES-GCM',iv:iv},key,new TextEncoder().encode(JSON.stringify(kept)));})
    .then(function(c){if(!dead)store.setItem(STORE,base(iv)+'.'+base(new Uint8Array(c)));});}).catch(function(){});}
function keep(x){kept.push(x);if(kept.length>20)kept=kept.slice(-20);save();}
function replay(list){if(dead||!list.length)return;kept=list;opened=true;
  list.forEach(function(x,i){
    if(x.a){var b=say('pearlher',[]);draw(x.a,b,x);if(x.done!=null&&live&&live.entry===x)settle(live,x.done);return;}
    say('pearlme',[el('p',null,x.q)]);
    if(list[i+1]&&list[i+1].a)return;
    say('pearlher',[el('p',null,'No answer came back. Ask again.')]);
    if(i===list.length-1&&x.r&&!box.value)box.value=x.r;});}
function restore(){var raw=null;if(!keyp)return;try{raw=store.getItem(STORE);}catch(e){}
  if(!raw)return;busy=true;var p=raw.split('.');
  restoring=keyp.then(function(key){return sub.decrypt({name:'AES-GCM',iv:bytes(p[0])},key,bytes(p[1]));})
    .then(function(c){busy=false;restoring=null;replay(JSON.parse(new TextDecoder().decode(c)));}).catch(function(){busy=false;restoring=null;drop();});}
function row(x){var n=el(x.href?'a':'div','pearlrow',x.t);if(x.href)n.setAttribute('href',x.href);if(x.d)n.appendChild(el('small',null,x.d));return n;}
function button(b){if(b.href){var a=el('a','pbtn',b.label);a.setAttribute('href',b.href);return a;}
  if(b.fill)return tap(b.label,null,function(){box.value=b.fill;focus(box);});
  return tap(b.label,null,function(){var p={tool:b.tool};for(var k in (b.inputs||{}))p[k]=b.inputs[k];send(p,b.label);});}
function post(path,params){return new Promise(function(ok,ko){
  var t=win.setTimeout?win.setTimeout(function(){ko(new Error('slow'));},30000):null,done=function(f,v){if(t&&win.clearTimeout)win.clearTimeout(t);f(v);};
  fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params).toString()})
    .then(function(r){if(r.redirected||r.status===401)throw new Error('signin');return r.json();}).then(function(a){done(ok,a);},function(e){done(ko,e);});});}
/* Yes, Not now and Undo send the card's id only. A lost answer leaves the buttons: the server acts once. */
function act(step,id,c,lost){if(busy)return;busy=true;c.note.textContent='Working...';
  post('/admin/pearl/'+step,{id:id}).then(function(a){busy=false;if(a.retry){c.note.textContent=a.say;return;}
    settle(c,step==='do'?'You tapped Yes, do it.':step==='no'?'You tapped Not now.':'You tapped Undo.');var b=say('pearlher',[]),x={a:a};keep(x);draw(a,b,x);see(b);},
  function(e){busy=false;if(e&&e.message==='signin'){c.note.textContent='Please sign in again.';return;}c.tried=true;c.note.textContent=lost;});}
function tap(label,cls,go){var n=el('button',cls,label);n.setAttribute('type','button');n.onclick=go;return n;}
function card(c){retire();var w=el('div','pearlcard');w.appendChild(el('h3',null,c.title));
  c.rows.forEach(function(r){var p=el('p');p.appendChild(el('small',null,r[0]));p.appendChild(el('span',null,r[1]));w.appendChild(p);});
  if(c.quote)w.appendChild(el('blockquote','pearlquote',c.quote));
  if(c.warning)w.appendChild(el('p','pearlwarn',c.warning));
  var mine={yes:true,note:el('p','pearlwarn',''),acts:el('div','pearlacts')};mine.note.setAttribute('role','status');w.appendChild(mine.note);
  mine.acts.appendChild(tap('Yes, do it','pearlyes',function(){act('do',c.id,mine,"I couldn't hear back. Tap Yes again: it will only happen once.");}));
  mine.acts.appendChild(tap('Not now',null,function(){act('no',c.id,mine,"I couldn't hear back. Nothing happens unless you tap Yes.");}));
  w.appendChild(mine.acts);live=mine;return w;}
function draw(a,bubble,x){if(a.card){fill(bubble,[card(a.card)]);if(live)live.entry=x;return;}
  var nodes=[el('p',null,a.say||'')],held=[];
  if(a.notThis)nodes.push(tap('Not this one',null,function(){send({forget:'1'},'Not this one');}));
  (a.items||[]).forEach(function(x){nodes.push(row(x));});
  (a.blocks||[]).forEach(function(b){var w=el('div');w.appendChild(el('h3',null,b.title));b.items.forEach(function(x){w.appendChild(row(x));});if(b.more){w.hidden=true;held.push(w);}nodes.push(w);});
  var acts=el('div','pearlacts');(a.buttons||[]).forEach(function(b){acts.appendChild(button(b));});
  if(a.undo){retire();var mine={entry:x,note:el('p','pearlwarn',''),acts:el('div','pearlacts')};mine.note.setAttribute('role','status');live=mine;
    mine.acts.appendChild(tap('Undo',null,function(){act('undo',a.undo,mine,"I couldn't hear back. Tap Undo again.");}));nodes.push(mine.note,mine.acts);}
  if(held.length){var all=tap('See the whole list',null,function(){held.forEach(function(w){w.hidden=false;});all.textContent='That is the whole list.';all.onclick=null;});acts.appendChild(all);}
  nodes.push(acts);fill(bubble,nodes);}
function send(params,asked){if(busy)return;busy=true;var was=params.q||params.said;if(win.location)params.page=win.location.pathname+win.location.search;
  var mine=asked?say('pearlme',[el('p',null,asked)]):null,b=say('pearlher',[el('p',null,'Looking...')]);see(mine||b);if(asked)keep({q:asked,r:was});
  post('/admin/pearl/ask',params)
  .then(function(a){busy=false;var x={a:a};keep(x);draw(a,b,x);see(mine||b);if(a.again&&was&&!box.value)box.value=was;},function(e){busy=false;if(was&&!box.value)box.value=was;if(params.tool==='today')opened=false;fill(b,[el('p',null,e&&e.message==='signin'?'Please sign in again.':e&&e.message==='slow'?'That took too long. Try again.':(navigator.onLine===false||(e&&e.name==='TypeError')?'No internet. Try again.':"That didn't work. Try again."))]);see(mine||b);});}
/* On a phone the keyboard covers the bottom of the page: the sheet moves up to sit on top of it. */
function fit(){if(!vv||sheet.hidden||vv.scale>1.05)return;var under=Math.max(0,Math.round(win.innerHeight-vv.height-vv.offsetTop));
  sheet.style.setProperty('--pearlkb',under+'px');sheet.style.setProperty('--pearlvh',Math.round(vv.height)+'px');sheet.classList.toggle('kb',win.innerHeight-vv.height>150);}
if(vv){vv.addEventListener('resize',fit);vv.addEventListener('scroll',fit);}
function greet(){if(!opened&&!who){opened=true;send({tool:'today'});}}
function open(){sheet.hidden=false;shade.hidden=false;document.body.classList.add('pearlon');
  if(phone())sheet.setAttribute('aria-modal','true');else sheet.removeAttribute('aria-modal');
  fit();if(restoring)restoring.then(greet);else greet();
  focus(phone()?sheet:box);}
function close(){sheet.hidden=true;shade.hidden=true;document.body.classList.remove('pearlon');focus(from);}
var from=pill,topb=document.querySelector('[data-pearl-top]');
pill.onclick=function(){from=pill;open();};
if(topb)topb.onclick=function(){from=topb;open();};
/* The header button is the one she sees first. The round corner one shows only once that has
   scrolled away, and only where it lies on no button, link or box (24 Dec 2026). */
function corner(){
  pill.classList.remove('pearlshow');
  if(topb&&topb.getBoundingClientRect&&topb.getBoundingClientRect().bottom>0)return;
  pill.classList.add('pearlshow');
  var p=pill.getBoundingClientRect(),n=document.querySelectorAll('a[href],button,input,select,textarea,summary,label'),i,r;
  for(i=0;i<n.length;i++){
    if(n[i]===pill)continue;
    r=n[i].getBoundingClientRect();
    if(r.width&&r.height&&r.left<p.right&&r.right>p.left&&r.top<p.bottom&&r.bottom>p.top){pill.classList.remove('pearlshow');return;}
  }
}
if(win.addEventListener&&win.requestAnimationFrame){
  var due=false,later=function(){if(due)return;due=true;win.requestAnimationFrame(function(){due=false;corner();});};
  ['scroll','resize','load','click','toggle'].forEach(function(t){win.addEventListener(t,later,true);});
  later();
}
function wipe(){dead=true;kept=[];live=null;out.textContent='';drop();}
if(document.addEventListener)document.addEventListener('submit',function(e){var f=e.target;if(f&&f.getAttribute&&f.getAttribute('action')==='/admin/logout')wipe();},true);
/* A page brought back by the Back button shows the thread as it is now: none once signed out. */
if(win.addEventListener)win.addEventListener('pageshow',function(e){if(!e.persisted||dead)return;out.textContent='';kept=[];live=null;restore();});
restore();
shade.onclick=close;
root.querySelector('[data-pearl-close]').onclick=close;
if(document.addEventListener)document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!sheet.hidden&&(phone()||(root.contains&&root.contains(e.target))))close();});
root.querySelectorAll('[data-tool]').forEach(function(b){b.onclick=function(){var p={tool:b.getAttribute('data-tool')};if(b.getAttribute('data-day'))p.day=b.getAttribute('data-day');send(p,b.textContent);};});
var more=root.querySelector('[data-pearl-more]');more.onclick=function(){more.parentNode.classList.add('all');};
root.querySelector('[data-pearl-form]').onsubmit=function(e){e.preventDefault();var q=box.value.trim();if(!q||busy)return;if(phone())box.blur();send({q:q},q);box.value='';};
if(who)who.querySelectorAll('button').forEach(function(b){b.onclick=function(){fetch('/admin/pearl',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'device='+b.getAttribute('data-person')}).then(function(){who.remove();who=null;opened=true;send({tool:'today'});},function(){say('pearlher',[el('p',null,'No internet. Try again.')]);});};});
})();`;

export const PEARL_TOP = '<button type="button" class="pearltop" data-pearl-top aria-haspopup="dialog" aria-label="Ask Pearl"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/></svg>Pearl</button>';

export const PEARL_NOTE = 'Pearl reads the words you type and the job you ask about to find an answer. Do not type card numbers or passwords.';

export function pearlSheet({ who = '', key = '' } = {}) {
  const buttons = PEARL_BUTTONS.map(([label, tool, day], i) => `<button type="button"${i > 2 ? ' class="pearlx"' : ''} data-tool="${tool}"${day ? ` data-day="${day}"` : ''}>${label}</button>`).join('');
  const ask = who ? '' : '<div data-pearl-who><p>Who is this?</p><div class="pearlacts"><button type="button" data-person="valerie">Valerie</button><button type="button" data-person="owner">Owner</button></div></div>';
  return `<div class="pearlroot noprint" data-pearl${key ? ` data-k="${key}"` : ''}><style>${CSS}</style>
<button type="button" class="pearlpill" data-pearl-open aria-haspopup="dialog" aria-label="Ask Pearl"><svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/></svg><span>Pearl</span></button>
<div class="pearlshade" data-pearl-shade hidden></div>
<div class="pearlsheet" data-pearl-sheet role="dialog" tabindex="-1" aria-label="Ask Pearl" hidden>
<div class="pearlhead"><strong>Ask Pearl</strong><button type="button" data-pearl-close>Close</button></div>
<div class="pearlmid" data-pearl-mid>${ask}<div data-pearl-out aria-live="polite"></div></div>
<div class="pearlfoot"><div class="pearlbtns">${buttons}<button type="button" class="pearlmore" data-pearl-more>More</button></div>
<form data-pearl-form><input data-pearl-q type="text" maxlength="301" enterkeyhint="send" autocomplete="off" aria-label="Ask Pearl" placeholder="Type, or use the mic"><button type="submit">Ask</button></form><p class="pearlnote">${PEARL_NOTE}</p></div>
</div><script>${PEARL_JS}</script></div>`;
}
