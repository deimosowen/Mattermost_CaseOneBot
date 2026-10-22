const { createWorker } = require('../../services/mergeBot');
const { defaults } = require('../../services/mergeBot/rules');
function fixture(mode='observe') {
    const project={id:1,project_id:1108,revision:1,mode,rules:{...defaults,numberOfSuccessChecks:0}};
    const store={projects:jest.fn(async()=>[project]),project:jest.fn(async()=>project),acquire:jest.fn(async()=>true),renew:jest.fn(async()=>true),release:jest.fn(),record:jest.fn(),discover:jest.fn(),tracking:jest.fn(async()=>({enabled:true,revision:0})),finish:jest.fn(),seed:jest.fn()};
    const pull={number:1,body:'',labels:['Merge without checks'],sha:'sha',head:'feature/a',base:'develop',mergeable:true};
    const git={list:jest.fn(async()=>[pull]),reviews:jest.fn(async()=>[]),commits:jest.fn(async()=>[]),reviewers:jest.fn(),approve:jest.fn(),merge:jest.fn(async()=>true),deleteBranch:jest.fn()};
    const allowWrites=jest.fn(()=>true),adapters=jest.fn(()=>({git,jira:{},teamcity:{}}));
    const enabled = jest.fn(() => true), log = jest.fn();
    return {store,git,project,adapters,allowWrites,enabled,log,worker:createWorker({store,adapters,allowWrites,enabled,log})};
}
test('observation cannot write and overlapping ticks share one run',async()=>{
    const f=fixture(); await Promise.all([f.worker.tick(),f.worker.tick()]);
    expect(f.git.list).toHaveBeenCalledTimes(1); expect(f.git.merge).not.toHaveBeenCalled(); expect(f.git.reviewers).not.toHaveBeenCalled(); expect(f.store.release).toHaveBeenCalled();
});

test('info contains actual repository runs, not polling or per-pull diagnostics', async () => {
    const f = fixture(); await f.worker.tick();
    expect(f.log.mock.calls.filter(([, , level]) => level === 'info').map(([event]) => event)).toEqual(['project.started','project.finished']);
    expect(f.log).toHaveBeenCalledWith('cycle.started', expect.any(Object), 'trace');
    expect(f.log).toHaveBeenCalledWith('operation.finished', expect.any(Object), 'trace');
    expect(f.log).toHaveBeenCalledWith('pull.finished', expect.any(Object), 'debug');
    f.log.mockClear(); f.project.checked_at = new Date().toISOString(); await f.worker.tick();
    expect(f.log.mock.calls.filter(([, , level]) => level === 'info')).toHaveLength(0);
});

test('disabled feature does not seed, acquire a lease or call integrations', async () => {
    const f = fixture(); f.enabled.mockReturnValue(false);
    await f.worker.start(); await f.worker.tick();
    expect(f.store.seed).not.toHaveBeenCalled();
    expect(f.store.acquire).not.toHaveBeenCalled();
    expect(f.adapters).not.toHaveBeenCalled();
    expect(f.log).toHaveBeenCalledWith('worker.disabled', {}, 'info');
});

test('feature is off by default', async () => {
    const previous = process.env.MERGE_BOT_ENABLED;
    delete process.env.MERGE_BOT_ENABLED;
    try {
        const f = fixture();
        await createWorker({ store: f.store, adapters: f.adapters }).tick();
        expect(f.store.acquire).not.toHaveBeenCalled();
    } finally {
        if (previous === undefined) delete process.env.MERGE_BOT_ENABLED;
        else process.env.MERGE_BOT_ENABLED = previous;
    }
});

test('disabling feature during an operation prevents the next external action', async () => {
    const f = fixture('active');
    f.git.reviews.mockImplementation(async () => { f.enabled.mockReturnValue(false); return []; });
    await f.worker.tick();
    expect(f.git.reviews).toHaveBeenCalled();
    expect(f.git.reviewers).not.toHaveBeenCalled();
    expect(f.git.approve).not.toHaveBeenCalled();
    expect(f.git.merge).not.toHaveBeenCalled();
    expect(f.store.release).toHaveBeenCalled();
});

