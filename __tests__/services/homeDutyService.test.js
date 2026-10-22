const { forecast, createService } = require('../../services/homeDutyService');
const users = ['a', 'b', 'c'].map((user_id, order_number) => ({ user_id, order_number, is_disabled: 0 }));
const options = { users, current: { user_id: 'a', duty_type: 'regular' }, queue: [], schedule: { cron_schedule: '0 9 * * *' }, userId: 'c', now: new Date('2026-09-20T10:00:00Z'), isHoliday: async () => false };
test('projects queue order in UTC without mutating input', async () => {
    expect(await forecast(options)).toBe('2026-09-22T09:00:00.000Z');
    expect(options.current.user_id).toBe('a');
    expect(options.queue).toEqual([]);
});
test('accounts for unscheduled turns, disabled participants and return dates', async () => {
    expect(await forecast({ ...options, queue: [{ user_id: 'c' }] })).toBe('2026-09-21T09:00:00.000Z');
    expect(await forecast({ ...options, current: { user_id: 'a', duty_type: 'unscheduled' } })).toBe('2026-09-21T09:00:00.000Z');
    const disabled = users.map(user => ({ ...user, is_disabled: user.user_id === 'b' ? 1 : 0 }));
    expect(await forecast({ ...options, users: disabled })).toBe('2026-09-21T09:00:00.000Z');
    disabled[1].return_date = '2026-09-21';
    expect(await forecast({ ...options, users: disabled })).toBe('2026-09-22T09:00:00.000Z');
});
test('skips holidays and does not invent a date without a schedule or current participant', async () => {
    expect(await forecast({ ...options, schedule: { ...options.schedule, use_working_days: 1 }, isHoliday: async date => date.toISOString().startsWith('2026-09-21') })).toBe('2026-09-23T09:00:00.000Z');
    expect(await forecast({ ...options, schedule: null })).toBeNull();
    expect(await forecast({ ...options, current: { user_id: 'removed' } })).toBeNull();
});
test('only loads duty details for channels the session user belongs to', async () => {
    const getUsers = jest.fn(async () => users);
    const service = createService({ getChannels: async () => ['visible', 'private', 'offline'].map(channel_id => ({ channel_id })),
        getMember: async id => { if (id === 'offline') throw { status: 503 }; return id === 'visible' ? { user_id: 'c' } : null; },
        getChannel: async () => ({ name: 'Team' }), getUsers, getCurrent: async () => options.current,
        getQueue: async () => [], getSchedule: async () => options.schedule, getUser: async id => ({ id, username: 'ann' }),
        isHoliday: options.isHoliday, now: () => options.now });
    const result = await service.list('c');
    expect(result.partial).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ channel: 'Team', currentName: '@ann', nextAt: '2026-09-22T09:00:00.000Z' });
    expect(getUsers).toHaveBeenCalledTimes(1);
    expect(getUsers).toHaveBeenCalledWith('visible');
});

function legacyFixture(overrides = {}) {
    return createService({ getChannels: async () => [{ channel_id: 'team' }], getMember: async () => ({ user_id: 'mm-id' }),
        getChannel: async () => ({ name: 'Team' }), getUsers: async () => [{ user_id: '@other', order_number: 0 }, { user_id: '@Ann', order_number: 1 }],
        getCurrent: async () => ({ user_id: '@other', duty_type: 'regular' }), getQueue: async () => [], getSchedule: async () => options.schedule,
        getUser: async id => ({ id, username: 'ann' }), isHoliday: async () => false, now: () => new Date('2026-10-07T10:00:00Z'), ...overrides });
}
test('legacy @username finds the authenticated user and their shift tomorrow', async () => {
    const result = await legacyFixture().list('mm-id');
    expect(result.partial).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ currentName: '@other', isCurrent: false, nextAt: '2026-10-08T09:00:00.000Z' });
});
test('mixed IDs and mentions identify current duty and unscheduled queue without changing data', async () => {
    const current = { user_id: 'mm-id', duty_type: 'regular' };
    const queue = [{ user_id: '@ann' }];
    const result = await legacyFixture({ getCurrent: async () => current, getQueue: async () => queue }).list('mm-id');
    expect(result.items[0]).toMatchObject({ isCurrent: true, nextAt: '2026-10-08T09:00:00.000Z' });
    expect(queue[0].user_id).toBe('@ann');
});
test('username matching is exact and does not bypass channel membership', async () => {
    expect((await legacyFixture({ getUser: async id => ({ id, username: 'anna' }) }).list('mm-id')).items).toEqual([]);
    expect((await legacyFixture({ getMember: async () => null }).list('mm-id')).items).toEqual([]);
    await expect(legacyFixture({ getUser: async () => ({ id: 'foreign', username: 'ann' }) }).list('mm-id')).rejects.toThrow('identity');
});
