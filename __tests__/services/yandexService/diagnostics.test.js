const diagnostics = require('../../../services/yandexService/diagnostics');
test('finds nested network causes without logging secrets', () => {
    const root = Object.assign(new Error('secret-token https://private.example/meeting'),{code:'ENOTFOUND'});
    const result = diagnostics(new Error('wrapper',{cause:new Error('fetch failed',{cause:root})}));
    expect(result.reason).toBe('ENOTFOUND');
    expect(JSON.stringify(result)).not.toMatch(/secret-token|private.example|meeting/);
});
test.each([
    ['Invalid credentials: PROPFIND returned 401 Unauthorized','AUTH_REJECTED',401],
    ['Календари не найдены.','NO_CALENDARS',null],
    ['cannot find homeUrl','CALENDAR_HOME_NOT_FOUND',null],
    ['account must have homeUrl before fetchCalendars','DAV_ACCOUNT_INCOMPLETE',null],
    ['fetch failed','NETWORK_FETCH_FAILED',null],
    ['Unexpected thing','UNKNOWN',null]
])('classifies %s', (message,reason,httpStatus) => {
    expect(diagnostics(new Error('outer',{cause:new Error(message)}))).toMatchObject({reason,httpStatus});
});
test('recognizes missing credentials and handles cyclic causes', () => {
    const error = Object.assign(new Error('private'),{code:'CALENDAR_LOGIN_MISSING'}); error.cause=error;
    expect(diagnostics(error).reason).toBe('CALENDAR_LOGIN_MISSING');
});
