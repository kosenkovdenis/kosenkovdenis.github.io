import {DONE,EMPTY,cellLinks,chooseWeek,dayInZone,plural,prettyPeriod} from './model.mjs';
import {SheetsClient} from './sheets.mjs';
import {access,currentToken,forgetToken,pickSheet,prepareGoogle} from './google.mjs';
import {googleConfig} from './config.mjs?v=3';
import {demoCatalog,demoWeek} from './demo.mjs';

const $=id=>document.getElementById(id);
const storageKey='weekly-goals.v1.';
function read(key,fallback){try{return JSON.parse(localStorage.getItem(storageKey+key))??fallback;}catch{return fallback;}}
function store(key,value){try{if(value===null)localStorage.removeItem(storageKey+key);else localStorage.setItem(storageKey+key,JSON.stringify(value));}catch{/* Private browsing or full local storage: online work remains available. */}}
const state={mode:'welcome',catalog:null,week:null,data:null,busy:false,filter:null,notice:'',cached:false,followingCurrentWeek:true,openGoal:null,day:null};
let config={...googleConfig,...read('config',{})}, fileId=read('file',''), cache=read('cache',{}), examples=read('examples',{});
let toastTimer,dirty=false;
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!=null)el.textContent=text;return el;};
function btn(cls,txt,fn){const el=node('button',cls,txt);el.type='button';el.addEventListener('click',fn);return el;}
function message(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=!text;if(text)toastTimer=setTimeout(()=>{$('toast').hidden=true;},4100);}
function info(text='',error=false){
  const el=$('notice');el.textContent=text;el.hidden=!text;el.classList.toggle('error',error);
}
function knownConfig(){return /^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(config.clientId)&&/^AIza[\w-]{20,}$/.test(config.pickerKey);}
function rich(el,text,links=[]){
  el.replaceChildren();let offset=0;
  for(const l of links){if(l.start<offset||l.end>text.length||!/^https?:\/\//i.test(l.href))continue;
    el.append(document.createTextNode(text.slice(offset,l.start)));
    const a=node('a','',text.slice(l.start,l.end));a.href=l.href;a.target='_blank';a.rel='noopener noreferrer';el.append(a);offset=l.end;
  }el.append(document.createTextNode(text.slice(offset)));
}
function activeDay(){return dayInZone(new Date(),state.catalog?.zone||'Europe/Moscow');}
function wantedWeek(){return chooseWeek(state.catalog?.weeks||[],activeDay());}
function noticeText(){
  if(state.notice)return state.notice;
  const notes=[];if(state.mode==='demo')notes.push('Пример. Изменения хранятся только на этом устройстве.');
  if(state.cached && state.followingCurrentWeek && state.week?.end<activeDay()){
    return navigator.onLine?'Показана сохранённая неделя. Нажмите «Обновить», чтобы проверить текущую.':'Нет интернета. Показана последняя сохранённая неделя.';
  }
  if(!state.cached && state.week && state.week.id===wantedWeek()?.id && state.week.end<activeDay())notes.push('Для текущей недели ещё нет вкладки. Показана последняя доступная.');
  if(state.cached && state.mode==='live'){
    const date=cache.items?.[state.week.id]?.at;
    const time=date?new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:state.catalog.zone}).format(date):'';
    notes.push('Сохранённая копия'+(time?' от '+time:'')+'. Для свежих данных нажмите «Обновить».');
  }
  return notes.join(' ');
}
function persist(){
  if(state.mode==='demo'){
    examples[state.week.id]=state.data;
    for(const id of Object.keys(examples)) if(!state.catalog.weeks.some(w=>w.id===id))delete examples[id];
    store('examples',examples);return;
  }
  if(state.mode!=='live'||!state.week||!state.data)return;
  if(cache.file!==fileId)cache={file:fileId,items:{}};
  cache.catalog=state.catalog;cache.last=state.week.id;
  cache.items[state.week.id]={at:Date.now(),data:state.data};
  const keep=new Set([String(state.week.id),String(wantedWeek()?.id)]);
  for(const id of Object.keys(cache.items))if(!keep.has(id))delete cache.items[id];
  store('cache',cache);
}
function controls(){
  const on=!!state.week&&!!state.data, weeks=state.catalog?.weeks||[], i=weeks.findIndex(w=>w.id===state.week?.id);
  $('board').hidden=!on;$('welcome').hidden=on;$('today').hidden=!on;$('refresh').hidden=!on||state.mode==='demo';
  $('prev').disabled=state.busy||i<=0;$('next').disabled=state.busy||i<0||i>=weeks.length-1;
  for(const id of ['today','refresh','connect','try-demo','settings','save','select-file','disconnect','back','close-setup'])$(id).disabled=state.busy;
  document.querySelectorAll('.goal button,.stats button').forEach(el=>el.disabled=state.busy || el.dataset.readonly==='true');
  $('app').setAttribute('aria-busy',String(state.busy));
}
function render(){
  controls();info(noticeText());
  if(!state.data||!state.week)return;
  const {goals}=state.data, year=new Date(activeDay()).getUTCFullYear();
  $('period').textContent=prettyPeriod(state.week,new Date(state.week.end).getUTCFullYear()!==year);
  $('total').textContent=plural(goals.length);
  const counts=new Map();for(const g of goals)counts.set(g.status,(counts.get(g.status)||0)+1);
  if(state.filter!==null && !counts.has(state.filter))state.filter=null;
  $('stats').replaceChildren();
  const order=[...new Set([DONE,'','В календаре','Аскеза',...counts.keys()])];
  for(const status of order){
    const n=counts.get(status)||0;if(!n)continue;
    const b=btn('stat','',()=>{state.filter=state.filter===status?null:status;render();});b.append(node('strong','',n),node('span','',status||EMPTY));
    b.setAttribute('aria-pressed',String(state.filter===status));b.setAttribute('aria-label',(status||EMPTY)+', '+n);$('stats').append(b);
  }
  const list=$('goals');list.replaceChildren();let prior=null,box=null;
  const presented=goals.filter(g=>state.filter===null||state.filter===g.status);
  const groups=[];
  for(const g of presented){if(prior!==g.vector){groups.push({vector:g.vector,rows:[]});prior=g.vector;}groups.at(-1).rows.push(g);}
  for(const group of groups){box=node('section','group');const head=node('div','group-header');head.append(node('h2','',group.vector),node('span','group-count',plural(group.rows.length)));box.append(head);list.append(box);
    for(const g of group.rows){
      const done=g.status===DONE, row=node('div','goal'+(done?' done':''));
      if(/^#[a-f0-9]{6}$/i.test(g.color||''))row.style.setProperty('--row-color',g.color);
      const check=btn('check'+(done?' checked':''),'',()=>void changeStatus(g));check.dataset.row=g.index;
      check.setAttribute('aria-pressed',String(done));check.setAttribute('aria-label',(done?'Вернуть предыдущий статус':'Отметить как сделано')+' — '+g.week);
      if(g.statusFormula)check.dataset.readonly='true';
      const open=btn('open','',()=>openCard(g));const title=node('span','goal-week');
      if(g.major){const star=node('span','star','★');star.setAttribute('aria-label','Важная цель');title.append(star);}
      title.append(document.createTextNode(g.week));const month=node('span','goal-month');month.append(node('span','month-label','Месяц · '),document.createTextNode(g.month||'—'));
      open.append(title,month,node('span','goal-status',g.status||EMPTY));row.append(check,open);box.append(row);
    }
  }
  if(!goals.length)list.append(node('p','empty','В этой вкладке пока нет заполненных целей на неделю.'));
  controls();
}
async function run(fn,where='notice'){
  if(state.busy)return;
  state.busy=true;controls();
  try {await fn();}catch(e){
    if(e.status===401)forgetToken();
    const text=e.message||'Не удалось выполнить действие.';
    if(where==='detail'&&$('detail').open)$('detail-error').textContent=text;
    else if(where==='setup'&&$('setup').open)$('setup-error').textContent=text;
    else {state.notice=text;info(text,true);}
  }finally{state.busy=false;controls();}
}
function beginDemo(){
  state.mode='demo';state.catalog=demoCatalog();const w=wantedWeek();state.week=w;state.data=examples[w.id]||demoWeek(w);state.filter=null;state.cached=false;state.followingCurrentWeek=true;state.notice='';state.day=activeDay();render();window.scrollTo(0,0);
}
async function loadWeek(w,client){
  if(!w)throw new Error('В файле пока нет недельных вкладок с целью и статусом.');
  let data,cached=false;
  if(state.mode==='demo')data=examples[w.id]||demoWeek(w);
  else if(!client && cache.file===fileId && cache.items?.[w.id]){data=cache.items[w.id].data;cached=true;}
  else{if(!navigator.onLine)throw new Error('Эта неделя ещё не сохранена на устройстве. Откройте её при подключении к интернету.');client ||= new SheetsClient(fileId,await access(config.clientId));data=await client.load(w);}
  state.week=w;state.data=data;state.cached=cached;state.followingCurrentWeek=w.id===wantedWeek()?.id;state.filter=null;state.notice='';state.day=activeDay();
  if(!cached)persist();render();window.scrollTo(0,0);
}
async function enterLive(selectNew=false,stay=false){
  if(!knownConfig()){openSetup();return;}
  // This call is reached directly from the user's tap, including on standalone iOS.
  const token=await access(config.clientId);
  if($('setup').open)$('setup').close();
  const id=selectNew||!fileId?await pickSheet(config,token):fileId;
  if(!id)return;
  const client=new SheetsClient(id,token), catalog=await client.catalog();
  const today=dayInZone(new Date(),catalog.zone);
  const currentWeek=chooseWeek(catalog.weeks,today);
  const w=(stay&&id===fileId?catalog.weeks.find(s=>s.id===state.week?.id):null)||currentWeek;
  if(!w)throw new Error('В выбранном файле не найдены недельные вкладки с датами, целью и статусом.');
  const data=await client.load(w);
  fileId=id;store('file',id);Object.assign(state,{mode:'live',catalog,week:w,data,filter:null,cached:false,followingCurrentWeek:w.id===currentWeek?.id,notice:'',day:today});persist();render();window.scrollTo(0,0);
}
function openSetup(){
  $('connection-info').textContent=fileId?'Таблица подключена к этому устройству.':'Для подключения выберите файл в окне Google.';
  $('client-id').value=config.clientId||'';$('picker-key').value=config.pickerKey||'';$('custom-fields').open=!knownConfig();
  $('custom-fields').hidden=!!googleConfig.clientId&&!!googleConfig.pickerKey;
  $('disconnect').hidden=!fileId;$('setup-error').textContent='';if(!$('setup').open)$('setup').showModal();
  prepareGoogle().catch(()=>{});
}
function openCard(g,note=''){
  state.openGoal=g;dirty=false;
  $('detail-context').textContent=g.vector+' · '+prettyPeriod(state.week);
  rich($('detail-month'),g.month||'Не указана',g.monthLinks);rich($('read-week'),g.week,g.weekLinks);$('read-week').hidden=false;
  $('edit-week').value=g.week;$('edit-week').hidden=true;$('edit-text').hidden=!!g.weekFormula;
  const sel=$('edit-status');sel.replaceChildren();for(const s of new Set([...state.data.statuses,DONE,g.status]))sel.add(new Option(s||EMPTY,s));
  sel.value=g.status;sel.disabled=!!g.statusFormula;tint(sel.value);
  $('edit-comment').value=g.comment;$('edit-comment').readOnly=!!g.commentFormula||state.week.columns.comment<0;
  $('comment-links').hidden=!g.commentLinks?.length;if(g.commentLinks?.length)rich($('comment-links'),g.comment,g.commentLinks);
  $('detail-error').textContent=note||((g.weekFormula||g.statusFormula||g.commentFormula)?'Поля с формулами редактируются в Google Таблицах.':'');
  if(!$('detail').open)$('detail').showModal();
}
function tint(value){const color=state.data?.palette?.[value];$('edit-status').style.backgroundColor=/^#[a-f0-9]{6}$/i.test(color||'')?color:'';}
function closeCard(){if(state.busy)return;if(dirty&&!confirm('Закрыть карточку без сохранения изменений?'))return;$('detail').close();}
function patchInMemory(g,changes){
  Object.assign(g,changes);
  for(const field of ['week','comment'])if(Object.hasOwn(changes,field))g[field+'Links']=cellLinks({formattedValue:g[field]});
  g.color=state.data.palette[g.status]||null;
}
async function update(g,changes,restore=false){
  if(state.mode==='demo'){
    if(restore && g.previous==null)return {chooseStatus:true};
    if(restore)changes.status=g.previous;
    if(Object.hasOwn(changes,'status') && g.status!==changes.status)g.previous=changes.status===DONE?g.status:null;
    patchInMemory(g,changes);persist();render();return {};
  }
  if(!navigator.onLine)throw new Error('Для записи в Google Таблицу нужен интернет.');
  const client=new SheetsClient(fileId,await access(config.clientId));
  const result=await client.save(state.week,g,changes,{restore});
  if(result.chooseStatus)return result;
  const oldFilter=state.filter;state.notice='';
  try{state.data=await client.load(state.week);state.cached=false;}
  catch{patchInMemory(g,result.changes);state.cached=true;state.notice='Google принял изменение. Для проверки обновите неделю.';}
  state.filter=oldFilter;persist();render();return {};
}
function changeStatus(g){return run(async()=>{
  const done=g.status===DONE,result=await update(g,done?{}:{status:DONE},done);
  if(result.chooseStatus){openCard(g,'Прежний статус этой отметки неизвестен. Выберите, какой поставить.');$('edit-status').focus();return;}
  message(done?'Предыдущий статус восстановлен':'Отмечено как сделано');
});}
function moveWeek(step){return run(async()=>{
  const i=state.catalog.weeks.findIndex(w=>w.id===state.week.id);
  const w=state.catalog.weeks[i+step];if(!w)return;
  const client=state.mode==='live'&&currentToken()&&navigator.onLine?new SheetsClient(fileId,currentToken()):null;
  await loadWeek(w,client);
});}
$('prev').onclick=()=>moveWeek(-1);$('next').onclick=()=>moveWeek(1);
$('today').onclick=()=>run(()=>state.mode==='demo'?loadWeek(wantedWeek()):navigator.onLine?enterLive(false):loadWeek(wantedWeek()));
$('refresh').onclick=()=>run(()=>enterLive(false,!state.followingCurrentWeek));
$('connect').onclick=()=>run(()=>enterLive(!fileId));$('try-demo').onclick=beginDemo;
$('settings').onclick=openSetup;$('close-setup').onclick=()=>$('setup').close();
$('setup-form').onsubmit=e=>{e.preventDefault();void run(async()=>{
  const next={clientId:$('client-id').value.trim(),pickerKey:$('picker-key').value.trim()};
  if(!/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(next.clientId)||!/^AIza[\w-]{20,}$/.test(next.pickerKey))throw new Error('Укажите идентификатор веб-клиента и браузерный ключ Google Picker.');
  if(next.clientId!==config.clientId){forgetToken();fileId='';cache={};store('file',null);store('cache',null);Object.assign(state,{mode:'welcome',catalog:null,week:null,data:null,cached:false,notice:''});render();}
  config=next;store('config',config);await enterLive(true);
},'setup');};
$('disconnect').onclick=()=>{if(!confirm('Удалить сохранённую неделю и подключение с этого устройства?'))return;
  forgetToken();fileId='';cache={};for(const k of ['file','cache','config'])store(k,null);config={...googleConfig};
  Object.assign(state,{mode:'welcome',catalog:null,week:null,data:null,notice:'',filter:null,cached:false});$('setup').close();render();
};
$('edit-text').onclick=()=>{$('read-week').hidden=true;$('edit-week').hidden=false;$('edit-week').focus();$('edit-text').hidden=true;};
$('edit-form').oninput=()=>{dirty=true;};$('edit-status').onchange=()=>{dirty=true;tint($('edit-status').value);};
$('back').onclick=closeCard;$('detail').addEventListener('cancel',e=>{e.preventDefault();closeCard();});
$('setup').addEventListener('cancel',e=>{if(state.busy)e.preventDefault();});
$('edit-form').onsubmit=e=>{e.preventDefault();void run(async()=>{
  const g=state.openGoal,changes={};
  if(!g.weekFormula&&$('edit-week').value!==g.week)changes.week=$('edit-week').value;
  if(!changes.week?.trim() && Object.hasOwn(changes,'week'))throw new Error('Введите цель на неделю.');
  if(!g.statusFormula&&$('edit-status').value!==g.status)changes.status=$('edit-status').value;
  if(!$('edit-comment').readOnly&&$('edit-comment').value!==g.comment)changes.comment=$('edit-comment').value;
  if(Object.keys(changes).length){await update(g,changes);message('Изменения сохранены');}
  dirty=false;$('detail').close();
},'detail');};
function resume(){
  if(document.hidden||state.busy||$('detail').open||$('setup').open||!state.catalog)return;
  if(state.day===activeDay())return;
  if(state.mode==='demo')beginDemo();
  else if(currentToken()&&navigator.onLine)void run(()=>enterLive());
  else {
    state.day=activeDay();state.followingCurrentWeek=true;
    const current=wantedWeek();
    if(current && cache.items?.[current.id])void run(()=>loadWeek(current));
    else {state.cached=true;render();}
  }
}
document.addEventListener('visibilitychange',resume);window.addEventListener('pageshow',resume);setInterval(resume,60000);
if(fileId&&cache.file===fileId&&cache.catalog?.weeks?.length){
  state.mode='live';state.catalog=cache.catalog;const want=wantedWeek();
  const w=cache.items?.[want?.id]?want:cache.catalog.weeks.find(x=>x.id===cache.last);
  if(w&&cache.items?.[w.id]){state.week=w;state.data=cache.items[w.id].data;state.cached=true;state.day=activeDay();}
}
render();prepareGoogle().catch(()=>{});
if('serviceWorker' in navigator && window.isSecureContext)navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
