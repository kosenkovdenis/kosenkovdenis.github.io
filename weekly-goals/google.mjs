const scope='https://www.googleapis.com/auth/drive.file';
const sheetMime='application/vnd.google-apps.spreadsheet';
let token='',expires=0,tokenClient=null,pending=null,activeId='',pickerLoading=null;
const scripts=new Map();
function script(src) {
  if(!scripts.has(src)) scripts.set(src,new Promise((resolve,reject)=>{
    const tag=document.createElement('script');tag.src=src;tag.async=true;
    const timer=setTimeout(()=>fail(),20000);
    function fail(){clearTimeout(timer);tag.remove();scripts.delete(src);reject(new Error('Не удалось загрузить сервис Google. Проверьте интернет и повторите вход.'));}
    tag.onload=()=>{clearTimeout(timer);resolve();};tag.onerror=fail;document.head.append(tag);
  }));
  return scripts.get(src);
}
export function prepareGoogle() {return script('https://accounts.google.com/gsi/client');}
export function currentToken(){return Date.now()<expires?token:'';}
export function forgetToken(){token='';expires=0;tokenClient=null;activeId='';}
export function access(clientId) {
  if(activeId===clientId && currentToken())return Promise.resolve(token);
  if(pending)return pending.promise;
  if(!window.google?.accounts?.oauth2){
    prepareGoogle().catch(()=>{});
    return Promise.reject(new Error('Подготавливается вход в Google. Нажмите кнопку ещё раз через несколько секунд.'));
  }
  if(!tokenClient || activeId!==clientId){
    activeId=clientId;
    function settle(error,result) {if(!pending)return;const p=pending;pending=null;clearTimeout(p.timer);if(error)p.reject(error);else p.resolve(result);}
    tokenClient=google.accounts.oauth2.initTokenClient({client_id:clientId,scope,include_granted_scopes:false,
      callback:reply=>{
        if(reply.error || !reply.access_token || !google.accounts.oauth2.hasGrantedAllScopes(reply,scope)){
          settle(new Error('Доступ к выбранному файлу не предоставлен.'));return;
        }
        token=reply.access_token;expires=Date.now()+Math.max(0,Number(reply.expires_in||3600)-60)*1000;settle(null,token);
      },
      error_callback:e=>settle(new Error(e.type==='popup_closed'?'Вход в Google закрыт.':'Не удалось открыть вход. Разрешите всплывающее окно для этого сайта и повторите.'))
    });
  }
  let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});
  pending={promise,resolve,reject,timer:setTimeout(()=>{if(pending?.promise===promise){pending=null;reject(new Error('Время ожидания входа истекло.'));}},150000)};
  try {tokenClient.requestAccessToken({prompt:''});}catch(e){clearTimeout(pending.timer);pending=null;reject(e);}
  return promise;
}
export function preparePicker() {
  if(!pickerLoading)pickerLoading=script('https://apis.google.com/js/api.js').then(()=>new Promise((resolve,reject)=>{
    gapi.load('picker',{callback:resolve,onerror:()=>reject(new Error('Google Picker недоступен.')),timeout:20000,ontimeout:()=>reject(new Error('Выбор таблицы не загрузился.'))});
  })).catch(e=>{pickerLoading=null;throw e;});
  return pickerLoading;
}
export async function pickSheet(config, tokenValue) {
  await preparePicker();
  const api=google.picker;
  return new Promise((resolve,reject)=>{
    const view=new api.DocsView(api.ViewId.SPREADSHEETS).setMimeTypes(sheetMime);
    const picker=new api.PickerBuilder().addView(view).setSelectableMimeTypes(sheetMime)
      .setAppId(config.clientId.split('-')[0]).setDeveloperKey(config.pickerKey).setOAuthToken(tokenValue)
      .setOrigin(location.origin).setLocale('ru').setTitle('Выберите таблицу с целями')
      .setCallback(event=>{
        if(event.action===api.Action.PICKED)resolve(event.docs?.[0]?.id||null);
        else if(event.action===api.Action.CANCEL)resolve(null);
        else if(event.action==='error')reject(new Error('Google Picker не смог открыть файлы. Проверьте настройки подключения.'));
      }).build();
    picker.setVisible(true);
  });
}
