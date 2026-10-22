const express = require('express');
const crypto = require('crypto');
const renderChannelHeader = require('../utils/channelHeader');

function defaultDependencies() {
    const mm = require('../../mattermost/utils');
    return {
        getMap: () => require('../../db/models/inviteChannels').getInviteChannelsMap(),
        getChannels: () => mm.getMyChannels(),
        getMember: (channel, user) => require('../../mattermost/client').client.getChannelMember(channel, user),
        getMembersPage: (user, page, perPage) => require('../../mattermost/client').client.getAllChannelsMembers(user, page, perPage),
        add: (user, channel) => mm.addToChannel(user, channel),
        days: require('../../config').INVITE_DAYS_THRESHOLD || 30
    };
}
function createRouter(dependencies) {
    const router = express.Router();
    const deps = () => dependencies || defaultDependencies();
    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!req.user?.mattermostUserId || !res.locals.isAuthenticated) return res.status(401).send('Войдите в систему.');
        const user = res.locals.user;
        if (!user || user.isEnabled === false || !(user.isAdmin || user.allowedMenuKeys?.includes('invite'))) return res.status(403).send('Нет доступа к разделу приглашений.');
        if (!req.session) return res.status(503).send('Сессия недоступна. Войдите заново.');
        if (!req.session.inviteCsrf) req.session.inviteCsrf = crypto.randomBytes(32).toString('hex');
        next();
    });
    function render(req, res, values = {}) {
        res.render('inviteToChannel', { activeChannels: [], inactiveChannels: [], daysThreshold: deps().days || 30,
            configured: true, error: null, partial: false, notice: null, csrf: req.session.inviteCsrf, ...values });
    }
    async function candidates() {
        const map = await deps().getMap();
        const prefixes = [...new Set([...map.values()].flat())].filter(prefix => typeof prefix === 'string' && prefix.trim());
        if (!prefixes.length) return { configured: false, channels: [] };
        const channels = await deps().getChannels();
        return { configured: true, channels: channels.filter(channel => channel.type === 'P' && !channel.delete_at
            && prefixes.some(prefix => String(channel.display_name || '').startsWith(prefix))) };
    }
    async function membership(channel, user) {
        try {
            const member = await deps().getMember(channel, user);
            if (!member || member.user_id !== user) throw new Error('Membership unavailable');
            return true;
        } catch (error) {
            if ((error.status_code || error.status || error.response?.status) === 404) return false;
            throw error;
        }
    }
    async function memberChannels(user) {
        if (!deps().getMembersPage) return null;
        const ids = new Set();
        // Never use an incomplete response to infer that a user is absent.
        try {
            for (let page = 0; page < 100; page++) {
                const rows = await deps().getMembersPage(user, page, 200);
                if (!Array.isArray(rows) || rows.some(row => row.user_id !== user || !row.channel_id)) return null;
                rows.forEach(row => ids.add(row.channel_id));
                if (rows.length < 200) return ids;
            }
        } catch (_) { /* Older servers or restricted bot permissions: use per-channel checks. */ }
        return null;
    }
    router.get('/', async (req, res) => {
        try {
            const result = await candidates();
            const joined = result.channels.length ? await memberChannels(req.user.mattermostUserId) : null;
            const activeChannels = [], inactiveChannels = [];
            const threshold = Date.now() - (deps().days || 30) * 86400000;
            let partial = false, cursor = 0;
            await Promise.all(Array.from({ length: Math.min(4, result.channels.length) }, async () => {
                while (cursor < result.channels.length) {
                    const channel = result.channels[cursor++];
                    try {
                        if (joined ? joined.has(channel.id) : await membership(channel.id, req.user.mattermostUserId)) continue;
                        const lastPost = Number(channel.last_post_at) || 0;
                        (lastPost > threshold ? activeChannels : inactiveChannels).push({ id: channel.id, display_name: channel.display_name,
                            headerHtml: renderChannelHeader(channel.header),
                            last_post_at: lastPost > 0 ? new Date(lastPost).toISOString() : null });
                    } catch (_) { partial = true; }
                }
            }));
            for (const list of [activeChannels, inactiveChannels]) list.sort((a, b) => a.display_name.localeCompare(b.display_name, 'ru'));
            const notice = req.session.inviteNotice || null; delete req.session.inviteNotice;
            render(req, res, { activeChannels, inactiveChannels, configured: result.configured, partial, notice });
        } catch (_) { res.status(503); render(req, res, { error: 'Не удалось загрузить каналы. Попробуйте ещё раз.' }); }
    });
    router.post('/', async (req, res) => {
        const token = req.body.csrf;
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.inviteCsrf))) {
            res.status(403); return render(req, res, { error: 'Сессия формы устарела. Обновите список каналов.' });
        }
        try {
            const result = await candidates();
            const channel = result.channels.find(channel => channel.id === req.body.channel_id);
            if (!channel) { res.status(403); return render(req, res, { error: 'Канал больше недоступен для вступления. Обновите список.' }); }
            const user = req.user.mattermostUserId;
            if (await membership(channel.id, user)) req.session.inviteNotice = 'Вы уже состоите в канале «' + channel.display_name + '».';
            else {
                await deps().add(user, channel.id);
                req.session.inviteNotice = 'Вы вступили в канал «' + channel.display_name + '».';
            }
            res.redirect(303, '/invite');
        } catch (_) { res.status(503); render(req, res, { error: 'Не удалось подтвердить вступление. Обновите список перед повторной попыткой.' }); }
    });
    return router;
}
module.exports = createRouter();
module.exports.createRouter = createRouter;
