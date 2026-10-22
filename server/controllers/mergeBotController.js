const express = require('express');
const crypto = require('crypto');
const listView = require('../utils/mergeBotList');
const schedule = require('../utils/mergeBotSchedule');
const { defaults, fromForm, formKeys } = require('../../services/mergeBot/rules');
const labels = {
    paused: 'Проверка выключена', queued: 'Ожидает проверки', checking: 'Проверяется', blocked_label: 'Запрещено лейблом', no_label: 'Нет merge-лейбла',
    conflicts: 'Конфликты', not_mergeable: 'GitLab не разрешает merge', approval: 'Ожидает approve', checks: 'Ожидает проверки',
    ready: 'Готов к влитию', merged: 'Влит', merge_rejected: 'Влитие не подтверждено', error: 'Ошибка', merged_error: 'Влит · ошибка последующих действий'
};
function createRouter({ store, allowWrites = () => process.env.MERGE_BOT_ALLOW_WRITES === 'true', log = require('../../logger').child('mergeBot') } = {}) {
    const router = express.Router();
    const db = () => store || require('../../db/models/mergeBot').getStore();
    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        const user = res.locals.user;
        if (!req.user?.mattermostUserId || !res.locals.isAuthenticated) return res.status(401).send('Войдите в систему');
        if (!user || user.isEnabled === false || !(user.isAdmin || user.allowedMenuKeys?.includes('merge_bot'))) return res.status(403).send('Нет доступа');
        if (user.isAdmin && req.session) req.session.mergeBotCsrf ||= crypto.randomBytes(32).toString('hex');
        res.locals.mergeBotCsrf = req.session?.mergeBotCsrf || '';
        res.locals.mergeBotEnabled = process.env.MERGE_BOT_ENABLED === 'true';
        next();
    });
    router.post('/pulls/:project/:iid/tracking', async (req, res) => {
        if (!res.locals.user.isAdmin) return res.status(403).send('Управление проверками доступно администратору');
        const token = req.body.csrf, expected = req.session?.mergeBotCsrf;
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !expected || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return res.status(403).send('Обновите страницу отслеживания');
        if (!['true', 'false'].includes(req.body.enabled) || !/^\d+$/.test(req.body.revision || '')) return res.status(400).send('Некорректные параметры');
        try {
            const projectId = Number(req.params.project), iid = Number(req.params.iid);
            await db().setTracking({ projectId, iid, enabled: req.body.enabled === 'true', revision: Number(req.body.revision), userId: req.user.mattermostUserId });
            const returnQuery = typeof req.body.returnQuery === 'string' ? Object.fromEntries(new URLSearchParams(req.body.returnQuery)) : {};
            res.redirect(303, listView([], returnQuery, projectId).url({ page: /^\d+$/.test(returnQuery.page || '') ? returnQuery.page : 1 }));
        } catch (_) { res.status(409).send('MR недоступен или настройки уже изменились. Обновите страницу отслеживания.'); }
    });
    router.get('/', async (req, res) => {
        let stage = 'projects';
        try {
            const projects = await db().projects();
            const selected = projects.find(project => String(project.project_id) === req.query.project) || projects[0];
            stage = 'pulls';
            const pulls = selected ? await db().pulls(selected.project_id) : [];
            stage = 'listing';
            const listing = listView(pulls, req.query, selected?.project_id);
            res.render('mergeBot', { projects, selected, pulls: listing.pulls, listing, schedule: schedule(selected, res.locals.mergeBotEnabled, allowWrites()), labels, error: null });
        } catch (error) {
            log.error('tracking.load.failed', { stage, code: error.code || null, errorType: error.name || 'Error' });
            res.status(503).render('mergeBot', { projects: [], selected: null, pulls: [], labels, error: 'Не удалось загрузить отслеживание. Причина записана в журнал сервера.' });
        }
    });
    router.use('/settings', (req, res, next) => {
        if (!res.locals.user.isAdmin) return res.status(403).send('Настройки доступны администратору');
        if (!req.session) return res.status(503).send('Сессия недоступна');
        req.session.mergeBotCsrf ||= crypto.randomBytes(32).toString('hex'); next();
    });
    async function settings(req, res, error = null) {
        const projects = await db().projects();
        res.render('mergeBotSettings', { projects, defaults, formKeys, csrf: req.session.mergeBotCsrf, allowWrites: allowWrites(), error });
    }
    router.get('/settings', async (req, res) => { try { await settings(req, res); } catch (_) { res.status(503).send('Настройки недоступны'); } });
    router.post('/settings', async (req, res) => {
        const token = req.body.csrf;
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.mergeBotCsrf))) return res.status(403).send('Обновите страницу настроек');
        try {
            if (req.body.mode === 'active' && !allowWrites()) throw new Error('Влитие отключено на сервере');
            const rules = fromForm(req.body);
            await db().save({ id: req.body.id, revision: req.body.revision, project_id: req.body.project_id, name: req.body.name, mode: req.body.mode, rules });
            res.redirect(303, '/merge-bot/settings');
        } catch (_) { res.status(400); try { await settings(req, res, 'Не удалось сохранить. Проверьте ID проекта, формат правил, режим и актуальность страницы.'); } catch (_) { res.send('Не удалось сохранить настройки'); } }
    });
    return router;
}
module.exports = createRouter();
module.exports.createRouter = createRouter;
