const { createGit, createJira } = require('../../services/mergeBot/adapters');
const axios = require('axios');

test('existing detail reads enrich list metadata without extra requests or changing eligibility', async () => {
    const http = {get:jest.fn(async url => {
        if(url.endsWith('/merge_requests')) return {data:[{iid:1,sha:'original',merge_status:'can_be_merged',author:{name:'Anna'},created_at:'2026-01-01T00:00:00Z'}],headers:{'x-next-page':''}};
        if(url.endsWith('/approvals')) return {data:{approved_by:[]}};
        return {data:{iid:1,sha:'new',merge_status:'cannot_be_merged',changes_count:'12',head_pipeline:{status:'success',web_url:'https://example.com/pipeline/1'}}};
    })};
    const git = createGit({baseUrl:'https://example.com',projectId:1,http});
    const [pull] = await git.list(); await git.reviews(1);
    expect(pull.info).toMatchObject({author:{name:'Anna'},createdAt:'2026-01-01T00:00:00Z',changes:'12',pipeline:{status:'success'}});
    expect(pull.sha).toBe('original'); expect(pull.mergeable).toBe(true);
    expect(http.get).toHaveBeenCalledTimes(3);
});

test('MR metadata is copied from GitLab without changing merge eligibility or retaining full user records', () => {
    const { convert } = require('../../services/mergeBot/adapters');
    const pull = convert({ iid:1, merge_status:'can_be_merged', draft:true, author:{name:'Anna',username:'ann',web_url:'https://git.example/ann',email:'private@example.com'}, reviewers:[{username:'bob'}], created_at:'2026-01-01T00:00:00Z', user_notes_count:0, changes_count:'1000+', blocking_discussions_resolved:false, head_pipeline:{status:'failed',web_url:'https://git.example/pipeline/1'} });
    expect(pull.mergeable).toBe(true);
    expect(pull.info).toMatchObject({draft:true,author:{name:'Anna',username:'ann'},comments:0,changes:'1000+',discussionsResolved:false,pipeline:{status:'failed'}});
    expect(pull.info.author.email).toBeUndefined();
    expect(convert({iid:2}).info.author).toBeNull();
});

test('all Jira operations use the configured proxy envelope, preserving pagination and transition payload', async () => {
    const post = jest.fn(async (_path, request) => {
        if (request.method === 'POST') return { data: {} };
        if (request.path.endsWith('/transitions')) return { data: { transitions: [{ id: '7', name: 'Open' }] } };
        if (request.path.endsWith('/comment')) return { data: { comments: [{ body: String(request.params.startAt) }], total: 2 } };
        return { data: { key: 'CASEM-1', names: {}, fields: { summary: 'Title', status: { name: 'Closed' }, issuetype: { name: 'Bug' } } } };
    });
    const create = jest.spyOn(axios, 'create').mockReturnValue({ post });
    try {
        const jira = createJira({ proxyUrl: 'http://proxy.example/', username: 'bot', password: 'test' });
        expect((await jira.getIssue('CASEM-1')).key).toBe('CASEM-1');
        expect(await jira.comments('CASEM-1')).toEqual(['0', '1']);
        await jira.comment('CASEM-1', 'hello');
        await jira.transition('CASEM-1', 'open', 'why');
        expect(create).toHaveBeenCalledTimes(1);
        expect(create).toHaveBeenCalledWith({ baseURL: 'http://proxy.example', auth: { username: 'bot', password: 'test' }, timeout: 30000, maxRedirects: 0 });
        expect(post).toHaveBeenCalledTimes(6);
        for (const [path, envelope] of post.mock.calls) {
            expect(path).toBe('/proxy/jira');
            expect(envelope.path).toMatch(/^\/issue\/CASEM-1/);
            expect(envelope.url).toBeUndefined();
        }
        expect(post.mock.calls[0][1].params).toEqual({ expand: 'names' });
        expect(post.mock.calls[3][1]).toMatchObject({ method: 'POST', data: { body: 'hello' } });
        expect(post.mock.calls[5][1]).toMatchObject({ method: 'POST', data: { transition: { id: '7' }, update: { comment: [{ add: { body: 'why' } }] } } });
        post.mockRejectedValueOnce(new Error('Proxy unavailable'));
        await expect(jira.getIssue('CASEM-1')).rejects.toThrow('Proxy unavailable');
        expect(create).toHaveBeenCalledTimes(1); // No direct fallback on proxy failure.
    } finally { create.mockRestore(); }
});

