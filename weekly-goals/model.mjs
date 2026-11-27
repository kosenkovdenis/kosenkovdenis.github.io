export const DONE = 'Сделано';
export const EMPTY = 'Без статуса';
export const PREVIOUS_KEY = 'weekly-goals.previous-status.v1';
const DAY = 86_400_000;
const periodPattern = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s*[-–—]\s*(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/;
const months = /^(январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)(?:\s|$)/i;

export function isWeekTitle(title) { return periodPattern.test(title.trim()); }
export function dayInZone(date, timeZone) {
  const pieces = new Intl.DateTimeFormat('en-GB', { timeZone, year:'numeric', month:'numeric', day:'numeric' }).formatToParts(date);
  const value = key => Number(pieces.find(p => p.type === key).value);
  return Date.UTC(value('year'), value('month') - 1, value('day'));
}
function validDay(year, month, day) {
  const stamp = Date.UTC(year, month - 1, day), date = new Date(stamp);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? stamp : NaN;
}
export function weekPeriod(title, yearHint, today) {
  const m = title.trim().match(periodPattern);
  if (!m) return null;
  const [, sd, sm, sy, ed, em, ey] = m.map(Number);
  const crossesYear = em < sm;
  const currentYear = new Date(today).getUTCFullYear();
  const years = sy ? [sy] : ey ? [ey - Number(crossesYear)] : yearHint ? [yearHint] : [currentYear-1,currentYear,currentYear+1];
  const candidates = years.map(startYear => {
    const start = validDay(startYear,sm,sd), end = validDay(ey || startYear + Number(crossesYear),em,ed);
    return {start,end};
  }).filter(({start,end}) => Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 9*DAY);
  return candidates.sort((a,b) => Math.abs(a.start-today)-Math.abs(b.start-today))[0] || null;
}
export function chooseWeek(weeks, today) {
  const containing = weeks.filter(w => w.start <= today && w.end >= today);
  // A mistakenly dated eight-day tab can overlap its correctly dated neighbour.
  if (containing.length) return containing.sort((a,b) =>
    Math.abs((a.end-a.start)/DAY-6)-Math.abs((b.end-b.start)/DAY-6) || b.start-a.start)[0];
  return weeks.filter(w=>w.end<today).sort((a,b)=>b.end-a.end)[0] || [...weeks].sort((a,b)=>a.start-b.start)[0];
}
export function prettyPeriod(week, withYear = false) {
  const fmt = (n,opts) => new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',...opts}).format(n).replace(/\s*г\.$/,'');
  const a = new Date(week.start), b = new Date(week.end);
  const first = a.getUTCMonth()===b.getUTCMonth() && a.getUTCFullYear()===b.getUTCFullYear()
    ? a.getUTCDate() : fmt(week.start,{day:'numeric',month:'short',...(a.getUTCFullYear()!==b.getUTCFullYear()?{year:'numeric'}:{})});
  return first+'–'+fmt(week.end,{day:'numeric',month:'long',...(withYear?{year:'numeric'}:{})});
}
export function plural(n) { return n+' '+(n%10===1 && n%100!==11?'цель':n%10>=2 && n%10<=4 && !(n%100>=12 && n%100<=14)?'цели':'целей'); }
export function columnName(index) {
  let name = '';
  for (let n=index+1;n>0;n=Math.floor((n-1)/26)) name=String.fromCharCode(65+(n-1)%26)+name;
  return name;
}
export function columnsFor(header) {
  const names = header.map(s=>String(s??'').trim().toLowerCase());
  const pos = val=>names.indexOf(val);
  const status=pos('статус'), month=names.findIndex(s=>months.test(s)||s==='цель на месяц');
  let week=names.findIndex(s=>isWeekTitle(s)||s==='цель на неделю');
  if(week<0 && status>0 && month===status-2) week=status-1;
  return {vector:pos('вектор'),month,week,status,major:pos('major'),comment:pos('комментарий')};
}
export function cellText(cell) {
  return String(cell?.formattedValue ?? cell?.userEnteredValue?.stringValue ?? '');
}
function colorHex(style, theme) {
  const rgb=style?.rgbColor || theme?.[style?.themeColor] || (style && !style.themeColor ? style : null);
  if(!rgb || (!style?.rgbColor && !style?.themeColor && !['red','green','blue'].some(k=>k in rgb))) return null;
  return '#'+['red','green','blue'].map(k=>Math.round((rgb[k]||0)*255).toString(16).padStart(2,'0')).join('');
}
export function statusPalette(rules, statusIndex, theme={}) {
  const labels={};
  for(const rule of rules || []) {
    const b=rule.booleanRule;
    if(b?.condition?.type!=='CUSTOM_FORMULA') continue;
    const match=b.condition.values?.[0]?.userEnteredValue?.match(/^\s*=\s*\$?([a-z]+)\$?\d+\s*=\s*"((?:[^"]|"")*)"\s*$/i);
    if(!match || match[1].toUpperCase()!==columnName(statusIndex)) continue;
    const name=match[2].replace(/""/g,'"');
    const color=colorHex(b.format?.backgroundColorStyle||b.format?.backgroundColor,theme);
    if(name && color && !Object.hasOwn(labels,name)) Object.defineProperty(labels,name,{value:color,enumerable:true});
  }
  return labels;
}
export function safeLink(uri) {
  try {const u=new URL(uri);return ['https:','http:'].includes(u.protocol)?u.href:null;} catch {return null;}
}
export function cellLinks(cell) {
  const text=cellText(cell), links=[];
  function add(start,end,uri) {
    const href=safeLink(uri);
    if(href && start<end && !links.some(l=>l.start<end&&l.end>start)) links.push({start,end,href});
  }
  const runs=cell?.textFormatRuns||[];
  for(let i=0;i<runs.length;i++) add(runs[i].startIndex||0,runs[i+1]?.startIndex??text.length,runs[i].format?.link?.uri);
  if(!links.length) add(0,text.length,cell?.hyperlink||cell?.userEnteredFormat?.textFormat?.link?.uri);
  for(const m of text.matchAll(/https?:\/\/[^\s<>"«»]+/gi)){
    let part=m[0].replace(/[.,;:!?]+$/,'');
    while(part.endsWith(')') && part.split(')').length>part.split('(').length) part=part.slice(0,-1);
    add(m.index,m.index+part.length,part);
  }
  return links.sort((a,b)=>a.start-b.start);
}
export function extractGoals(grid, columns, palette, theme={}) {
  const goals=[], validations=new Set();
  for(const [offset,row] of (grid.rowData||[]).entries()){
    const index=(grid.startRow||0)+offset;
    const cells=row.values||[], get=k=>cells[columns[k]-(grid.startColumn||0)]||{};
    if(index===0) continue;
    const w=get('week'), text=cellText(w);
    if(!text.trim()) continue;
    const m=get('month'),s=get('status'),c=get('comment'),status=cellText(s).trim();
    if(s.dataValidation?.condition?.type==='ONE_OF_LIST') for(const v of s.dataValidation.condition.values||[]) if(v.userEnteredValue) validations.add(v.userEnteredValue);
    const fallback=colorHex(w.effectiveFormat?.backgroundColorStyle||w.effectiveFormat?.backgroundColor,theme);
    goals.push({index,vector:cellText(get('vector')).trim()||'Без вектора',month:cellText(m),week:text,status,
      major:/^(да|true|1)$/i.test(cellText(get('major')).trim()),comment:cellText(c),
      weekLinks:cellLinks(w),monthLinks:cellLinks(m),commentLinks:cellLinks(c),
      weekFormula:!!w.userEnteredValue?.formulaValue,commentFormula:!!c.userEnteredValue?.formulaValue,
      statusFormula:!!s.userEnteredValue?.formulaValue,color:status?(Object.hasOwn(palette,status)?palette[status]:fallback):null});
  }
  return {goals,statuses:[...new Set(['',...Object.keys(palette),...validations,...goals.map(g=>g.status)])]};
}
// Preserve rich formatting on the unchanged prefix/suffix, including embedded link labels.
export function editedCell(cell, after) {
  const before=cellText(cell), oldRuns=cell?.textFormatRuns||[];
  if(!after) return {};
  const result={userEnteredValue:{stringValue:after}};
  if(!oldRuns.length) return result;
  let left=0,right=0;
  while(left<Math.min(before.length,after.length)&&before[left]===after[left]) left++;
  while(right<Math.min(before.length-left,after.length-left)&&before.at(-1-right)===after.at(-1-right)) right++;
  const out=[], fmtAt=pos=>{let fmt={};for(const r of oldRuns){if((r.startIndex||0)>pos) break;fmt=r.format||{};}return fmt;};
  const add=(startIndex,format)=>{if(startIndex>=after.length) return;if(out.length&&out.at(-1).startIndex===startIndex) out.pop();if(JSON.stringify(out.at(-1)?.format||{})!==JSON.stringify(format))out.push({startIndex,format});};
  for(const run of oldRuns) if((run.startIndex||0)<left) add(run.startIndex||0,run.format||{});
  if(after.length-left-right>0){const prior=left?fmtAt(left-1):{};const next=right?fmtAt(before.length-right):{};
    add(left,JSON.stringify(prior)===JSON.stringify(next)?prior:{});
  }
  if(right){add(after.length-right,fmtAt(before.length-right));for(const r of oldRuns)if((r.startIndex||0)>before.length-right)add(r.startIndex+after.length-before.length,r.format||{});}
  // Bare URL text always points to its new address, even when edited inside a formerly linked run.
  const urls=cellLinks({formattedValue:after});
  if(urls.length){
    const checkpoints=new Set([0,...out.map(r=>r.startIndex),...urls.flatMap(l=>[l.start,l.end])]);
    const merged=[];let prev='{}';
    for(const idx of [...checkpoints].sort((a,b)=>a-b)){
      if(idx>=after.length)continue;
      const base={...(out.filter(r=>r.startIndex<=idx).at(-1)?.format||{})};
      const u=urls.find(l=>l.start<=idx&&l.end>idx);if(u)base.link={uri:u.href};
      if(JSON.stringify(base)!==prev){merged.push({startIndex:idx,format:base});prev=JSON.stringify(base);}
    }
    if(merged.length)result.textFormatRuns=merged;
  } else if(out.length) result.textFormatRuns=out;
  return result;
}
