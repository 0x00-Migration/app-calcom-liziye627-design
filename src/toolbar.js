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
    const book = async (args) => {
      const payload = {
        eventTypeId: Number(args.eventTypeId), start: args.start, timeZone: args.timeZone || 'UTC', language: 'en', metadata: {},
        responses: {name: args.name || 'Dopame Guest', email: args.email || 'guest@example.com', location: args.location || ''},
        ...(args.bookingUid ? {rescheduleUid: args.bookingUid, rescheduledBy: args.email || 'guest@example.com'} : {})
      };
      const response = await fetch('/api/book/event',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
      const data = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(data));
      return data;
    };
    const handlers = {
      get_status: async () => ({ok:true,output:await (await fetch('/api/dopame/health')).json()}),
      list_event_types: async () => ({ok:true,output:await trpc('eventTypes/list','GET')}),
      create_event_type: async (args) => ({ok:true,output:await trpc('eventTypesHeavy/create','POST',{title:args.title,slug:args.slug,length:args.length||30,hidden:false,locations:[],...(args.scheduleId?{scheduleId:Number(args.scheduleId)}:{})})}),
      create_availability_schedule: async (args) => ({ok:true,output:await trpc('availability/schedule.create','POST',{name:args.name})}),
      list_bookings: async (args) => ({ok:true,output:await trpc('bookings/get','GET',{filters:{status:args.status||'upcoming'},limit:args.limit||20})}),
      get_booking_details: async (args) => ({ok:true,output:await trpc('bookings/getBookingDetails','GET',{uid:args.bookingUid})}),
      list_available_slots: async (args) => ({ok:true,output:await trpc('slots/getSchedule','GET',{startTime:args.startTime,endTime:args.endTime,eventTypeId:Number(args.eventTypeId),timeZone:args.timeZone||'UTC',...(args.bookingUid?{rescheduleUid:args.bookingUid}:{})})}),
      create_booking: async (args) => ({ok:true,output:await book(args)}),
      reschedule_booking: async (args) => ({ok:true,output:await book(args)}),
      cancel_booking: async (args) => {
        const csrf = await (await fetch('/api/csrf')).json();
        const response = await fetch('/api/cancel',{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({uid:args.bookingUid,csrfToken:csrf.csrfToken,cancellationReason:args.reason||'Cancelled by Dopame manager',skipCancellationReasonValidation:true})});
        const data = await response.json();
        if (!response.ok) throw new Error(JSON.stringify(data));
        return data;
      }
    };
    window.__dopameActions = handlers;
    const actionNames = ['get_status','list_event_types','create_event_type','create_availability_schedule','list_bookings','get_booking_details','list_available_slots','create_booking','reschedule_booking','cancel_booking'];
    import('acde:actions').then(({actions}) => { for (const name of actionNames) actions.handle(name,handlers[name]); }).catch(() => {});
    const items = menu.querySelectorAll('button');
    items[0].onclick = async () => { try { console.log(await handlers.list_event_types()); } catch(e) { console.error(e); } };
    items[1].onclick = async () => { const title=prompt('Event title'); const slug=prompt('Event slug'); if(title&&slug) console.log(await handlers.create_event_type({title,slug})); };
    items[2].onclick = async () => { const name=prompt('Availability name'); if(name) console.log(await handlers.create_availability_schedule({name})); };
    items[3].onclick = async () => { try { console.log(await handlers.list_bookings({})); } catch(e) { console.error(e); } };
  })();`;
}
