const parser = require('cron-parser');

async function timed(promise) {
    let timer;
    try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Duty timeout')), 7000); })]); }
    finally { clearTimeout(timer); }
}

// Read-only projection of the existing rotation, never call the mutating duty service.
async function forecast({ users, current, queue, schedule, userId, now, isHoliday }) {
    if (!schedule?.cron_schedule || !current || !users.some(user => user.user_id === userId)) return null;
    const ordered = [...users].sort((a, b) => a.order_number - b.order_number);
    const pending = [...queue];
    let active = { ...current };
    const interval = parser.parseExpression(schedule.cron_schedule, { currentDate: now, tz: 'UTC' });
    const holidays = new Map();
    const deadline = Date.now() + 6000;
    for (let step = 0; step < 366; step++) {
        if (Date.now() > deadline) throw new Error('Forecast timeout');
        const date = interval.next().toDate();
        if (date - now > 366 * 86400000) break;
        const day = date.toISOString().slice(0, 10);
        if (schedule.use_working_days) {
            if (!holidays.has(day)) holidays.set(day, await timed(isHoliday(date)));
            if (holidays.get(day)) continue;
        }
        const eligible = new Set(ordered.filter(user => ![true, 1, '1', 'true'].includes(user.is_disabled)
            || (user.return_date && user.return_date <= day)).map(user => user.user_id));
        const queued = pending.findIndex(user => eligible.has(user.user_id));
        if (queued !== -1) active = { user_id: pending.splice(queued, 1)[0].user_id, duty_type: 'unscheduled' };
        else {
            const index = ordered.findIndex(user => user.user_id === active.user_id);
            if (index === -1) return null;
            const increment = active.duty_type === 'unscheduled' ? 2 : 1;
            let next;
            for (let offset = 0; offset < ordered.length; offset++) {
                const candidate = ordered[(index + increment + offset) % ordered.length];
                if (eligible.has(candidate.user_id)) { next = candidate; break; }
            }
            if (!next) return null;
            active = { user_id: next.user_id, duty_type: 'regular' };
        }
        if (active.user_id === userId) return date.toISOString();
    }
    return null;
}

function createService({ getChannels, getMember, getChannel, getUsers, getCurrent, getQueue, getSchedule, getUser, isHoliday, now = () => new Date() }) {
    return { async list(userId) {
        const identity = await timed(getUser(userId));
        if (!identity || identity.id !== userId) throw new Error('Mattermost identity unavailable');
        // Legacy duty rows store @username in user_id; newer rows may store the real ID.
        const username = identity.username?.toLowerCase();
        const normalize = value => {
            const key = String(value || '').trim();
            if (key === userId || (username && [username, '@' + username].includes(key.toLowerCase()))) return userId;
            return key.startsWith('@') ? key.toLowerCase() : key;
        };
        const normalizeRow = row => row ? { ...row, user_id: normalize(row.user_id || row.user_name) } : null;
        const channels = await getChannels();
        const items = []; let partial = false, cursor = 0;
        await Promise.all(Array.from({ length: Math.min(4, channels.length) }, async () => {
            while (cursor < channels.length) {
                const { channel_id: id } = channels[cursor++];
                try {
                    const member = await timed(getMember(id, userId));
                    if (member?.user_id !== userId) continue;
                    const channel = await timed(getChannel(id));
                    if (!channel || channel.delete_at) continue;
                    const [rawUsers, rawCurrent, rawQueue, schedule] = await Promise.all([getUsers(id), getCurrent(id), getQueue(id), getSchedule(id)]);
                    const users = rawUsers.map(normalizeRow), current = normalizeRow(rawCurrent), queue = rawQueue.map(normalizeRow);
                    if (!users.some(user => user.user_id === userId) && current?.user_id !== userId && !queue.some(user => user.user_id === userId)) continue;
                    let currentName = 'Не назначен', nextAt = null, forecastUnavailable = false;
                    if (current) {
                        try {
                            if (String(rawCurrent.user_id).startsWith('@')) currentName = rawCurrent.user_id;
                            else { const person = current.user_id === userId ? identity : await timed(getUser(current.user_id)); currentName = person?.username ? '@' + person.username : 'Участник'; }
                        }
                        catch (_) { currentName = 'Не удалось загрузить имя'; partial = true; }
                    }
                    try { nextAt = await forecast({ users, current, queue, schedule, userId, now: now(), isHoliday }); }
                    catch (_) { forecastUnavailable = true; partial = true; }
                    items.push({ channel: channel.display_name || channel.name, currentName, isCurrent: current?.user_id === userId,
                        nextAt, forecastUnavailable, hasSchedule: Boolean(schedule?.cron_schedule), href: '/duty/list' });
                } catch (error) {
                    const status = error.status_code || error.status || error.response?.status;
                    if (status !== 403 && status !== 404) partial = true;
                }
            }
        }));
        items.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || (a.nextAt || 'z').localeCompare(b.nextAt || 'z'));
        return { items, partial };
    } };
}
module.exports = { createService, forecast, list: userId => {
    const db = require('../db/models/duty');
    const { client } = require('../mattermost/client');
    const mm = require('../mattermost/utils');
    return createService({ getChannels: async () => {
        const [current, schedules] = await Promise.all([db.getAllChannelsWithCurrentDuty(), db.getDutySchedules()]);
        return [...new Set([...current, ...schedules].map(row => row.channel_id))].map(channel_id => ({ channel_id }));
    },
        getMember: (id, user) => client.getChannelMember(id, user), getChannel: mm.getChannelById,
        getUsers: db.getDutyUsers, getCurrent: db.getCurrentDuty, getQueue: db.getUnscheduledList,
        getSchedule: db.getDutySchedule, getUser: mm.getUser,
        isHoliday: date => require('./dayOffService').isHoliday(date)
    }).list(userId);
} };
