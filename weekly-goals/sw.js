const base=new URL('./',self.location.href);
const prefix='weekly-goals-shell:'+base.pathname+':';
const cacheName=prefix+'2026-11-27-3';
const files=['./','index.html','app.css','app.mjs?v=3','config.mjs?v=3','google.mjs','sheets.mjs','model.mjs','demo.mjs','manifest.webmanifest','icons/apple-touch-icon.png','icons/app-192.png','icons/app-512.png','icons/maskable-512.png'];
const shell=new Set(files.map(p=>new URL(p,base).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll([...shell].map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith(prefix)&&name!==cacheName)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
  if(url.pathname===base.pathname+'config.mjs'){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      try{
        const response=await fetch(request,{cache:'no-cache'});
        if(response.ok){await cache.put(request,response.clone());return response;}
        return (await cache.match(request))||response;
      }catch(error){const cached=await cache.match(request);if(cached)return cached;throw error;}
    })());
    return;
  }
  if(request.mode==='navigate' && (url.pathname===base.pathname||url.pathname===base.pathname+'index.html')){
    event.respondWith(fetch(request).catch(()=>caches.match(new URL('index.html',base).href)));return;
  }
  if(shell.has(url.href))event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(request))||fetch(request)));
});
