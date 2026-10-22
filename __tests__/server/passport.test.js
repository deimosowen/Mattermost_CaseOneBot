jest.mock('passport', () => ({ serializeUser: jest.fn(), deserializeUser: jest.fn(), use: jest.fn() }));
jest.mock('passport-yandex', () => ({ Strategy: jest.fn(function (options, verify) { this.verify = verify; }) }));
jest.mock('../../config', () => ({ YANDEX_CLIENT_ID: 'test', YANDEX_CLIENT_SECRET: 'test', HOST: 'http://localhost', ALLOWED_EMAIL_DOMAINS: ['pravo.tech'] }));
jest.mock('../../mattermost/utils', () => ({ getUserByEmail: jest.fn() }));
jest.mock('../../logger', () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }));
const passport = require('passport');
const { getUserByEmail } = require('../../mattermost/utils');
require('../../server/middleware/passport');
const verify = passport.use.mock.calls[0][0].verify;
const serialize = passport.serializeUser.mock.calls[0][0];
const deserialize = passport.deserializeUser.mock.calls[0][0];
const profile = { id: 'yandex-user', emails: [{ value: 'user@pravo.tech' }] };
beforeEach(() => getUserByEmail.mockReset());
test.each([null, {}, { id: null }])('refuses login without Mattermost ID (%j)', async user => {
    getUserByEmail.mockResolvedValue(user);
    const done = jest.fn();
    await verify('access', 'refresh', profile, done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith(expect.any(Error), null);
});
test('refuses login on lookup failure with a safe retry message', async () => {
    getUserByEmail.mockRejectedValue(new Error('private upstream detail'));
    const done = jest.fn();
    await verify('access', 'refresh', profile, done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done.mock.calls[0][0].message).toContain('Попробуйте войти позже');
    expect(done.mock.calls[0][0].message).not.toContain('private');
});
test('allows a matched account and preserves its ID in the session', async () => {
    getUserByEmail.mockResolvedValue({ id: 'mattermost-user' });
    const done = jest.fn(), saved = jest.fn(), restored = jest.fn();
    await verify('access', 'refresh', profile, done);
    expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ mattermostUserId: 'mattermost-user' }));
    serialize(done.mock.calls[0][1], saved);
    deserialize(saved.mock.calls[0][1], restored);
    expect(restored).toHaveBeenCalledWith(null, expect.objectContaining({ mattermostUserId: 'mattermost-user' }));
});
test('rejects serialization and invalidates old sessions without a Mattermost ID', () => {
    const save = jest.fn(), restore = jest.fn();
    serialize({ id: 'yandex-user', mattermostUserId: null }, save);
    expect(save).toHaveBeenCalledWith(expect.any(Error));
    deserialize({ id: 'yandex-user', mattermostUserId: null }, restore);
    expect(restore).toHaveBeenCalledWith(null, false);
});
