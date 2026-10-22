jest.mock('../../../db/models/calendars',()=>({updateUser:jest.fn(),updateUserInfo:jest.fn(),getUser:jest.fn(),removeUser:jest.fn(),removeUserInfo:jest.fn(),removeUserSettings:jest.fn()}));
jest.mock('../../../mattermost/utils',()=>({getMe:jest.fn(async()=>({id:'bot'})),getUser:jest.fn(async()=>({id:'u'})),createDirectChannel:jest.fn(async()=>({id:'channel'}))}));
jest.mock('../../../services/yandexService/api',()=>jest.fn());
const service=require('../../../services/yandexService');
const Api=require('../../../services/yandexService/api');
const db=require('../../../db/models/calendars');
const cache=require('../../../services/cacheService');
afterEach(()=>{jest.restoreAllMocks();jest.clearAllMocks();cache.cache.clear();});
test('rejects a fresh token accepted by Yandex ID but rejected by CalDAV before saving',async()=>{
    jest.spyOn(service,'getUserInfo').mockResolvedValue({login:'user'});
    const init=jest.fn().mockRejectedValue(new Error('Invalid credentials 401'));
    Api.mockImplementation(()=>({init}));
    cache.set('yandex_api_user_u',{password:'old-token'});
    await expect(service.createAuthUser('u',{access_token:'new-token'})).rejects.toMatchObject({publicMessage:expect.stringContaining('401')});
    expect(Api).toHaveBeenCalledWith('user','new-token');
    expect(init).toHaveBeenCalledTimes(1);
    expect(db.updateUser).not.toHaveBeenCalled();
    expect(db.updateUserInfo).not.toHaveBeenCalled();
});
test('saves credentials only after calendars are accessible and clears the old client',async()=>{
    jest.spyOn(service,'getUserInfo').mockResolvedValue({login:'user'});
    Api.mockImplementation(()=>({init:jest.fn(),client:{fetchCalendars:jest.fn(async()=>[{url:'calendar'}])}}));
    cache.set('yandex_api_user_u',{});
    await service.createAuthUser('u',{access_token:'new-token'});
    expect(db.updateUser).toHaveBeenCalledWith('u','channel',{access_token:'new-token'});
    expect(cache.has('yandex_api_user_u')).toBe(false);
});
test('logout deletes saved credentials and cached client',async()=>{
    db.getUser.mockResolvedValue({access_token:'token'});
    cache.set('yandex_api_user_u',{});
    await service.removeAuthUser('u');
    expect(cache.has('yandex_api_user_u')).toBe(false);
    expect(db.removeUser).toHaveBeenCalledWith('u');
    expect(db.removeUserInfo).toHaveBeenCalledWith('u');
    expect(db.removeUserSettings).toHaveBeenCalledWith('u');
});
