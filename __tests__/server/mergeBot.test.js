const express=require('express');
const {createRouter}=require('../../server/controllers/mergeBotController');
const {defaults}=require('../../services/mergeBot/rules');
let server,base,store,log; const csrf='c'.repeat(64);
beforeEach(async()=>{
    store={projects:jest.fn(async()=>[{id:1,project_id:1108,name:'Back',mode:'observe',rules:defaults}]),pulls:jest.fn(async()=>[]),save:jest.fn(),setTracking:jest.fn()};
    const app=express();app.use(express.urlencoded({extended:false}));
    app.use((req,res,next)=>{req.user=req.headers['x-anon']?null:{mattermostUserId:'user'};req.session={mergeBotCsrf:csrf};res.locals.isAuthenticated=!!req.user;res.locals.user={isAdmin:!!req.headers['x-admin'],isEnabled:!req.headers['x-disabled'],allowedMenuKeys:req.headers['x-denied']?[]:['merge_bot']};res.render=(_,data)=>res.json(data);next();});
    log={error:jest.fn()};
    app.use('/merge-bot',createRouter({store,allowWrites:()=>false,log}));
    server=await new Promise(resolve=>{const instance=app.listen(0,'127.0.0.1',()=>resolve(instance));});base=`http://127.0.0.1:${server.address().port}/merge-bot`;
});
test('per-pull changes require administrator and CSRF, use session actor, reject stale controls',async()=>{
    const post=(body,headers={'x-admin':'1'})=>fetch(base+'/pulls/1108/7/tracking',{method:'POST',headers,body:new URLSearchParams(body),redirect:'manual'});
    expect((await post({csrf,enabled:'false',revision:'0'},{})).status).toBe(403);
    expect((await post({enabled:'false',revision:'0'})).status).toBe(403);
    expect((await post({csrf,enabled:'yes',revision:'0'})).status).toBe(400);
    expect(store.setTracking).not.toHaveBeenCalled();
    expect((await post({csrf,enabled:'false',revision:'0',userId:'victim'})).status).toBe(303);
    expect(store.setTracking).toHaveBeenCalledWith({projectId:1108,iid:7,enabled:false,revision:0,userId:'user'});
    store.setTracking.mockRejectedValue(new Error('stale'));
    expect((await post({csrf,enabled:'true',revision:'0'})).status).toBe(409);
});
afterEach(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();}));
test('view requires enabled authenticated user with section permission',async()=>{
    for(const [headers,status] of [[{'x-anon':'1'},401],[{'x-disabled':'1'},403],[{'x-denied':'1'},403]]) expect((await fetch(base,{headers})).status).toBe(status);
    const res=await fetch(base);expect(res.status).toBe(200);expect(res.headers.get('cache-control')).toBe('no-store');expect(store.pulls).toHaveBeenCalledWith(1108);
});
test.each(['projects','pulls'])('logs %s loading failures without exposing stored data',async(stage)=>{
    store[stage].mockRejectedValue(Object.assign(new Error('private stored data'),{code:'SQLITE_ERROR'}));
    const response=await fetch(base);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private stored data');
    expect(log.error).toHaveBeenCalledWith('tracking.load.failed',{stage,code:'SQLITE_ERROR',errorType:'Error'});
});

