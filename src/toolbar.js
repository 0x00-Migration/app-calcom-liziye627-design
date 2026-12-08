export function toolbarScript() {
  return `(() => {
    if (window.__dopameToolbar) return; window.__dopameToolbar = true;
    const root = document.createElement('div'); root.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;font:13px system-ui';
    const button = document.createElement('button'); button.textContent = 'Dopame'; button.style.cssText = 'border:0;border-radius:999px;padding:10px 14px;background:#c7f36b;color:#101507;font-weight:700;box-shadow:0 6px 24px #0006;cursor:pointer';
    const menu = document.createElement('div'); menu.style.cssText = 'display:none;position:absolute;right:0;bottom:46px;min-width:200px;background:#141821;border:1px solid #303847;border-radius:12px;padding:6px';
    for (const label of ['List event types','Create event type','Create availability','List bookings']) { const item=document.createElement('button'); item.textContent=label; item.style.cssText='display:block;width:100%;text-align:left;border:0;background:transparent;color:#e7eaf0;padding:8px 10px;border-radius:8px;cursor:pointer'; item.onmouseenter=()=>item.style.background='#242c39'; item.onmouseleave=()=>item.style.background='transparent'; menu.appendChild(item); }
    button.onclick=()=>menu.style.display=menu.style.display==='none'?'block':'none'; root.append(button,menu); document.body.appendChild(root);
    const trpc = async (path, method, input) => {
      const url = '/api/trpc/' + path + (method === 'GET' && input !== undefined ? '?input=' + encodeURIComponent(JSON.stringify({json:input})) : '');
      const response = await fetch(url,{method,headers:{'content-type':'application/json'},body:method==='POST'?JSON.stringify({json:input}):undefined});
      const data = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(data));
      return data.result?.data?.json ?? data;
    };
    const handlers = {
      get_status: async () => ({ok:true,output:await (await fetch('/api/dopame/health')).json()}),
      list_event_types: async () => ({ok:true,output:await trpc('eventTypes/list','GET')}),
      create_event_type: async (args) => ({ok:true,output:await trpc('eventTypesHeavy/create','POST',{title:args.title,slug:args.slug,length:args.length||30,hidden:false,locations:[]})}),
      create_availability_schedule: async (args) => ({ok:true,output:await trpc('availability/schedule.create','POST',{name:args.name})}),
      list_bookings: async (args) => ({ok:true,output:await trpc('bookings/get','GET',{filters:{status:args.status||'upcoming'},limit:args.limit||20})})
    };
    window.__dopameActions = handlers;
    import('acde:actions').then(({actions}) => { for (const [name,handler] of Object.entries(handlers)) actions.handle(name,handler); }).catch(() => {});
    const items = menu.querySelectorAll('button');
    items[0].onclick = async () => { try { console.log(await handlers.list_event_types()); } catch(e) { console.error(e); } };
    items[1].onclick = async () => { const title=prompt('Event title'); const slug=prompt('Event slug'); if(title&&slug) console.log(await handlers.create_event_type({title,slug})); };
    items[2].onclick = async () => { const name=prompt('Availability name'); if(name) console.log(await handlers.create_availability_schedule({name})); };
    items[3].onclick = async () => { try { console.log(await handlers.list_bookings({})); } catch(e) { console.error(e); } };
  })();`;
}