test('logs correlate decisions and operations without leaking upstream errors or arguments', async () => {
    const f = fixture('active');
    f.git.reviews.mockRejectedValue(Object.assign(new Error('secret-password'), { code: 'ETIMEDOUT', response: { status: 504, data: 'private-jira-body' }, config: { headers: { Authorization: 'private-token' } } }));
    await f.worker.tick();
    const operation = f.log.mock.calls.find(([event]) => event === 'operation.failed');
    expect(operation).toEqual(['operation.failed', expect.objectContaining({ traceId: expect.any(String), projectId: 1108, iid: 1, service: 'git', operation: 'reviews', httpStatus: 504, code: 'ETIMEDOUT', durationMs: expect.any(Number) }), 'error']);
    expect(f.log).toHaveBeenCalledWith('pull.finished', expect.objectContaining({ traceId: operation[1].traceId, status: 'error' }), 'error');
    const logs = JSON.stringify(f.log.mock.calls);
    for (const secret of ['secret-password','private-jira-body','private-token']) expect(logs).not.toContain(secret);
});

test('successful merge logs action outcome and logger failures cannot stop the worker', async () => {
    const f = fixture('active'); await f.worker.tick();
    expect(f.log).toHaveBeenCalledWith('action.done', expect.objectContaining({ action: 'merge', iid: 1 }), 'debug');
    expect(f.log).toHaveBeenCalledWith('pull.finished', expect.objectContaining({ status: 'merged' }), 'info');
    const broken = fixture('active'); broken.log.mockImplementation(() => { throw new Error('logging failed'); });
    await broken.worker.tick(); expect(broken.git.merge).toHaveBeenCalled();
});
test('server write gate and disabled profile prevent all API work',async()=>{
    const f=fixture('active'); f.allowWrites.mockReturnValue(false); await f.worker.tick(); expect(f.adapters).not.toHaveBeenCalled();
    const d=fixture('disabled'); await d.worker.tick(); expect(d.adapters).not.toHaveBeenCalled();
});
test('settings changes during pass stop the next mutation',async()=>{
    const f=fixture('active'); f.store.project.mockResolvedValue({...f.project,revision:2}); await f.worker.tick();
    expect(f.git.reviewers).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled();
    expect(f.git.reviews).not.toHaveBeenCalled();
});
test('failed list does not replace existing tracked pulls with an empty list',async()=>{
    const f=fixture(); f.git.list.mockRejectedValue(new Error('upstream')); await f.worker.tick();
    expect(f.store.record).not.toHaveBeenCalled(); expect(f.store.finish).toHaveBeenCalledWith(1108,expect.any(String),expect.any(String),1);
});
test('unavailable lease prevents a second worker from processing',async()=>{
    const f=fixture('active'); f.store.acquire.mockResolvedValue(false); await f.worker.tick(); expect(f.git.list).not.toHaveBeenCalled();
});
test('disabled MR stays discoverable but receives no detail reads or writes',async()=>{
    const f=fixture('active'); f.store.tracking.mockResolvedValue({enabled:false,revision:1});
    await f.worker.tick(); expect(f.store.discover).toHaveBeenCalled();
    expect(f.git.reviews).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled(); expect(f.store.record).not.toHaveBeenCalled();
});
test('disabling during an outstanding read blocks all subsequent writes',async()=>{
    const f=fixture('active');
    f.git.reviews.mockImplementation(async()=>{ f.store.tracking.mockResolvedValue({enabled:false,revision:1}); return []; });
    await f.worker.tick(); expect(f.git.reviewers).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled();
});
test('disable then enable during a read does not resume stale eligibility decisions',async()=>{
    const f=fixture('active');
    f.git.reviews.mockImplementation(async()=>{ f.store.tracking.mockResolvedValue({enabled:true,revision:2}); return []; });
    await f.worker.tick(); expect(f.git.reviewers).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled();
});
test('a lost lease stops writes and is not reacquired within the same pass',async()=>{
    const f=fixture('active'); f.store.renew.mockResolvedValue(false); await f.worker.tick();
    expect(f.git.reviewers).not.toHaveBeenCalled(); expect(f.git.merge).not.toHaveBeenCalled(); expect(f.store.acquire).toHaveBeenCalledTimes(1);
});
test('excluding one MR does not skip others or remove dependent branch context',async()=>{
    const f=fixture('active'), parent=(await f.git.list())[0];
    const excluded={...parent,number:2,head:'dependent',base:parent.head};
    f.git.list.mockResolvedValue([excluded,parent]);
    f.store.tracking.mockImplementation(async(_project,iid)=>({enabled:iid!==2,revision:0}));
    f.git.changeBase=jest.fn(async()=>({base:'develop',sha:'updated'}));
    await f.worker.tick();
    expect(f.git.reviews).toHaveBeenCalledTimes(1); expect(f.git.reviews).toHaveBeenCalledWith(1);
    expect(f.git.merge).toHaveBeenCalledTimes(1); expect(f.git.merge).toHaveBeenCalledWith(1,'sha');
    expect(f.git.changeBase).toHaveBeenCalledWith(2,'develop');
});