test('paginates 235 MRs and filters the entire repository before slicing', async () => {
    store.pulls.mockResolvedValue(Array.from({length:235}, (_,i) => ({number:i+1,title:'Task '+(i+1),head:'feature/'+(i+1),base:i%2 ? 'master' : 'develop',labels:i%2 ? ['Merge'] : [],status:'checks',trackingEnabled:i%2 === 0})));
    const first = await (await fetch(base)).json();
    expect(first.pulls).toHaveLength(20);
    expect(first.pulls[0].number).toBe(235);
    expect(first.listing.pages).toBe(12);
    const last = await (await fetch(base+'?page=999')).json();
    expect(last.listing.page).toBe(12);
    expect(last.pulls).toHaveLength(15);
    const match = await (await fetch(base+'?q=!2&branch=master&label=Merge&tracking=off&status=paused&sort=oldest&size=50')).json();
    expect(match.pulls[0].number).toBe(2);
    expect(match.pulls.every(p => p.number % 2 === 0)).toBe(true);
    expect(match.pulls.some(p => p.number === 200)).toBe(true);
    const empty = await (await fetch(base+'?q=missing')).json();
    expect(empty.pulls).toHaveLength(0);
    expect(empty.listing.total).toBe(235);
    const bad = await (await fetch(base+'?size=100000&page=-2')).json();
    expect(bad.pulls).toHaveLength(20);
    expect(bad.listing.page).toBe(1);
});

test('tracking redirect retains filters and page and cannot redirect outside the list', async () => {
    const response = await fetch(base+'/pulls/1108/7/tracking', {method:'POST',headers:{'x-admin':'1'},body:new URLSearchParams({csrf,enabled:'false',revision:'0',returnQuery:'page=3&size=50&tracking=on&q=fix&project=999&url=https://example.com'}),redirect:'manual'});
    const target = new URL(response.headers.get('location'),base);
    expect(target.pathname).toBe('/merge-bot');
    expect(target.searchParams.get('project')).toBe('1108');
    expect(target.searchParams.get('page')).toBe('3');
    expect(target.searchParams.get('q')).toBe('fix');
    expect(target.searchParams.get('tracking')).toBe('on');
    expect(target.searchParams.has('url')).toBe(false);
});
test('settings require administrator, CSRF and write gate; GET never mutates',async()=>{
    expect((await fetch(base+'/settings')).status).toBe(403);
    await fetch(base+'/settings',{headers:{'x-admin':'1'}});expect(store.save).not.toHaveBeenCalled();
    const post=body=>fetch(base+'/settings',{method:'POST',headers:{'x-admin':'1'},body:new URLSearchParams(body),redirect:'manual'});
    expect((await post({mode:'observe',rules:'{}'})).status).toBe(403);
    expect((await post({csrf,mode:'active',rules:'{}'})).status).toBe(400);expect(store.save).not.toHaveBeenCalled();
    expect((await post({csrf,mode:'observe',rules:'{}',project_id:'1108',name:'Back'})).status).toBe(303);expect(store.save).toHaveBeenCalled();
});
test('visible rule fields work without JavaScript, preserve extras and override stale JSON',async()=>{
    const fields=Object.fromEntries(['mergeLabel','notMergeLabel','withoutReviewLabel','withoutChecksLabel','numberOfSuccessChecks','intervalSeconds','ignoreFailedChecks'].map(key=>['rule_'+key,String(defaults[key])]));
    const post=body=>fetch(base+'/settings',{method:'POST',headers:{'x-admin':'1'},body:new URLSearchParams({csrf,mode:'observe',project_id:'1108',name:'Back',rules:JSON.stringify({jiraProject:'BOXES',numberOfSuccessChecks:9}),...fields,...body}),redirect:'manual'});
    expect((await post({rule_numberOfSuccessChecks:'6',rule_ignoreFailedChecks:'false'})).status).toBe(303);
    expect(store.save).toHaveBeenLastCalledWith(expect.objectContaining({rules:expect.objectContaining({numberOfSuccessChecks:6,ignoreFailedChecks:false,jiraProject:'BOXES'})}));
    expect((await post({rule_numberOfSuccessChecks:'0'})).status).toBe(303);
    expect(store.save).toHaveBeenLastCalledWith(expect.objectContaining({rules:expect.objectContaining({numberOfSuccessChecks:0})}));
    for (const bad of ['','-1','1.5','NaN']) expect((await post({rule_numberOfSuccessChecks:bad})).status).toBe(400);
});
