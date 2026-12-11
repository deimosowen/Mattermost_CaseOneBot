const axios = require('axios');
const { status } = require('./rules');
const enc = encodeURIComponent;
function convert(mr) {
    const person = user => user ? { name: user.name, username: user.username, url: user.web_url } : null;
    return { number: mr.iid, title: mr.title, body: mr.description, url: mr.web_url, sha: mr.sha,
        head: mr.source_branch, base: mr.target_branch, labels: mr.labels || [],
        info: { author: person(mr.author), assignees: (mr.assignees || []).map(person), reviewers: (mr.reviewers || []).map(person),
            createdAt: mr.created_at, updatedAt: mr.updated_at, draft: mr.draft ?? mr.work_in_progress,
            comments: mr.user_notes_count, changes: mr.changes_count, mergeStatus: mr.detailed_merge_status,
            discussionsResolved: mr.blocking_discussions_resolved,
            milestone: mr.milestone ? { title: mr.milestone.title, url: mr.milestone.web_url } : null,
            pipeline: mr.head_pipeline ? { status: mr.head_pipeline.status, url: mr.head_pipeline.web_url } : null },
        mergeable: mr.merge_status === 'can_be_merged', hasConflicts: mr.has_conflicts, state: mr.state };
}
function createGit({ baseUrl, token, projectId, http }) {
    const client = http || axios.create({ baseURL: baseUrl.replace(/\/$/, '') + '/api/v4', headers: { 'PRIVATE-TOKEN': token }, timeout: 30000, maxRedirects: 0 });
    const root = '/projects/' + enc(projectId), mr = id => root + '/merge_requests/' + enc(id);
    const snapshots = new Map();
    function rememberDetails(id, data) {
        const pull = snapshots.get(id);
        if (pull) {
            // Enrich UI metadata from reads already required by the engine.
            // Do not change its SHA, labels or merge eligibility snapshot.
            const info = convert(data).info;
            pull.info = { ...pull.info, ...Object.fromEntries(Object.entries(info).filter(([, value]) => value !== undefined && value !== null)) };
            if (Object.hasOwn(data, 'head_pipeline')) pull.info.pipeline = info.pipeline;
        }
        return data;
    }
    async function pages(url, params = {}) {
        const result = [];
        for (let page = 1; ; page++) {
            const response = await client.get(url, { params: { ...params, page, per_page: 100 } });
            if (!Array.isArray(response.data)) throw new Error('Invalid GitLab list');
            result.push(...response.data);
            const next = response.headers?.['x-next-page'];
            if (next === '' || (next === undefined && response.data.length < 100)) return result;
        }
    }
    return {
        list: async () => {
            const pulls = (await pages(root + '/merge_requests', { state: 'opened', order_by: 'created_at', sort: 'desc' })).map(convert);
            snapshots.clear(); pulls.forEach(pull => snapshots.set(pull.number, pull));
            return pulls;
        },
        get: async id => convert((await client.get(mr(id))).data),
        reviews: async id => {
            const current = rememberDetails(id, (await client.get(mr(id))).data);
            const approvals = (await client.get(mr(id) + '/approvals')).data;
            if (!Array.isArray(approvals.approved_by)) throw new Error('Invalid approvals');
            // Source maps each approved USER's state to review.state and current MR SHA to commit.
            return approvals.approved_by.map(({ user }) => ({ id: user.id, login: user.username, state: user.state, commit: current.sha }));
        },
        reviewers: (id, ids) => client.put(mr(id), { reviewer_ids: ids }),
        commits: async id => (await pages(mr(id) + '/commits')).map(commit => ({ sha: commit.id, date: commit.committed_date, message: commit.message })),
        build: async id => {
            const current = rememberDetails(id, (await client.get(mr(id))).data);
            if (!current.head_pipeline) return { overall: 'pending', statuses: null };
            const statuses = await pages(root + '/repository/commits/' + enc(current.sha) + '/statuses');
            return { overall: status(current.head_pipeline.status), statuses: Object.fromEntries(statuses.map(job => [String(job.id), status(job.status)])) };
        },
        addLabels: (id, labels) => client.put(mr(id), { add_labels: labels.join(',') }),
        removeLabel: (id, label) => client.put(mr(id), { remove_labels: label }),
        comment: (id, body) => client.post(mr(id) + '/notes', { body }),
        approve: id => client.post(mr(id) + '/approve', {}),
        merge: async (id, sha) => (await client.put(mr(id) + '/merge', { sha, should_remove_source_branch: false })).data.state === 'merged',
        changeBase: async (id, base) => convert((await client.put(mr(id), { target_branch: base })).data),
        deleteBranch: async branch => {
            try { await client.delete(root + '/repository/branches/' + enc(branch)); }
            catch (error) { if (!error.response) throw error; } // Original ignores GitLab API errors on deletion.
        }
    };
}
function createJira({ proxyUrl, username, password, http }) {
    // Use the existing Jira proxy envelope while preserving raw REST responses/errors.
    // The higher-level /tasks endpoints do not expose transition names or raw fields.
    if (!http && !proxyUrl) throw new Error('Jira proxy is not configured');
    const proxy = http ? null : axios.create({ baseURL: proxyUrl.replace(/\/$/, ''), auth: { username, password }, timeout: 30000, maxRedirects: 0 });
    const request = (method, path, params, data) => proxy.post('/proxy/jira', {
        path,
        method,
        params,
        data
    });
    const client = http || {
        get: (path, options = {}) => request('GET', path, options.params),
        post: (path, data) => request('POST', path, undefined, data)
    };
    return {
        getIssue: async key => {
            if (!key?.trim()) return null;
            const { data } = await client.get('/issue/' + enc(key), { params: { expand: 'names' } });
            const field = Object.entries(data.names || {}).find(([, name]) => name?.toLowerCase() === 'feature branch')?.[0];
            const feature = data.fields[field];
            return { key: data.key, title: data.fields.summary, status: data.fields.status.name, type: data.fields.issuetype.name,
                parent: data.fields.parent?.key, labels: data.fields.labels || [], featureBranch: Array.isArray(feature) ? feature[0] : feature };
        },
        comments: async key => {
            const result = []; let startAt = 0;
            while (true) {
                const { data } = await client.get('/issue/' + enc(key) + '/comment', { params: { startAt, maxResults: 100 } });
                result.push(...data.comments.map(comment => comment.body)); startAt += data.comments.length;
                if (!data.comments.length || startAt >= data.total) return result;
            }
        },
        comment: (key, body) => client.post('/issue/' + enc(key) + '/comment', { body }),
        transition: async (key, action, comment) => {
            const url = '/issue/' + enc(key) + '/transitions';
            const fail = message => {
                const error = new Error('Jira transition unavailable');
                error.publicMessage = message;
                throw error;
            };
            const same = value => typeof value === 'string' && value.toLowerCase() === action.toLowerCase();
            const { data } = await client.get(url, { params: { expand: 'transitions.fields' } });
            const named = data.transitions.filter(item => same(item.name));
            const matches = named.length ? named : data.transitions.filter(item => same(item.to?.name));
            if (matches.length > 1) fail(`Для «${action}» найдено несколько переходов Jira в ${key}. Уточните workflow.`);
            const transition = matches[0];
            if (!transition) {
                // Retrying a completed close must not execute another workflow action.
                // «Close» (BOXES) и «Closed» ведут в один статус Closed.
                if (/^closed?$/i.test(action) && !comment) {
                    const current = await client.get('/issue/' + enc(key), { params: { fields: 'status' } });
                    if (String(current.data.fields?.status?.name || '').toLowerCase() === 'closed') return;
                }
                fail(`Переход «${action}» недоступен для ${key}`);
            }
            const fields = {};
            for (const [name, field] of Object.entries(transition.fields || {})) {
                if (!field.required || field.hasDefaultValue) continue;
                if (name === 'comment' && comment) continue;
                if (name === 'resolution' && (transition.to?.name?.toLowerCase() === 'closed' || action.toLowerCase() === 'closed')) {
                    // A successful merge is resolved as Fixed; never choose the first enum value.
                    const resolutions = (field.allowedValues || []).filter(value => value.name?.toLowerCase() === 'fixed' && value.id);
                    if (resolutions.length === 1 && (!field.operations || field.operations.includes('set'))) {
                        fields.resolution = { id: resolutions[0].id };
                        continue;
                    }
                    fail(`Для закрытия ${key} требуется доступная резолюция Fixed.`);
                }
                fail(`Для перехода «${transition.name}» в ${key} требуется поле «${field.name || name}».`);
            }
            await client.post(url, { transition: { id: transition.id }, ...(Object.keys(fields).length ? { fields } : {}), ...(comment ? { update: { comment: [{ add: { body: comment } }] } } : {}) });
        }
    };
}
module.exports = { createGit, createJira, convert };
