const express = require('express');
const crypto = require('crypto');
const preferences = require('../../db/models/homePreferences');
const dashboard = require('../../services/homeDashboardService');
const logger = require('../../logger');

function createRouter({ settings = preferences, reviews = dashboard, duties = require('../../services/homeDutyService') } = {}) {
    const router = express.Router();
    router.use((req, res, next) => {
        if (!req.user?.mattermostUserId || !res.locals.isAuthenticated) return res.status(401).json({ error: 'Войдите в систему заново.' });
        if (res.locals.user?.isEnabled === false) return res.status(403).json({ error: 'Доступ отключён.' });
        res.set('Cache-Control', 'no-store');
        next();
    });
    function requireReview(req, res, next) {
        if (!res.locals.workspaceMenu?.some(item => item.key === 'review')) return res.status(403).json({ error: 'Нет доступа к ревью.' });
        next();
    }
    router.get('/api/reviews', requireReview, async (req, res) => {
        try { res.json(await reviews.list(req.user.mattermostUserId)); }
        catch (error) {
            logger.warn(`Dashboard reviews unavailable: ${error.message}`);
            res.status(503).json({ error: 'Не удалось загрузить ревью. Попробуйте обновить список.' });
        }
    });
    router.get('/api/duties', async (req, res) => {
        if (!res.locals.workspaceMenu?.some(item => item.key === 'duty_list')) return res.status(403).json({ error: 'Нет доступа к дежурствам.' });
        try { res.json(await duties.list(req.user.mattermostUserId)); }
        catch (error) { res.status(503).json({ error: 'Не удалось загрузить дежурства. Попробуйте обновить.' }); }
    });
    router.get('/reviews/:id', requireReview, async (req, res) => {
        try {
            const task = /^\d+$/.test(req.params.id) ? await reviews.detail(req.user.mattermostUserId, req.params.id) : null;
            res.status(task ? 200 : 404).render('dashboardReview', { task, error: task ? null : 'Ревью не найдено, завершено или больше недоступно.' });
        } catch (error) {
            logger.warn(`Dashboard review unavailable: ${error.message}`);
            res.status(503).render('dashboardReview', { task: null, error: 'Не удалось проверить доступ к задаче. Попробуйте позже.' });
        }
    });
    router.post('/preferences', async (req, res) => {
        const expected = req.session?.dashboardCsrf;
        const token = req.body.csrf;
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !expected || token.length !== expected.length
            || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
            return res.status(403).json({ error: 'Сессия формы устарела. Обновите страницу.' });
        }
        const keys = req.body.shortcuts;
        const allowed = new Set([...(res.locals.workspaceMenu || []), ...(res.locals.workspaceAdminMenu || [])].map(item => item.key));
        if (req.body.blocks !== undefined) {
            const blocks = req.body.blocks;
            const permitted = new Set(['shortcuts', ...(allowed.has('review') ? ['reviews'] : []), ...(allowed.has('duty_list') ? ['duties'] : [])]);
            if (!Array.isArray(blocks) || blocks.length > 3 || blocks.some(key => !permitted.has(key)) || new Set(blocks).size !== blocks.length)
                return res.status(400).json({ error: 'Выберите разные доступные блоки.' });
            try {
                await settings.saveLayout(req.user.mattermostUserId, blocks);
                return res.json({ success: true });
            } catch (_) { return res.status(503).json({ error: 'Не удалось сохранить блоки. Проверьте выполнение миграций.' }); }
        }
        if (!Array.isArray(keys) || keys.length > 6 || keys.some(key => typeof key !== 'string' || !allowed.has(key))
            || new Set(keys).size !== keys.length) return res.status(400).json({ error: 'Выберите до шести разных доступных разделов.' });
        try {
            await settings.save(req.user.mattermostUserId, keys);
            res.json({ success: true });
        } catch (error) {
            logger.warn(`Dashboard preferences unavailable: ${error.message}`);
            res.status(503).json({ error: 'Не удалось сохранить настройки. Проверьте, что миграции выполнены, и попробуйте снова.' });
        }
    });
    return router;
}
module.exports = createRouter();
module.exports.createRouter = createRouter;
