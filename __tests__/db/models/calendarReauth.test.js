jest.mock('../../../db/index', () => ({get:jest.fn(),all:jest.fn(),runAsync:jest.fn()}));
const sqlite = require('sqlite3');
const util = require('util');
const adapter = require('../../../db/index');
const model = require('../../../db/models/calendars');
let db;
beforeEach(async () => {
    db = new sqlite.Database(':memory:');
    adapter.get.mockImplementation(util.promisify(db.get).bind(db));
    adapter.all.mockImplementation(util.promisify(db.all).bind(db));
    adapter.runAsync.mockImplementation((sql,params) => new Promise((resolve,reject)=>db.run(sql,params,error=>error?reject(error):resolve())));
    await new Promise((resolve,reject)=>db.exec(`
        CREATE TABLE calendars(user_id TEXT,channel_id TEXT,access_token TEXT,refresh_token TEXT,scope TEXT,token_type TEXT,expiry_date TEXT);
        CREATE TABLE user_settings(user_id TEXT,notification_interval INTEGER,is_notification INTEGER,authuser INTEGER,mattermost_token TEXT,dnd_mode INTEGER,event_summary TEXT);
        CREATE TABLE user_info(id INTEGER PRIMARY KEY,user_id TEXT,yandex_id TEXT,login TEXT,display_name TEXT,default_email TEXT);
        INSERT INTO calendars(user_id,channel_id,access_token) VALUES ('u','old-channel','old-token');
        INSERT INTO user_settings(user_id,notification_interval,is_notification) VALUES ('u',10,1);
        INSERT INTO user_info(user_id,login) VALUES ('u','old-login'),('u','another-login');
    `,error=>error?reject(error):resolve()));
});
afterEach(()=>new Promise(resolve=>db.close(resolve)));
test('reauth waits for persistence, updates channel/login and does not duplicate notification users',async()=>{
    await model.updateUser('u','new-channel',{access_token:'new-token'});
    await model.updateUserInfo('u',{id:'y',login:'new-login',display_name:'Name'});
    const users=await model.getAllUsers();
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({access_token:'new-token',channel_id:'new-channel',login:'new-login',is_notification:1,notification_interval:10});
    expect((await adapter.all('SELECT * FROM user_info')).length).toBe(2);
});

test('calendar logout removes saved credentials, profile and notification settings',async()=>{
    await model.removeUser('u');
    await model.removeUserInfo('u');
    await model.removeUserSettings('u');
    expect(await model.getUser('u')).toBeUndefined();
    expect(await model.getAllUsers()).toEqual([]);
    expect(await adapter.all('SELECT * FROM user_info')).toEqual([]);
    expect(await model.getUserSettings('u')).toBeUndefined();
});
