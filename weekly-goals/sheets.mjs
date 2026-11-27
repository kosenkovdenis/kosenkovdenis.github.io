import { DONE, PREVIOUS_KEY, cellText, columnName, columnsFor, dayInZone, editedCell, extractGoals, isWeekTitle, statusPalette, weekPeriod } from './model.mjs';

const root = 'https://sheets.googleapis.com/v4/spreadsheets/';
const cellFields = 'formattedValue,userEnteredValue,hyperlink,textFormatRuns,userEnteredFormat(textFormat/link),effectiveFormat(backgroundColor,backgroundColorStyle),dataValidation(condition)';
const gridFields = 'startRow,startColumn,rowData(values('+cellFields+'))';
const quoted = name => "'"+name.replace(/'/g,"''")+"'";
const sameColumns = (a,b) => ['vector','month','week','status','major','comment'].every(k=>a[k]===b[k]);
const keyFor = s => { let hash=2166136261; for(let i=0;i<s.length;i++) hash=Math.imul(hash^s.charCodeAt(i),16777619); return (hash>>>0).toString(36); };
const recordFor = (id, text, from) => JSON.stringify({sheet:id,goal:keyFor(text),from});

export class SheetsClient {
  constructor(id, token) {
    if(!/^[\w-]{12,160}$/.test(id)) throw new Error('Выберите Google Таблицу.');
    this.id=id;this.token=token;
  }
  async api(suffix='', parameters={}, body) {
    const uri=new URL(root+this.id+suffix);
    for(const [key,v] of Object.entries(parameters)) for(const item of [].concat(v)) uri.searchParams.append(key,item);
    const options={method:body?'POST':'GET',cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+this.token}};
    if(body){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
    let response;
    try {response=await fetch(uri,options);} catch {throw new Error('Связь с Google прервалась. Обновите неделю, чтобы проверить результат.');}
    if(!response.ok){
      const payload=await response.json().catch(()=>({})), reason=payload.error?.details?.find(x=>x.reason)?.reason;
      const messages={400:'Google отклонил операцию. Обновите неделю и попробуйте ещё раз.',401:'Срок входа истёк. Войдите в Google ещё раз.',403:'Google не разрешил доступ. Выберите таблицу в нужном аккаунте и проверьте право редактирования.',404:'Таблица или вкладка недоступна. Выберите файл снова.',429:'Google попросил немного подождать. Повторите через минуту.'};
      const e=new Error(reason==='SERVICE_DISABLED'?'В проекте Google нужно включить Google Sheets API.':(messages[response.status]||'Google временно недоступен. Обновите неделю чуть позже.'));
      e.status=response.status;throw e;
    }
    return response.json();
  }
  async catalog() {
    const obj=await this.api('',{fields:'properties(timeZone),sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)))'});
    const zone=obj.properties?.timeZone||'Europe/Moscow',today=dayInZone(new Date(),zone);
    const tabs=(obj.sheets||[]).map(s=>s.properties).filter(s=>isWeekTitle(s.title));
    const weeks=[];
    for(let i=0;i<tabs.length;i+=30){
      const part=tabs.slice(i,i+30);
      const result=await this.api('/values:batchGet',{ranges:part.map(s=>quoted(s.title)+'!A1:'+columnName(Math.min(s.gridProperties.columnCount,52)-1)+'1')});
      part.forEach((tab,j)=>{
        const header=result.valueRanges?.[j]?.values?.[0]||[], columns=columnsFor(header);
        const annual=header.find(x=>/цель.*20\d\d/i.test(String(x)));
        const year=Number(String(annual||'').match(/20\d\d/)?.[0]);
        const period=weekPeriod(tab.title,year,today);
        if(period && columns.week>=0 && columns.status>=0) weeks.push({id:tab.sheetId??0,title:tab.title,rows:tab.gridProperties.rowCount,columns,...period});
      });
    }
    weeks.sort((a,b)=>a.start-b.start||a.end-b.end);
    return {zone,weeks};
  }
  async load(week) {
    const c=week.columns, col=columnName(c.week), start=quoted(week.title)+'!';
    const scan=await this.api('/values/'+encodeURIComponent(start+col+'2:'+col+Math.max(2,week.rows)));
    const end=1+(scan.values?.length||0), max=Math.max(...Object.values(c));
    const res=await this.api('',{ranges:start+'A1:'+columnName(max)+end,
      fields:'properties(spreadsheetTheme/themeColors),sheets(properties(sheetId),conditionalFormats,data('+gridFields+'))'});
    const sheet=res.sheets?.find(s=>(s.properties?.sheetId??0)===week.id);
    if(!sheet) throw new Error('Вкладка перемещена. Обновите список недель.');
    const theme=Object.fromEntries((res.properties?.spreadsheetTheme?.themeColors||[]).map(p=>[p.colorType,p.color?.rgbColor]));
    const palette=statusPalette(sheet.conditionalFormats,c.status,theme);
    return {palette,...extractGoals(sheet.data?.[0]||{},c,palette,theme)};
  }
  async previous(week,index) {
    const lookup={visibility:'PROJECT',metadataKey:PREVIOUS_KEY,locationMatchingStrategy:'EXACT_LOCATION',
      metadataLocation:{dimensionRange:{sheetId:week.id,dimension:'ROWS',startIndex:index,endIndex:index+1}}};
    const result=await this.api('/developerMetadata:search',{fields:'matchedDeveloperMetadata(developerMetadata(metadataId,metadataValue))'},{dataFilters:[{developerMetadataLookup:lookup}]});
    return (result.matchedDeveloperMetadata||[]).map(r=>r.developerMetadata);
  }
  async save(week,original,changes,{restore=false}={}) {
    const c=week.columns, last=Math.max(...Object.values(c))+1;
    const range=(startRowIndex,endRowIndex)=>({gridRange:{sheetId:week.id,startRowIndex,endRowIndex,startColumnIndex:0,endColumnIndex:last}});
    const needsHistory=restore || Object.hasOwn(changes,'status') || (original.status===DONE && Object.hasOwn(changes,'week'));
    const [live,records]=await Promise.all([
      this.api(':getByDataFilter',{fields:'sheets(properties(sheetId,title),data('+gridFields+'))'},{dataFilters:[range(0,1),range(original.index,original.index+1)],includeGridData:true}),
      needsHistory?this.previous(week,original.index):Promise.resolve([])
    ]);
    const sheet=live.sheets?.find(s=>(s.properties?.sheetId??0)===week.id), block=sheet?.data||[];
    function cellsAt(row) {
      const section=block.find(b=>(b.startRow||0)<=row && row<(b.startRow||0)+(b.rowData?.length||0));
      return section?.rowData?.[row-(section.startRow||0)]?.values||[];
    }
    const cells=cellsAt(original.index),header=cellsAt(0).map(cellText);
    const changedSource=()=>{const e=new Error('Строка изменилась в Google Таблице. Обновите неделю и повторите изменение.');e.conflict=true;return e;};
    if(!sheet||!sameColumns(columnsFor(header),c) || cellText(cells[c.week])!==original.week ||
      cellText(cells[c.month])!==original.month || (cellText(cells[c.vector]).trim()||'Без вектора')!==original.vector ||
      cellText(cells[c.status]).trim()!==original.status || (Object.hasOwn(changes,'comment') && cellText(cells[c.comment])!==original.comment)) throw changedSource();
    const previousValues=[];
    for(const record of records) {
      try {const p=JSON.parse(record.metadataValue);if(p.sheet===week.id && p.goal===keyFor(original.week) && typeof p.from==='string' && p.from!==DONE) previousValues.push(p.from);}catch{}
    }
    const previous=previousValues.length && new Set(previousValues).size===1?previousValues[0]:null;
    const next={...changes};
    if(restore){if(previous===null)return {chooseStatus:true};next.status=previous;}
    if(Object.hasOwn(next,'week')&&!next.week.trim())throw new Error('Введите текст цели на неделю.');
    const requests=[];
    for(const [field,value] of Object.entries(next)){
      if(!['week','status','comment'].includes(field)||typeof value!=='string'||value.length>50000)throw new Error('Недопустимое поле или слишком длинный текст.');
      if(value===original[field])continue;
      if(c[field]<0 || cells[c[field]]?.userEnteredValue?.formulaValue)throw new Error('Это поле задано формулой или отсутствует. Измените его в Google Таблицах.');
      const data=field==='status'?(value?{userEnteredValue:{stringValue:value}}:{}):editedCell(cells[c[field]],value);
      const fields=field!=='status'&&cells[c[field]]?.textFormatRuns?.length?'userEnteredValue,textFormatRuns':'userEnteredValue';
      requests.push({updateCells:{start:{sheetId:week.id,rowIndex:original.index,columnIndex:c[field]},rows:[{values:[data]}],fields}});
    }
    if(!requests.length)return {changes:next};
    if(needsHistory){
      for(const r of records)requests.push({deleteDeveloperMetadata:{dataFilter:{developerMetadataLookup:{metadataId:r.metadataId}}}});
      const status=next.status??original.status, from=original.status===DONE?previous:original.status;
      if(status===DONE && from!==null)requests.push({createDeveloperMetadata:{developerMetadata:{
        metadataKey:PREVIOUS_KEY,metadataValue:recordFor(week.id,next.week??original.week,from),visibility:'PROJECT',
        location:{dimensionRange:{sheetId:week.id,dimension:'ROWS',startIndex:original.index,endIndex:original.index+1}}
      }}});
    }
    await this.api(':batchUpdate',{fields:'spreadsheetId'},{requests});
    return {changes:next};
  }
}
