jest.mock('../../../db/models/calendars', () => ({
    checkIfEventWasNotified:jest.fn(), markEventAsNotified:jest.fn()
}));
jest.mock('../../../mattermost/utils', () => ({postMessage:jest.fn()}));
jest.mock('../../../services/yandexService/index', () => ({getUserTokens:jest.fn(),getAllUsersTokens:jest.fn()}));
jest.mock('../../../logger', () => {
    const log = {debug:jest.fn(),error:jest.fn(),warn:jest.fn()};
    return {...log,child:()=>log};
});
const moment = require('moment-timezone');
const api = require('../../../services/yandexService/api');
const manager = require('../../../services/yandexService/apiManager');
const service = require('../../../services/yandexService');
const cache = require('../../../services/cacheService');
const calendar = require('../../../services/yandexService/calendar');
const db = require('../../../db/models/calendars');
const mm = require('../../../mattermost/utils');

afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); cache.cache.clear(); });
test('reauthorization replaces cached credentials, including an earlier cached client', async () => {
    jest.spyOn(api.prototype,'init').mockResolvedValue();
    service.getUserTokens.mockResolvedValue({login:'user',access_token:'old'});
    const old = await manager.getApiInstance('u');
    service.getUserTokens.mockResolvedValue({login:'user',access_token:'new'});
    const fresh = await manager.getApiInstance('u');
    expect(fresh).not.toBe(old); expect(fresh.password).toBe('new');
    expect(await manager.getApiInstance('u')).toBe(fresh);
});
test('events are loaded from every calendar', async () => {
    const client = new api('user','token');
    client.client = {fetchCalendars:jest.fn(async()=>[{url:'/a'},{url:'/b'}]),calendarQuery:jest.fn(async({url})=>url==='/a'?[]:[{href:'/event'}])};
    jest.spyOn(client,'fetchEventDirectly').mockResolvedValue({id:'meeting'});
    expect(await client.listEvents('start','end')).toEqual([{id:'meeting'}]);
    expect(client.client.calendarQuery).toHaveBeenCalledTimes(2);
});
test('failed delivery is not marked as notified and the next attempt can succeed', async () => {
    db.checkIfEventWasNotified.mockResolvedValue(false);
    const now=moment.utc(), event={id:'e',summary:'Meeting',start:now.clone().add(5,'minutes'),end:now.clone().add(35,'minutes')};
    const user={user_id:'u',channel_id:'c'};
    mm.postMessage.mockResolvedValueOnce(undefined).mockResolvedValueOnce({id:'post'});
    await calendar.processEvent(user,event,now,'Europe/Moscow');
    expect(db.markEventAsNotified).not.toHaveBeenCalled();
    await calendar.processEvent(user,event,now,'Europe/Moscow');
    expect(db.markEventAsNotified).toHaveBeenCalledTimes(1);
});
test('calendar failures log the affected user without tokens or event contents', async () => {
    jest.spyOn(calendar,'getUserFromCache').mockRejectedValue(new Error('private token'));
    await calendar.listAndNotifyEvents({user_id:'u'});
    const log = require('../../../logger');
    expect(log.error).toHaveBeenCalledWith('calendar.user.failed',expect.objectContaining({userId:'u'}));
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('private token');
});
