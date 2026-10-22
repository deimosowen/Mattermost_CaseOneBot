const { createService, reviewerMatches, safeUrl } = require('../../services/homeDashboardService');

function fixture(overrides = {}) {
    const rows = [
        { id: 1, task_key: 'CASE-1', reviewer: '@ann, @bob', channel_id: 'open', user_id: 'author', status: 'In Review' },
        { id: 2, task_key: 'CASE-2', reviewer: '@anna', channel_id: 'open', user_id: 'author', status: 'In Review' },
        { id: 3, task_key: 'CASE-3', reviewer: '@ann', channel_id: 'private', user_id: 'author', status: 'In Review' },
        { id: 4, task_key: 'CASE-4', reviewer: '@bob', channel_id: 'open', user_id: 'u1', status: 'In Review' },
        { id: 5, task_key: 'CASE-5', reviewer: '@ann', channel_id: 'open', user_id: 'u1', status: 'Done' }
    ];
    const deps = {
        getTasks: jest.fn(async () => rows), getUser: jest.fn(async () => ({ id: 'u1', username: 'ann' })),
        getMember: jest.fn(async channel => channel === 'open' ? { user_id: 'u1' } : null),
        getChannel: jest.fn(async () => ({ name: 'Backend' })), getPermalink: jest.fn(async () => 'https://mm.test/team/pl/post'),
        fetchTask: jest.fn(async () => ({ summary: 'Task title' })), jiraHost: 'https://jira.test', ...overrides
    };
    return { service: createService(deps), deps, rows };
}
test('matches exact Mattermost mention, multiple reviewers and IDs, never a substring', () => {
    expect(reviewerMatches('@ann, @bob', { id: 'u1', username: 'ann' })).toBe(true);
    expect(reviewerMatches('@anna', { id: 'u1', username: 'ann' })).toBe(false);
    expect(reviewerMatches('u1', { id: 'u1' })).toBe(true);
});
test('separates assigned and submitted, removes foreign/private/closed tasks', async () => {
    const { service, deps } = fixture(); const result = await service.list('u1');
    expect(result.assigned.map(task => task.id)).toEqual([1]);
    expect(result.submitted.map(task => task.id)).toEqual([4]);
    expect(deps.getMember).toHaveBeenCalledTimes(2);
});
test('identity failure is an error, not an empty list; no fallback to OAuth username', async () => {
    const { service } = fixture({ getUser: async () => ({ id: 'other', username: 'ann' }) });
    await expect(service.list('u1')).rejects.toThrow('identity');
});
test('integration outage is partial and fails closed', async () => {
    const { service } = fixture({ getMember: async () => { throw { status_code: 503 }; } });
    expect(await service.list('u1')).toMatchObject({ assigned: [], submitted: [], partial: true });
});
test('forbidden channel is omitted without pretending the service is down', async () => {
    const { service } = fixture({ getMember: async () => { throw { status_code: 403 }; } });
    expect(await service.list('u1')).toMatchObject({ assigned: [], partial: false });
});
test('detail checks membership again and never fetches Jira for inaccessible task', async () => {
    const { service, deps } = fixture();
    expect(await service.detail('u1', '3')).toBeNull();
    expect(deps.fetchTask).not.toHaveBeenCalled();
    const detail = await service.detail('u1', '1');
    expect(detail).toMatchObject({ summary: 'Task title', jiraUrl: 'https://jira.test/browse/CASE-1' });
    deps.getMember.mockResolvedValue(null);
    expect(await service.detail('u1', '1')).toBeNull();
});
test('unsafe links are rejected and Jira failure keeps local metadata', async () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('https://user:secret@example.test')).toBeNull();
    const { service } = fixture({ fetchTask: async () => { throw new Error('offline'); } });
    expect(await service.detail('u1', '1')).toMatchObject({ summary: 'CASE-1', jiraUnavailable: true });
});
