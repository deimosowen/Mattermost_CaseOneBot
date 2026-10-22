const express = require('express');
const { createRouter } = require('../../server/controllers/inviteController');
let server, base, deps, session;
const csrf = 'b'.repeat(64);
beforeEach(async () => {
    session = { inviteCsrf: csrf };
    deps = {
        getMap: jest.fn(async () => new Map([['old-main', ['team-']]])),
        getChannels: jest.fn(async () => [
            { id: 'allowed', display_name: 'team-one', type: 'P', last_post_at: Date.now() },
            { id: 'old', display_name: 'team-old', type: 'P', last_post_at: 0 },
            { id: 'foreign', display_name: 'secret', type: 'P' },
            { id: 'archived', display_name: 'team-deleted', type: 'P', delete_at: 1 }
        ]), getMember: jest.fn(async () => { throw { status_code: 404 }; }), add: jest.fn(async () => ({})), days: 30
    };
    const app = express(); app.use(express.urlencoded({ extended: false }));
    app.use((req, res, next) => {
        req.user = req.headers['x-anonymous'] ? null : { mattermostUserId: 'session-user' };
        req.session = session;
        res.locals.isAuthenticated = Boolean(req.user);
        res.locals.user = { isEnabled: !req.headers['x-disabled'], allowedMenuKeys: req.headers['x-no-access'] ? [] : ['invite'] };
        res.render = (_view, values) => res.json(values); next();
    });
    app.use('/invite', createRouter(deps));
    server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    base = `http://127.0.0.1:${server.address().port}/invite`;
});
afterEach(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }));
function post(body, headers = {}) { return fetch(base, { method: 'POST', headers, body: new URLSearchParams(body), redirect: 'manual' }); }
test('session identity replaces URL identity and obsolete main-channel gate', async () => {
    const response = await fetch(base + '?user_id=victim'); const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.activeChannels.map(item => item.id)).toEqual(['allowed']);
    expect(data.inactiveChannels.map(item => item.id)).toEqual(['old']);
    expect(deps.getMember).toHaveBeenCalledWith('allowed', 'session-user');
    expect(deps.getMember).not.toHaveBeenCalledWith('old-main', expect.anything());
});
test('POST ignores forged identity and rechecks configured channel', async () => {
    expect((await post({ csrf, channel_id: 'allowed', user_id: 'victim' })).status).toBe(303);
    expect(deps.add).toHaveBeenCalledWith('session-user', 'allowed');
    deps.add.mockClear();
    for (const channel_id of ['foreign', 'archived', 'unknown']) expect((await post({ csrf, channel_id })).status).toBe(403);
    deps.getMap.mockResolvedValue(new Map());
    expect((await post({ csrf, channel_id: 'allowed' })).status).toBe(403);
    expect(deps.add).not.toHaveBeenCalled();
});
test('CSRF, authentication, enabled account and section permission are required', async () => {
    for (const [headers, status] of [[{ 'x-anonymous': '1' }, 401], [{ 'x-disabled': '1' }, 403], [{ 'x-no-access': '1' }, 403]]) {
        expect((await post({ csrf, channel_id: 'allowed' }, headers)).status).toBe(status);
    }
    expect((await post({ channel_id: 'allowed' })).status).toBe(403);
    expect(deps.add).not.toHaveBeenCalled();
});
test('upstream failures do not masquerade as absent membership or successful invitation', async () => {
    deps.getMember.mockRejectedValue({ status_code: 503 });
    const data = await (await fetch(base)).json();
    expect(data.partial).toBe(true); expect(data.activeChannels).toEqual([]);
    expect((await post({ csrf, channel_id: 'allowed' })).status).toBe(503);
    expect(deps.add).not.toHaveBeenCalled();
});
test('existing members are omitted and a repeated POST does not add them again', async () => {
    deps.getMember.mockResolvedValue({ user_id: 'session-user' });
    expect((await (await fetch(base)).json()).activeChannels).toEqual([]);
    expect((await post({ csrf, channel_id: 'allowed' })).status).toBe(303);
    expect(deps.add).not.toHaveBeenCalled();
});
test('empty configuration is distinct from empty available channels', async () => {
    deps.getMap.mockResolvedValue(new Map());
    const response = await fetch(base);
    expect((await response.json()).configured).toBe(false);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(deps.getChannels).not.toHaveBeenCalled();
});
test('bulk memberships eliminate per-channel reads and preserve fresh POST checks', async () => {
    deps.getMembersPage = jest.fn(async () => [{ user_id: 'session-user', channel_id: 'old' }]);
    const data = await (await fetch(base)).json();
    expect(data.activeChannels.map(row => row.id)).toEqual(['allowed']);
    expect(data.inactiveChannels).toEqual([]);
    expect(deps.getMembersPage).toHaveBeenCalledWith('session-user', 0, 200);
    expect(deps.getMember).not.toHaveBeenCalled();
    await post({ csrf, channel_id: 'allowed' });
    expect(deps.getMember).toHaveBeenCalledWith('allowed', 'session-user');
});
test('bulk membership reads every page before excluding channels', async () => {
    deps.getMembersPage = jest.fn(async (_user, page) => page === 0
        ? Array.from({ length: 200 }, (_, i) => ({ user_id: 'session-user', channel_id: 'other-' + i }))
        : [{ user_id: 'session-user', channel_id: 'allowed' }]);
    expect((await (await fetch(base)).json()).activeChannels).toEqual([]);
    expect(deps.getMembersPage).toHaveBeenCalledTimes(2);
    expect(deps.getMember).not.toHaveBeenCalled();
});
test.each(['denied', 'wrong-user', 'partial'])('bulk %s response falls back to individual verification', async mode => {
    deps.getMembersPage = jest.fn(async (_user, page) => {
        if (mode === 'wrong-user') return [{ user_id: 'victim', channel_id: 'allowed' }];
        if (mode === 'partial' && page === 0) return Array.from({ length: 200 }, () => ({ user_id: 'session-user', channel_id: 'allowed' }));
        throw { status_code: 403 };
    });
    const data = await (await fetch(base)).json();
    expect(data.activeChannels.map(row => row.id)).toEqual(['allowed']);
    expect(deps.getMember).toHaveBeenCalledTimes(2);
});
test('channel header uses the existing channel response and escapes raw HTML', async () => {
    deps.getChannels.mockResolvedValue([{ id: 'allowed', display_name: 'team-one', type: 'P', last_post_at: Date.now(), header: '<script>x</script> [Epic](https://example.com/epic)' }]);
    const data = await (await fetch(base)).json();
    expect(data.activeChannels[0].headerHtml).toContain('&lt;script&gt;');
    expect(data.activeChannels[0].headerHtml).toContain('href="https://example.com/epic"');
    expect(deps.getChannels).toHaveBeenCalledTimes(1);
});
