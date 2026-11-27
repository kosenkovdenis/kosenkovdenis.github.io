import { cellLinks, dayInZone } from './model.mjs';
const day=86400000;
const palette={'Сделано':'#b6d7a8','Отменено':'#cccccc','В календаре':'#cfe2f3','Аскеза':'#b4a7d6','НЕ сделано':'#ff9900','Частично':'#ffd966'};
export function demoCatalog(date=new Date()){
  const zone='Europe/Moscow',today=dayInZone(date,zone),monday=today-((new Date(today).getUTCDay()+6)%7)*day;
  return {zone,weeks:[-1,0,1].map(offset=>({id:'demo-'+(monday+offset*7*day),start:monday+offset*7*day,end:monday+(offset*7+6)*day,columns:{comment:6}}))};
}
export function demoWeek(week){
  const examples=[
    ['Дом','Разобрать фотографии','Выбрать фотографии для альбома','В календаре',true],
    ['Дом','Обустроить балкон','Измерить полки','Сделано',false],
    ['Учёба','Закончить курс','Посмотреть следующий урок','',false],
    ['Учёба','Освоить картографию','Прочитать про карты на https://www.openstreetmap.org/','',false],
    ['Спорт','Ходить на прогулки регулярно','Две прогулки в парке','Частично',false]
  ];
  return {palette:{...palette},statuses:['',...Object.keys(palette)],goals:examples.map(([vector,month,weekText,status,major],i)=>({
    index:i+1,vector,month,week:weekText,status,major,comment:i===4?'Одна прогулка уже была.':'',
    weekLinks:cellLinks({formattedValue:weekText}),monthLinks:[],commentLinks:[],color:palette[status]||null,
    previous:status==='Сделано'?'В календаре':null
  })),weekId:week.id};
}
