'use strict'
function validPlan(p){
 const list=(a,n,fn)=>Array.isArray(a)&&a.length===n&&a.every(fn)
 const num=x=>Number.isFinite(x)&&x>=0
 const n=p?.foods?.length
 const foodId=i=>Number.isInteger(i)&&i>=0&&i<n
 const portion=r=>Array.isArray(r)&&foodId(r[0])&&num(r[1])&&(!r[5]||typeof r[5].group==='string'&&typeof r[5].name==='string'&&num(r[5].servings)&&r[5].servings>0)
 const optionalList=(v,test)=>v===undefined||Array.isArray(v)&&v.every(test)
 const indexed=(obj,test)=>obj===undefined||obj&&typeof obj==='object'&&Object.entries(obj).every(([i,v])=>String(+i)===i&&foodId(+i)&&test(v))
 const links=p.mercLinks
 if(links!==undefined&&(!links||typeof links!=='object'||Array.isArray(links)||!Object.entries(links).every(([sku,o])=>String(+sku)===sku&&Number.isFinite(+sku)&&o&&foodId(o.id)&&num(o.g)&&o.g>=0.001&&o.g<=99999)))return false
 return indexed(p.extras,num)&&indexed(p.checked,num)&&
 indexed(p.storePrices,prices=>prices&&Object.entries(prices).every(([s,o])=>/^[0-4]$/.test(s)&&o&&(o.g===-1||num(o.g)&&o.g>0)&&Number.isSafeInteger(o.cents)&&o.cents>0&&typeof o.date==='string'))&&
 n>0&&optionalList(p.favorites,key=>typeof key==='string')&&optionalList(p.recent,foodId)&&
 optionalList(p.recipes,r=>r&&typeof r.name==='string'&&typeof r.notes==='string'&&num(r.yield)&&r.yield>0&&Array.isArray(r.rows)&&r.rows.length&&r.rows.every(portion))&&
 list(p.foods,n,f=>Array.isArray(f)&&typeof f[0]==='string'&&list(f.slice(1),4,num))&&
 list(p.goal,4,num)&&list(p.categories,n,c=>names.includes(c))&&
 list(p.offers,n,a=>list(a,3,o=>o===null||(Array.isArray(o)&&num(o[0])&&o[0]>0&&num(o[1])&&typeof o[2]==='string'&&
 (!o[3]||typeof o[3]==='string'&&o[3].startsWith('https://')))))&&
 list(p.week,7,d=>list(d,4,m=>Array.isArray(m)&&m.every(portion)))
}
function decideSync(base,remote,dirty){
 if(base===remote)return dirty?'write':'same'
 return dirty?'conflict':'read'
}
async function startCloud(config){
 const button=el('account'),dialog=el('access'),status=t=>el('status').textContent=t
 button.hidden=false
 button.onclick=()=>alert('No se pudo conectar con Supabase. Comprueba tu conexión y recarga la página.')
 const script=document.createElement('script')
 script.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js'
 script.integrity='sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p'
 script.crossOrigin='anonymous'
 await new Promise((ok,fail)=>{script.onload=ok;script.onerror=fail;document.head.append(script)})
 const client=window.supabase.createClient(config.url,config.key,{auth:{storage:sessionStorage,storageKey:'miga.auth',detectSessionInUrl:false}})
 let user,base=null,changes=0,busy=false,conflict=false,timer,guest,active=false
 const cache=()=> 'miga.pending.'+user.id
 const close='<button type="button" id="back">Cerrar</button>'
 function show(title,body,canClose=true){
  dialog.innerHTML='<div class="row"><h2>'+title+'</h2>'+(canClose?close:'')+'</div>'+body+'<p role="status" id="message"></p>'
  dialog.oncancel=e=>{if(!canClose)e.preventDefault()}
  if(canClose)el('back').onclick=()=>dialog.close()
  if(!dialog.open)dialog.showModal()
 }
 function login(){
  show('Mi cuenta','<p>Usa el mismo correo en el móvil y el ordenador. Tu menú local se mantiene separado.</p><form id="signin"><label>Correo electrónico<input name="email" type="email" autocomplete="email" required></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" minlength="8" required></label><div class="row"><button class="primary">Entrar</button><button value="new">Crear cuenta</button></div></form><p class="muted">La sesión se conserva en esta pestaña. El envío de confirmaciones está limitado a correos del equipo de Supabase de Miga. Usa el correo con el que accedes a ese proyecto.</p>')
  el('signin').onsubmit=async e=>{
   e.preventDefault()
   const form=e.target,credentials=Object.fromEntries(new FormData(form)),signup=e.submitter?.value==='new'
   form.inert=true
   el('message').textContent='Conectando…'
   try{
    const {data,error}=signup?await client.auth.signUp({...credentials,options:{emailRedirectTo:location.origin+location.pathname}}):await client.auth.signInWithPassword(credentials)
    if(error)throw error
    if(data.session)await connect(data.session.user)
    else el('message').textContent='Confirma tu registro desde el correo y vuelve a esta pestaña para entrar. Si el enlace termina en localhost, vuelve igualmente a Miga.'
   }catch(err){
    el('message').textContent=err.status===429?'Demasiados intentos. Espera unos minutos.':'No se pudo acceder. Comprueba la conexión, el correo, la contraseña y la confirmación del registro.'
   }finally{form.inert=false}
  }
 }
 async function read(){
  const {data,error}=await client.from('miga_plans').select('revision,plan').eq('owner',user.id).maybeSingle()
  if(error||data&&!validPlan(data.plan))throw Error('Datos no disponibles')
  return data
 }
 function activate(plan,revision){
  if(modal.open)modal.close()
  state=plan;base=revision;active=true;cloudSave=changed
  button.textContent='Mi cuenta · Nube'
  dialog.close();render();status('✓ Sincronizado')
 }
 async function connect(account){
  user=account
  guest=state
  show('Mi cuenta','<p>Buscando tu menú…</p>',false)
  try{
   const row=await read(),pending=JSON.parse(sessionStorage.getItem(cache()))
   if(pending&&validPlan(pending.plan)){
    activate(pending.plan,pending.base);changed();return
   }
   if(row){activate(row.plan,row.revision);return}
   show('Tu primera semana','<p>Se guardarán el menú, los objetivos, los alimentos y los precios en la cuenta de '+esc(user.email)+'. La cesta se calcula con esos datos.</p><button id="copy" class="primary">Subir mi menú local</button><p><button id="empty">Copiar alimentos y objetivos sin comidas</button></p><button id="exit">Volver al modo local</button>',false)
   el('copy').onclick=()=>{activate(structuredClone(guest),null);changed()}
   el('empty').onclick=()=>{const p=structuredClone(guest);p.week=days.map(()=>meals.map(()=>[]));activate(p,null);changed()}
   el('exit').onclick=logout
  }catch{
   show('No se pudo cargar tu cuenta','<p>Tu menú local sigue intacto.</p><button id="retry">Reintentar</button> <button id="exit">Volver al modo local</button>',false)
   el('retry').onclick=()=>connect(account);el('exit').onclick=logout
  }
 }
 function changed(){
  changes++
  status('Cambios pendientes')
  try{sessionStorage.setItem(cache(),JSON.stringify({plan:state,base}))}catch{status('No cierres esta pestaña · Pendiente')}
  clearTimeout(timer);timer=setTimeout(sync,450)
 }
 function choose(row){
  conflict=true;status('Hay dos versiones')
  show('Cambios en otro dispositivo','<p>Hay dos versiones de tu semana. La opción elegida sustituirá a la otra, incluidos los alimentos y objetivos.</p><button id="remote">Usar la versión de la nube</button><p><button id="mine">Conservar la de aquí</button></p>',false)
  el('remote').onclick=()=>{sessionStorage.removeItem(cache());changes=0;conflict=false;activate(row.plan,row.revision)}
  el('mine').onclick=()=>{base=row.revision;conflict=false;dialog.close();changed()}
 }
 async function sync(){
  if(!active||busy||conflict||modal.open||dialog.open||document.hidden||app.contains(document.activeElement)&&document.activeElement.matches('input,select'))return
  busy=true
  try{
   const row=await read()
   if(modal.open||dialog.open||app.contains(document.activeElement)&&document.activeElement.matches('input,select'))return
   if(!row&&base)throw Error()
   const action=decideSync(base,row?.revision??null,changes)
   if(action==='conflict'){choose(row);return}
   if(action==='read'){activate(row.plan,row.revision);return}
   if(action==='write'){
    const snapshot=changes,revision=crypto.randomUUID(),payload={revision,plan:structuredClone(state)}
    const table=client.from('miga_plans')
    const query=base?table.update(payload).eq('owner',user.id).eq('revision',base):table.insert({...payload,owner:user.id})
    const {data,error}=await query.select('revision').maybeSingle()
    if(error||!data)throw Error()
    base=revision
    if(changes!==snapshot){changed();return}
    changes=0;sessionStorage.removeItem(cache())
   }
   status('✓ Sincronizado')
  }catch{status(changes?'Pendiente · No cierres la pestaña':'Sin conexión · Reintentando')}
  finally{busy=false}
 }
 async function logout(){
  if(busy){el('message').textContent='Sincronizando. Vuelve a intentarlo en unos segundos.';return}
  if(changes&&!confirm('Hay cambios sin subir. ¿Descartarlos y cerrar sesión?'))return
  active=false;clearTimeout(timer);cloudSave=null
  sessionStorage.removeItem(cache())
  changes=0;base=null;user=null;state=guest
  button.disabled=true;dialog.close();render();status('Modo local')
  try{await client.auth.signOut({scope:'local'})}finally{sessionStorage.removeItem('miga.auth');button.textContent='Mi cuenta';button.disabled=false}
 }
 button.onclick=()=>{
  if(!active){login();return}
  show('Mi cuenta','<p>'+esc(user.email)+'</p><p>Menú, objetivos, alimentos y precios compartidos entre tus dispositivos. Comprueba que aparece «Sincronizado» antes de cerrar.</p><button id="refresh" class="primary">Sincronizar ahora</button> <button id="exit">Cerrar sesión</button>')
  el('refresh').onclick=()=>{dialog.close();sync()};el('exit').onclick=logout
 }
 addEventListener('beforeunload',e=>{if(changes){e.preventDefault();e.returnValue=''}})
 addEventListener('online',sync);addEventListener('focus',sync)
 document.addEventListener('visibilitychange',sync);setInterval(sync,15000)
 const {data}=await client.auth.getSession()
 if(data.session)await connect(data.session.user)
}
if(window.migaConfig?.url&&window.migaConfig.key.startsWith('sb_publishable_'))startCloud(window.migaConfig).catch(()=>{el('status').textContent='Nube no disponible · Modo local'})
