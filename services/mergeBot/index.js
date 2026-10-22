const crypto = require('crypto');
const MergeEngine = require('./engine');
const { validate } = require('./rules');
const { createGit, createJira } = require('./adapters');
function integrations(project, env = process.env) {
    const required = ['GITLAB_BASE_URL', 'GITLAB_API_TOKEN', 'JIRA_API_URL', 'JIRA_BOT_USERNAME', 'JIRA_BOT_PASSWORD'];
    if (required.some(key => !env[key])) throw new Error('Интеграции автомерджа не настроены');
    return {
        git: createGit({ baseUrl: env.GITLAB_BASE_URL, token: env.GITLAB_API_TOKEN, projectId: project.project_id }),
        jira: createJira({ proxyUrl: env.JIRA_API_URL, username: env.JIRA_BOT_USERNAME, password: env.JIRA_BOT_PASSWORD })
    };
}
function createWorker({ store, adapters = integrations, enabled = () => process.env.MERGE_BOT_ENABLED === 'true', allowWrites = () => process.env.MERGE_BOT_ALLOW_WRITES === 'true', log = () => {} }) {
    const emit = (event, fields = {}, level = 'debug') => { try { log(event, fields, level); } catch (_) { /* Diagnostics must not affect decisions. */ } };
    const failure = error => ({ httpStatus: Number.isInteger(error?.response?.status) ? error.response.status : null, code: ['ECONNABORTED','ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENOTFOUND','ERR_BAD_RESPONSE','ERR_BAD_REQUEST'].includes(error?.code) ? error.code : 'ERROR' });
    const traceAdapters = (deps, context) => Object.fromEntries(Object.entries(deps).map(([service, adapter]) => [service, new Proxy(adapter, {
        get(target, name) {
            const value = target[name];
            if (typeof value !== 'function') return value;
            return async (...args) => {
                const started = Date.now(), fields = { ...context, service, operation: String(name) };
                emit('operation.started', fields, 'trace');
                try {
                    const result = await value.apply(target, args);
                    emit('operation.finished', { ...fields, durationMs: Date.now() - started }, 'trace');
                    return result;
                } catch (error) {
                    emit('operation.failed', { ...fields, durationMs: Date.now() - started, ...failure(error) }, 'error');
                    throw error;
                }
            };
        }
    })]));
    const owner = crypto.randomUUID(); let running = null, timer = null, stopping = false;
    async function tick() {
        if (running || stopping || !enabled()) return running;
        const traceId = crypto.randomUUID();
        running = (async () => {
            if (!await store.acquire(owner, Date.now(), 90000)) return;
            emit('cycle.started', { traceId }, 'trace');
            let lease = true;
            const heartbeat = setInterval(() => { if (lease) store.renew(owner, Date.now(), 90000).then(ok => { if (!ok) lease = false; }).catch(() => { lease = false; }); }, 10000);
            heartbeat.unref?.();
            try {
                for (const project of await store.projects()) {
                    if (stopping || !lease || !enabled()) break;
                    if (project.mode === 'disabled') continue;
                    const seenAt = new Date().toISOString();
                    if (project.checked_at && Date.now() - Date.parse(project.checked_at) < project.rules.intervalSeconds * 1000) continue;
                    const context = { traceId, projectId: project.project_id, mode: project.mode };
                    const started = Date.now();
                    emit('project.started', context, 'info');
                    try {
                        validate(project.rules);
                        if (project.mode === 'active' && !allowWrites()) throw new Error('Запись отключена на сервере');
                        const deps = adapters(project);
                        const open = await traceAdapters(deps, context).git.list(); // Complete list before marking old rows closed.
                        const checkProject = async () => {
                            const current = await store.project(project.id);
                            if (stopping || !lease || !enabled() || !current || current.revision !== project.revision || current.mode !== project.mode) throw new Error('Проверка прервана');
                        };
                        await checkProject();
                        emit('project.discovered', { ...context, count: open.length });
                        // Refresh discovery without destroying the previous completed result.
                        for (const pull of open) await store.discover(project.project_id, pull, seenAt);
                        for (const pull of open) {
                            await checkProject();
                            const tracking = await store.tracking(project.project_id, pull.number);
                            const pullContext = { ...context, iid: pull.number };
                            if (!tracking.enabled) { emit('pull.skipped', { ...pullContext, reason: 'tracking_disabled' }); continue; }
                            emit('pull.started', pullContext);
                            const guard = async () => {
                                await checkProject();
                                const current = await store.tracking(project.project_id, pull.number);
                                if (!current.enabled || current.revision !== tracking.revision) {
                                    const error = new Error('Tracking changed');
                                    error.publicMessage = 'Настройки проверки MR изменились. Текущая проверка остановлена.';
                                    throw error;
                                }
                            };
                            const guarded = Object.fromEntries(Object.entries(traceAdapters(deps, pullContext)).map(([key, adapter]) => [key, new Proxy(adapter, {
                                get(target, name) { const value = target[name]; return typeof value === 'function' ? async (...args) => { await guard(); return value.apply(target,args); } : value; }
                            })]));
                            const engine = new MergeEngine({ ...guarded, rules: project.rules, mode: project.mode,
                                report: (item, state) => store.record(project.project_id, item, state, seenAt),
                                trace: (event, fields) => emit(event, { ...pullContext, ...fields }, event === 'action.error' ? 'error' : event === 'action.rejected' ? 'warn' : 'debug'),
                                beforeWrite: async () => {
                                    await guard();
                                    if (!allowWrites() || !await store.renew(owner, Date.now(), 90000)) {
                                        lease = false;
                                        throw new Error('Автомердж остановлен');
                                    }
                                }
                            });
                            // Keep the full list for dependent-branch maintenance after other MRs merge.
                            const result = await engine.process(pull, open);
                            emit('pull.finished', { ...pullContext, status: result.status, httpStatus: result.httpStatus || null,
                                approved: result.approved, checksSkipped: result.checksSkipped,
                                requiredChecks: project.rules.numberOfSuccessChecks,
                                successfulChecks: result.build?.statuses ? Object.values(result.build.statuses).filter(status => status === 'success').length : null,
                                actions: result.actions.map(({ name, state }) => ({ name, state })) }, ['error','merged_error'].includes(result.status) ? 'error' : result.status === 'merged' ? 'info' : result.status === 'merge_rejected' ? 'warn' : 'debug');
                        }
                        await checkProject();
                        await store.finish(project.project_id, seenAt, null, project.revision);
                        emit('project.finished', { ...context, durationMs: Date.now() - started }, 'info');
                    } catch (error) {
                        emit('project.failed', { ...context, durationMs: Date.now() - started, ...failure(error), reason: !enabled() ? 'feature_disabled' : stopping ? 'stopping' : !lease ? 'lease_lost' : 'check_failed' }, 'error');
                        await store.finish(project.project_id, seenAt, 'Проверка не завершена. Проверьте настройки и доступность интеграций; предыдущие данные сохранены.', project.revision);
                    }
                }
            } finally { clearInterval(heartbeat); await store.release(owner); emit('cycle.finished', { traceId }, 'trace'); }
        })().catch(error => emit('cycle.failed', { traceId, ...failure(error) }, 'error')).finally(() => { running = null; });
        return running;
    }
    return {
        tick,
        async start() { if (timer) return; stopping = false; if (!enabled()) { emit('worker.disabled', {}, 'info'); return; } emit('worker.started', {}, 'info'); await store.seed(); timer = setInterval(tick, 10000); timer.unref?.(); void tick(); },
        async stop() { stopping = true; clearInterval(timer); timer = null; if (running) await running; emit('worker.stopped', {}, 'info'); }
    };
}
let worker;
module.exports = {
    createWorker,
    async start() {
        if (worker) return;
        const store = require('../../db/models/mergeBot').getStore();
        worker = createWorker({ store, log: (event, fields, level) => require('../../logger').child('mergeBot')[level](JSON.stringify({ event, ...fields })) });
        await worker.start();
    },
    async stop() { if (worker) await worker.stop(); worker = null; }
};