test('Jira refuses a direct connection when the proxy is missing', () => {
    expect(() => createJira({ baseUrl: 'https://jira.example', username: 'bot', password: 'test' })).toThrow('Jira proxy is not configured');
});
test('GitLab reads all pages, maps approvals to current SHA and counts statuses by job ID',async()=>{
    const http={get:jest.fn(async(url,{params}={})=>{
        if(url.endsWith('/approvals')) return {data:{approved_by:[{user:{id:9,username:'ann',state:'active'}}]}};
        if(url.endsWith('/statuses')) return {data:[{id:12,name:'build',status:'success'},{id:13,name:'build',status:'skipped'}],headers:{'x-next-page':''}};
        if(url.endsWith('/merge_requests')) return {data:[{iid:params.page,description:'',merge_status:'can_be_merged'}],headers:{'x-next-page':params.page===1?'2':''}};
        return {data:{sha:'current',head_pipeline:{status:'failed'}}};
    })};
    const git=createGit({baseUrl:'https://example.com',projectId:1108,http});
    expect((await git.list()).map(p=>p.number)).toEqual([1,2]);
    expect(await git.reviews(1)).toEqual([{id:9,login:'ann',state:'active',commit:'current'}]);
    expect(await git.build(1)).toEqual({overall:'failure',statuses:{'12':'success','13':'failure'}});
});
test('GitLab merge sends SHA, retains source branch until explicit cleanup; null descriptions stay null',async()=>{
    const http={put:jest.fn(async()=>({data:{state:'merged'}})),get:jest.fn(async()=>({data:{description:null,merge_status:'checking'}}))};
    const git=createGit({baseUrl:'https://example.com',projectId:1,http});
    expect(await git.merge(3,'sha')).toBe(true); expect(http.put).toHaveBeenCalledWith('/projects/1/merge_requests/3/merge',{sha:'sha',should_remove_source_branch:false});
    expect((await git.get(1)).body).toBeNull(); expect((await git.get(1)).mergeable).toBe(false);
});
test('Jira uses action name, atomic transition comment and feature field by display name',async()=>{
    const http={get:jest.fn(async url=>url.endsWith('/transitions')?{data:{transitions:[{id:'7',name:'Open'}]}}:{data:{key:'CASEM-1',names:{customfield_12:'Feature branch'},fields:{summary:'Title',status:{name:'Closed'},issuetype:{name:'Bug'},labels:[],customfield_12:'feature/one'}}}),post:jest.fn()};
    const jira=createJira({baseUrl:'https://example.com',http});
    expect((await jira.getIssue('CASEM-1')).featureBranch).toBe('feature/one');
    await jira.transition('CASEM-1','open','why'); expect(http.post).toHaveBeenCalledWith('/issue/CASEM-1/transitions',{transition:{id:'7'},update:{comment:[{add:{body:'why'}}]}});
    await expect(jira.transition('CASEM-1','Resolve')).rejects.toThrow();
});

test('Jira resolves Closed by target status and sends the allowed Fixed resolution ID', async () => {
    const http = { get: jest.fn(async () => ({data:{transitions:[{id:'1441',name:'Close Issue',to:{name:'Closed'},fields:{resolution:{required:true,operations:['set'],allowedValues:[{id:'10000',name:'Done'},{id:'1',name:'Fixed'}]}}}]}})), post: jest.fn() };
    await createJira({http}).transition('CASEM-98401','Closed');
    expect(http.get).toHaveBeenCalledWith('/issue/CASEM-98401/transitions',{params:{expand:'transitions.fields'}});
    expect(http.post).toHaveBeenCalledWith('/issue/CASEM-98401/transitions',{transition:{id:'1441'},fields:{resolution:{id:'1'}}});
});
test('Jira preserves exact action precedence over target status matches',async()=>{
    const http={get:jest.fn(async()=>({data:{transitions:[{id:'1',name:'Closed'},{id:'2',name:'Close Issue',to:{name:'Closed'}}]}})),post:jest.fn()};
    await createJira({http}).transition('CASEM-1','Closed');
    expect(http.post).toHaveBeenCalledWith('/issue/CASEM-1/transitions',{transition:{id:'1'}});
});
test.each([
    [{id:'1',name:'Close A',to:{name:'Closed'}},{id:'2',name:'Close B',to:{name:'Closed'}}],
    [{id:'1',name:'Closed',fields:{resolution:{required:true,allowedValues:[{id:'2',name:"Won't Fix"}]}}}],
    [{id:'1',name:'Closed',fields:{customfield_1:{required:true,name:'Reason'}}}]
].map(transitions => [transitions]))('Jira refuses ambiguous transitions or unresolved required fields',async transitions=>{
    const http={get:jest.fn(async()=>({data:{transitions}})),post:jest.fn()};
    await expect(createJira({http}).transition('CASEM-1','Closed')).rejects.toMatchObject({publicMessage:expect.any(String)});
    expect(http.post).not.toHaveBeenCalled();
});
test('Jira leaves a default resolution to the workflow',async()=>{
    const http={get:jest.fn(async()=>({data:{transitions:[{id:'1',name:'Closed',fields:{resolution:{required:true,hasDefaultValue:true}}}]}})),post:jest.fn()};
    await createJira({http}).transition('CASEM-1','Closed');
    expect(http.post).toHaveBeenCalledWith('/issue/CASEM-1/transitions',{transition:{id:'1'}});
});
test('Jira treats an already closed BOXES issue as complete for the Close action',async()=>{
    const http={get:jest.fn().mockResolvedValueOnce({data:{transitions:[]}}).mockResolvedValueOnce({data:{fields:{status:{name:'Closed'}}}}),post:jest.fn()};
    await createJira({http}).transition('BOXES-1','Close');
    expect(http.post).not.toHaveBeenCalled();
});
test('Jira treats an already closed issue as complete without a second transition',async()=>{
    const http={get:jest.fn().mockResolvedValueOnce({data:{transitions:[]}}).mockResolvedValueOnce({data:{fields:{status:{name:'Closed'}}}}),post:jest.fn()};
    await createJira({http}).transition('CASEM-1','Closed');
    expect(http.post).not.toHaveBeenCalled();
});
