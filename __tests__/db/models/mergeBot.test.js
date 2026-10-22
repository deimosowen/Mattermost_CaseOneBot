const sqlite3 = require('sqlite3'), util = require('util');
const migration = require('../../../db/migrations/20261010120000-merge-bot');
const { createStore } = require('../../../db/models/mergeBot');
let db, store;
beforeEach(async () => {
    db = new sqlite3.Database(':memory:');
    db.get = util.promisify(db.get).bind(db); db.all = util.promisify(db.all).bind(db);
    db.runAsync = (sql, params = []) => new Promise((resolve,reject) => db.run(sql,params,function(error) { if(error) reject(error); else resolve({changes:this.changes,lastID:this.lastID}); }));
    await migration.up({ runSql: sql => new Promise((resolve,reject) => db.exec(sql,error=>error?reject(error):resolve())) });
    await require('../../../db/migrations/20261010130000-merge-bot-pull-controls').up({ runSql: sql => db.runAsync(sql) });
    store = createStore(db); await store.seed();
});
afterEach(() => new Promise(resolve => db.close(resolve)));

test('new GitLab metadata replaces a legacy snapshot and survives engine reports', async () => {
    await store.discover(1108,{number:1,title:'Old'},'old');
    const pull = require('../../../services/mergeBot/adapters').convert({iid:1,title:'Task',author:{name:'Anna',username:'ann'},created_at:'2026-01-01T00:00:00Z',updated_at:'2026-10-10T00:00:00Z',draft:false});
    await store.discover(1108,pull,'new');
    await store.record(1108,pull,{status:'no_label',actions:[]},'new');
    expect((await store.pulls(1108))[0].info).toMatchObject({author:{name:'Anna'},createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-10-10T00:00:00Z',draft:false});
});
test('Back/Front start disabled with source-specific checks; settings survive restart seed', async () => {
    const projects = await store.projects(); expect(projects.map(p=>[p.project_id,p.mode,p.rules.numberOfSuccessChecks])).toEqual([[1108,'disabled',9],[1109,'disabled',2]]);
    await store.save({...projects[0],mode:'observe',rules:{...projects[0].rules,numberOfSuccessChecks:0}}); await store.seed();
    expect((await store.projects())[0].rules.numberOfSuccessChecks).toBe(0);
    await expect(store.save({...projects[0],mode:'active'})).rejects.toThrow('уже изменились');
});
test('pull snapshots survive incomplete passes; complete empty list removes stale open rows', async () => {
    await store.record(1108,{number:1,body:'private description',title:'Test'},{status:'approval'},'first');
    await store.finish(1108,'second','error'); expect(await store.pulls(1108)).toHaveLength(1);
    expect((await db.get('SELECT pull_json FROM merge_bot_pulls')).pull_json).not.toContain('private description');
    await store.finish(1108,'third'); expect(await store.pulls(1108)).toEqual([]);
});
test('lease prevents competing workers and permits recovery after expiry', async () => {
    expect(await store.acquire('a',1000,100)).toBe(true); expect(await store.acquire('b',1050,100)).toBe(false);
    expect(await store.acquire('b',1101,100)).toBe(true); await store.release('a');
    expect(await store.acquire('c',1150,100)).toBe(false); await store.release('b'); expect(await store.acquire('c',1150,100)).toBe(true);
});
test('project ID uniqueness and configuration validation protect saved profiles', async () => {
    await expect(store.save({project_id:1108,name:'duplicate',mode:'disabled',rules:{}})).rejects.toThrow();
    await expect(store.save({project_id:1111,name:'new',mode:'active',rules:{numberOfSuccessChecks:-1}})).rejects.toThrow();
    await store.save({project_id:1111,name:'new',mode:'observe',rules:{numberOfSuccessChecks:0}}); expect(await store.projects()).toHaveLength(3);
});
test('repository rules independently persist 6, 2 and 0 successful checks',async()=>{
    const [back,front]=await store.projects();
    await store.save({...back,rules:{...back.rules,numberOfSuccessChecks:6,ignoreFailedChecks:false}});
    await store.save({project_id:1111,name:'No CI',mode:'observe',rules:{numberOfSuccessChecks:0}});
    store=createStore(db);
    expect((await store.project(back.id)).rules.numberOfSuccessChecks).toBe(6);
    expect((await store.project(front.id)).rules.numberOfSuccessChecks).toBe(2);
    expect((await store.projects()).find(p=>p.project_id===1111).rules.numberOfSuccessChecks).toBe(0);
    expect((await store.project(front.id)).rules.ignoreFailedChecks).toBe(true);
});
test('tracking defaults to enabled; exclusion survives discovery, closing, reopening and repository recreation', async () => {
    await store.discover(1108,{number:7,title:'Old MR'},'first');
    expect(await store.tracking(1108,7)).toEqual({enabled:true,revision:0});
    await store.setTracking({projectId:1108,iid:7,enabled:false,revision:0,userId:'admin'});
    await store.record(1108,{number:7,title:'Updated'},{status:'ready'},'second');
    await store.finish(1108,'third'); await store.discover(1108,{number:7,title:'Reopened'},'fourth');
    store=createStore(db);
    expect((await store.pulls(1108))[0]).toMatchObject({trackingEnabled:false,controlRevision:1});
    expect(await store.tracking(1109,7)).toEqual({enabled:true,revision:0});
    await expect(store.setTracking({projectId:1108,iid:7,enabled:true,revision:0,userId:'admin'})).rejects.toThrow();
    await store.setTracking({projectId:1108,iid:7,enabled:true,revision:1,userId:'admin'});
    expect(await store.tracking(1108,7)).toEqual({enabled:true,revision:2});
    await expect(store.setTracking({projectId:1108,iid:999,enabled:false,revision:0,userId:'admin'})).rejects.toThrow();
});
test('discovery preserves previous result and obsolete cycle cannot reschedule edited profile', async () => {
    const project=(await store.projects())[0];
    await store.record(1108,{number:7,title:'Old'},{status:'approval',actions:[{name:'reviewers'}]},'first');
    await store.discover(1108,{number:7,title:'New'},'second');
    expect((await store.pulls(1108))[0]).toMatchObject({title:'New',status:'approval',actions:[{name:'reviewers'}]});
    await store.save({...project,mode:'observe'});
    await store.finish(1108,'third','old error',project.revision);
    expect(await store.project(project.id)).toMatchObject({checked_at:null,error:null});
});
test('lease renewal cannot revive an expired/released owner or steal a new owner',async()=>{
    await store.acquire('old',1000,100);
    expect(await store.renew('old',1100,100)).toBe(false);
    await store.acquire('new',1101,100);
    expect(await store.renew('old',1110,100)).toBe(false);
    expect(await store.renew('new',1110,100)).toBe(true);
    await store.release('new'); expect(await store.renew('new',1120,100)).toBe(false);
});
