function reviewerMatches(value, identity) {
    const tokens = String(value || '').split(/[\s,;]+/).filter(Boolean).map(token => token.replace(/^@/, '').toLowerCase());
    return tokens.includes(String(identity.id).toLowerCase())
        || Boolean(identity.username && tokens.includes(identity.username.toLowerCase()));
}

function safeUrl(value) {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch (_) { return null; }
}

async function timed(promise, milliseconds = 7000) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Integration timeout')), milliseconds);
        })]);
    } finally { clearTimeout(timer); }
}

function mergeRequestLabel(url, index, total) {
    const match = String(url).match(/\/([^/]+)\/-\/merge_requests\/(\d+)/);
    if (match) return `${match[1]}!${match[2]}`;
    return total > 1 ? `Merge request ${index + 1}` : 'Merge request';
}

function canonicalMergeRequestUrl(value) {
    const match = String(value || '').match(/^(https?:\/\/\S+?\/-\/merge_requests\/\d+)(?=$|[/?#])/i);
    return match ? match[1] : value;
}

function buildMergeRequests(task, links) {
    const urls = [];
    // Основной MR задачи — первым, затем остальные в порядке добавления
    for (const value of [task.merge_request_url, ...(links || []).map(link => link.merge_request_url)]) {
        const url = safeUrl(canonicalMergeRequestUrl(value));
        if (url && !urls.includes(url)) urls.push(url);
    }
    return urls.map((url, index) => ({ url, label: mergeRequestLabel(url, index, urls.length) }));
}

function createService({ getTasks, getUser, getMember, getChannel, getPermalink, fetchTask, jiraHost, getMergeRequests }) {
    async function list(userId) {
        const identity = await timed(getUser(userId));
        if (!identity || identity.id !== userId) throw new Error('Mattermost identity unavailable');
        const all = await getTasks();
        const candidates = all.filter(task => String(task.status).toLowerCase() === 'in review'
            && (task.user_id === userId || reviewerMatches(task.reviewer, identity)));
        const channels = new Map();
        let partial = false;
        const ids = [...new Set(candidates.map(task => task.channel_id).filter(Boolean))];
        // Bound concurrency; membership is checked on every request, never inferred from bot access.
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
            while (cursor < ids.length) {
                const id = ids[cursor++];
                try {
                    const member = await timed(getMember(id, userId));
                    if (!member || member.user_id !== userId) continue;
                    const channel = await timed(getChannel(id));
                    if (channel && !channel.delete_at) channels.set(id, channel.display_name || channel.name || id);
                } catch (error) {
                    const status = error.status_code || error.status || error.response?.status;
                    if (status !== 403 && status !== 404) partial = true;
                }
            }
        }));
        const visibleTasks = candidates.filter(task => channels.has(task.channel_id));
        let linksByTask = new Map();
        if (getMergeRequests && visibleTasks.length) {
            try { linksByTask = await getMergeRequests(visibleTasks.map(task => task.id)); } catch (_) { partial = true; }
        }
        const visible = visibleTasks.map(task => {
            const mergeRequests = buildMergeRequests(task, linksByTask.get(task.id));
            return {
            id: task.id, key: task.task_key, status: task.status,
            channel: channels.get(task.channel_id), reviewer: task.reviewer,
            createdAt: task.created_at, updatedAt: task.updated_at,
            postId: task.post_id, mergeRequestUrl: mergeRequests[0]?.url || null, mergeRequests,
            assignedToMe: reviewerMatches(task.reviewer, identity), submittedByMe: task.user_id === userId,
            href: `/dashboard/reviews/${encodeURIComponent(task.id)}`
            };
        }).sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')) || a.id - b.id);
        return { assigned: visible.filter(task => task.assignedToMe), submitted: visible.filter(task => task.submittedByMe), partial, checkedAt: new Date().toISOString() };
    }

    async function detail(userId, id) {
        const result = await list(userId);
        const visible = [...result.assigned, ...result.submitted].find(task => String(task.id) === String(id));
        if (!visible) return null;
        const [post, jira] = await Promise.allSettled([
            timed(getPermalink(visible.postId)), timed(fetchTask(visible.key))
        ]);
        const jiraBase = safeUrl(jiraHost);
        return { ...visible,
            summary: jira.status === 'fulfilled' ? jira.value?.summary || visible.key : visible.key,
            jiraUnavailable: jira.status === 'rejected' || !jira.value,
            jiraUrl: jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${encodeURIComponent(visible.key)}` : null,
            postUrl: post.status === 'fulfilled' ? safeUrl(post.value) : null
        };
    }
    return { list, detail };
}

let service;
function getService() {
    if (!service) {
        const tasks = require('../db/models/reviewTask');
        const mm = require('../mattermost/utils');
        const { client } = require('../mattermost/client');
        const jira = require('./jiraService');
        service = createService({ getTasks: () => tasks.getReviewTasksByStatus('In Review'),
            getUser: mm.getUser, getMember: (channelId, userId) => client.getChannelMember(channelId, userId),
            getChannel: mm.getChannelById, getPermalink: mm.getPostPermalink,
            fetchTask: key => jira.fetchTask(key), jiraHost: process.env.JIRA_HOST,
            getMergeRequests: ids => tasks.getMergeRequestsForReviewTasks(ids) });
    }
    return service;
}
module.exports = { createService, reviewerMatches, safeUrl,
    list: (...args) => getService().list(...args), detail: (...args) => getService().detail(...args) };
