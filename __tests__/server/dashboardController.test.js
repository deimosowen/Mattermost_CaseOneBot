const express = require('express');
const { createRouter } = require('../../server/controllers/dashboardController');
let server, base, settings, reviews, duties;
const csrf = 'a'.repeat(64);
beforeEach(async () => {
    settings = { save: jest.fn(async () => {}), saveLayout: jest.fn(async () => {}) };
    duties = { list: jest.fn(async () => ({ items: [], partial: false })) };
    reviews = { list: jest.fn(async () => ({ assigned: [], submitted: [] })), detail: jest.fn() };
    const app = express(); app.use(express.json());
    app.use((req, res, next) => {
        req.user = req.headers['x-anonymous'] ? null : { mattermostUserId: 'session-owner' };
        req.session = { dashboardCsrf: csrf };
        res.locals.isAuthenticated = Boolean(req.user);
        res.locals.user = { isEnabled: !req.headers['x-disabled'] };
        res.locals.workspaceMenu = req.headers['x-no-review'] ? [] : [{ key: 'review' }, { key: 'reminders' }];
        res.locals.workspaceAdminMenu = [];
        if (req.headers['x-duty']) res.locals.workspaceMenu.push({ key: 'duty_list' });
        next();
    });
    app.use('/dashboard', createRouter({ settings, reviews, duties }));
    server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    base = `http://127.0.0.1:${server.address().port}/dashboard`;
});
afterEach(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }));
function post(body, headers = {}) {
    return fetch(base + '/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}
test('layout validates permissions, uniqueness, CSRF and session ownership', async () => {
    expect((await post({ csrf, blocks: ['duties'] })).status).toBe(400);
    expect((await post({ csrf, blocks: ['reviews', 'reviews'] })).status).toBe(400);
    expect((await post({ blocks: [] })).status).toBe(403);
    expect((await post({ csrf, blocks: ['reviews', 'shortcuts'], user_id: 'victim' })).status).toBe(200);
    expect(settings.saveLayout).toHaveBeenCalledWith('session-owner', ['reviews', 'shortcuts']);
    expect(settings.save).not.toHaveBeenCalled();
    expect((await post({ csrf, blocks: [] })).status).toBe(200);
});
test('duty endpoint enforces authentication, enabled account and duty permission', async () => {
    for (const [headers, status] of [[{ 'x-anonymous': '1', 'x-duty': '1' }, 401], [{ 'x-disabled': '1', 'x-duty': '1' }, 403], [{}, 403]]) {
        expect((await fetch(base + '/api/duties', { headers })).status).toBe(status);
    }
    expect(duties.list).not.toHaveBeenCalled();
    expect((await fetch(base + '/api/duties', { headers: { 'x-duty': '1' } })).status).toBe(200);
    expect(duties.list).toHaveBeenCalledWith('session-owner');
});
test('saves only for session owner, ignoring supplied user ID', async () => {
    const response = await post({ csrf, shortcuts: ['reminders', 'review'], user_id: 'victim' });
    expect(response.status).toBe(200);
    expect(settings.save).toHaveBeenCalledWith('session-owner', ['reminders', 'review']);
});
test.each([
    [{ shortcuts: [] }, 403], [{ csrf: 'я'.repeat(64), shortcuts: [] }, 403],
    [{ csrf, shortcuts: ['admin_users'] }, 400], [{ csrf, shortcuts: ['review', 'review'] }, 400],
    [{ csrf, shortcuts: 'review' }, 400], [{ csrf, shortcuts: Array(7).fill('review') }, 400]
])('rejects invalid token or unavailable/duplicate shortcuts', async (body, status) => {
    expect((await post(body)).status).toBe(status); expect(settings.save).not.toHaveBeenCalled();
});
test('denies anonymous, disabled and users without review permission', async () => {
    for (const [headers, status] of [[{ 'x-anonymous': '1' }, 401], [{ 'x-disabled': '1' }, 403], [{ 'x-no-review': '1' }, 403]]) {
        expect((await fetch(base + '/api/reviews', { headers })).status).toBe(status);
    }
    expect(reviews.list).not.toHaveBeenCalled();
});
test('unavailable integration returns retryable error and no cached personal data', async () => {
    reviews.list.mockRejectedValue(new Error('offline'));
    const response = await fetch(base + '/api/reviews');
    expect(response.status).toBe(503); expect(response.headers.get('cache-control')).toBe('no-store');
});
