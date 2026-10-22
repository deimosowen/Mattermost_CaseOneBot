const schedule = require('../../server/utils/mergeBotSchedule');
const now = Date.parse('2026-10-10T16:00:00Z');
const project = { mode:'observe', checked_at:'2026-10-10T15:58:00Z', rules:{intervalSeconds:300} };
test('uses the same last-pass timestamp and repository interval as the worker', () => {
    expect(schedule(project,true,false,now)).toMatchObject({state:'scheduled',remaining:180000,nextAt:now+180000});
    expect(schedule(project,true,false,now+300000)).toMatchObject({state:'waiting',remaining:0});
});
test('does not promise a pass when disabled or waiting for the first run', () => {
    expect(schedule(project,false,false,now).state).toBe('disabled');
    expect(schedule({...project,mode:'disabled'},true,false,now).state).toBe('disabled');
    expect(schedule({...project,mode:'active'},true,false,now).state).toBe('disabled');
    expect(schedule({...project,checked_at:null},true,false,now)).toEqual({state:'waiting',text:'Ожидает первого обхода'});
});
