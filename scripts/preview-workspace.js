// Isolated UI preview: no database, OAuth credentials, bot or external API calls.
const express = require('express');
const path = require('path');
const workspace = require('../server/middleware/workspace');
const { menuKeys } = require('../server/menuRegistry');

function createPreviewApp() {
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));
    let shortcuts = null;
    let homeBlocks = null;
    const session = { dashboardCsrf: 'a'.repeat(64) };
    const demoTask = { id: 101, key: 'DEMO-101', status: 'In Review', channel: 'Backend · демо', reviewer: '@demo', createdAt: '2026-09-20 09:00:00', updatedAt: '2026-09-20 10:00:00', assignedToMe: true, submittedByMe: false };
    app.engine('ejs', require('ejs-locals'));
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '../server/views'));
    app.use(express.static(path.join(__dirname, '../public')));
    app.use((req, res, next) => {
        res.locals.isAuthenticated = req.path !== '/login' && req.path !== '/auth/error';
        res.locals.user = res.locals.isAuthenticated ? {
            displayName: 'Демо-пользователь', username: 'demo', email: 'demo@example.test',
            isEnabled: true, isAdmin: false, allowedMenuKeys: menuKeys.filter(key => !key.startsWith('admin_') && key !== 'review_settings')
        } : null;
        res.locals.appVersion = 'preview';
        req.session = session;
        req.user = res.locals.isAuthenticated ? { mattermostUserId: 'preview-user' } : null;
        res.locals.shortcuts = shortcuts;
        res.locals.homeBlocks = homeBlocks;
        res.locals.dashboardCsrf = session.dashboardCsrf;
        next();
    });
    app.use(workspace);
    const mergeRules = require('../services/mergeBot/rules').defaults;
    const mergeTrackingControls = new Map();
    const mergeProjects = [{ id: 1, revision: 1, project_id: 1108, name: 'Back', mode: 'observe', rules: mergeRules, checked_at: new Date().toISOString() }, { id: 2, revision: 1, project_id: 1109, name: 'Front', mode: 'disabled', rules: { ...mergeRules, numberOfSuccessChecks: 2 } }];
    app.use('/merge-bot', (req, res, next) => { res.locals.user.isAdmin = true; next(); }, require('../server/controllers/mergeBotController').createRouter({ allowWrites: () => false, store: {
        projects: async () => mergeProjects,
        pulls: async project => project === 1109 ? [] : [
            { number: 742, title: 'CASEM-94120 · Поддержка новых параметров поиска', head: 'feature/CASEM-94120', base: 'develop', url: 'https://example.com/mr/742', labels: ['Merge after build'], status: 'approval', approved: false, checkedAt: new Date().toISOString(), actions: [{ name: 'reviewers', args: [742, []], state: 'planned' }] },
            { number: 738, title: 'Исправление загрузки документов', head: 'fix/documents', base: 'develop', url: 'https://example.com/mr/738', labels: ['Bug', 'Merge after build'], status: 'checks', approved: true, build: { overall: 'pending', statuses: { a: 'success', b: 'success', c: 'pending' } }, checkedAt: new Date().toISOString(), actions: [] },
            { number: 735, title: 'BOXES-738 · Управление требованиями', head: 'feature/BOXES-738', base: 'develop', url: 'https://example.com/mr/735', labels: ['Merge after build', 'Conflicts'], status: 'conflicts', checkedAt: new Date().toISOString(), actions: [] },
            { number: 729, title: 'Обновление зависимостей', head: 'maintenance/dependencies', base: 'develop', url: 'https://example.com/mr/729', labels: ['Merge without checks'], status: 'ready', checksSkipped: true, checkedAt: new Date().toISOString(), actions: [{ name: 'merge', args: [729, 'example-sha'], state: 'planned' }] }
        ].map(pull => ({ ...pull, info: { author: {name:'Александр Иванов',username:'a.ivanov',url:'https://example.com/a.ivanov'}, createdAt:'2026-10-08T10:00:00Z', updatedAt:'2026-10-10T15:00:00Z', draft:pull.number === 735, comments:3, reviewers:[{username:'reviewer'}] }, ...(mergeTrackingControls.get(project + ':' + pull.number) || { trackingEnabled:true, controlRevision:0 }) })),
        setTracking: async ({ projectId, iid, enabled, revision }) => {
            const key = projectId + ':' + iid, current = mergeTrackingControls.get(key);
            if ((current?.controlRevision || 0) !== revision) throw new Error('stale');
            mergeTrackingControls.set(key, { trackingEnabled:enabled, controlRevision:revision+1 });
        },
        save: async input => {
            if (input.id) Object.assign(mergeProjects.find(p => p.id === Number(input.id)), input, { id: Number(input.id), project_id: Number(input.project_id), revision: Number(input.revision) + 1 });
            else mergeProjects.push({ ...input, id: mergeProjects.length + 1, project_id: Number(input.project_id), revision: 1 });
        }
    } }));
    const demoInviteMemberships = new Set();
    app.use('/invite', require('../server/controllers/inviteController').createRouter({
        getMap: async () => new Map([['demo', ['team-']]]), days: 30,
        getChannels: async () => [{ id: 'invite-demo', header: '**Заголовок канала**\nФича-чат для обсуждения эпика [USE-4617/2024 | Продвинутое управление требованиями по делу](https://jira.parcsis.org/browse/BOXES-738)\nДокументация: https://example.com/docs', display_name: 'team-backend', type: 'P', last_post_at: Date.now() }, { id: 'invite-old', display_name: 'team-archive', type: 'P', last_post_at: 0 }],
        getMember: async (channel, user) => { if (demoInviteMemberships.has(channel)) return { user_id: user }; throw { status_code: 404 }; },
        add: async (_user, channel) => { demoInviteMemberships.add(channel); }
    }));
    app.use('/dashboard', require('../server/controllers/dashboardController').createRouter({
        settings: { save: async (_id, keys) => { shortcuts = keys; }, saveLayout: async (_id, blocks) => { homeBlocks = blocks; } },
        duties: { list: async () => ({ items: [{ channel: 'Backend · демо', currentName: '@colleague', isCurrent: false, nextAt: new Date(Date.now() + 86400000 * 2).toISOString(), hasSchedule: true }], partial: false }) },
        reviews: { list: async () => ({ assigned: [demoTask], submitted: [], partial: false, checkedAt: new Date().toISOString() }),
            detail: async (_id, id) => id === '101' ? { ...demoTask, summary: 'Демонстрационная задача ревью', jiraUnavailable: false } : null }
    }));
    app.get('/', (req, res) => res.render(res.locals.workspaceDesign === 'classic' ? 'home' : 'homeWorkspace', {
        availablePages: res.locals.workspaceMenu, adminPages: [], isAdmin: false
    }));
    app.get('/login', (req, res) => res.render('login'));
    app.get('/auth/error', (req, res) => res.render('authError', { errorMessage: 'Демонстрация ошибки входа', returnUrl: '/' }));
    app.get('/reminders', (req, res) => res.render('reminders', { error: null, channels: req.query.empty ? [] : [{ id: 'demo', name: 'Backend · демо', reminders: [
        { id: 1, channel_id: 'demo', schedule: '0 9 * * 1-5', message: 'Заполните время по задачам', use_working_days: true, user_name: '@demo' },
        { id: 2, channel_id: 'demo', schedule: '0 12 * * 1', message: 'Планирование недели', use_working_days: false, user_name: '@demo' }
    ] }] }));
    app.get('/duty/list', (req, res) => res.render('dutyList', { error: null, duties: [{ channelName: 'Backend · демо', channelId: 'demo', currentDuty: { name: 'Демо-пользователь' }, hasSchedule: false }] }));
    app.get('/duty', (req, res) => res.render('dutySettings', { channel_id: 'demo', channel: { name: 'Backend · демо' }, isAdmin: false,
        scheduleJson: JSON.stringify({ cron_schedule: '0 9 * * 1', use_working_days: false }), tagSettingsJson: '[]', tagSettings: [], currentDutyIndex: 0, isCurrentDutyUnscheduled: false,
        statusBadgeClasses: { 'Текущий': 'bg-primary', 'Активный': 'bg-success', 'Отключен': 'bg-secondary' },
        employees: ['Текущий', 'Активный', 'Отключен'].map((status, id) => ({ id: id + 1, name: ['Алексей Иванов', 'Анна Смирнова', 'Дмитрий Петров'][id], username: 'demo' + id, status, isDisabled: status === 'Отключен', return_date: null, isUnsheduled: false })) }));
    app.post('/duty/schedule', (req, res) => res.json({ cronDescription: 'Каждый понедельник, в 12:00' }));
    app.post('/duty/next-duty-date', (req, res) => res.json({ date: '2026-10-05T09:00:00Z' }));
    app.get('/duty/api/channel-users', (req, res) => res.json({ users: [] }));
    app.get('/forward', (req, res) => res.render('forwardSettings', { error: null, mappings: [], mappingsJson: '[]' }));
    app.get('/teamcity', (req, res) => res.render('teamcitySettings', { notifications: [], status: '', moment: require('moment') }));
    app.get('/profile', (req, res) => res.render('profile', { error: null, success: false, sections: [], reviewChannels: [] }));
    app.get('/feature', (req, res) => res.render('featureForm', { status: req.query.status, user_id: 'preview-user' }));
    app.get('/patch', (req, res) => res.render('patchForm', { status: req.query.status, user_id: 'preview-user', taskData: null }));
    app.get('/patch/api/patch-tasks', (req, res) => res.json({ tasks: [{ value: 'CASEM-101', text: 'CASEM-101 · Демо-патч', key: 'CASEM-101', summary: 'Демо-патч' }] }));
    app.get('/patch/api/task/:key', (req, res) => res.json({ taskId: req.params.key, taskName: 'Демонстрационная задача', fixVersions: [{ name: '75.11' }], description: 'Backend: 75.11.334 Frontend: 75.2.626', comments: [], dependencies: req.params.key === 'CASEM-101' ? [{ key: 'CASEM-102', summary: 'Исправление ошибки' }] : [] }));
    app.get('/jira/api/tasks/search', (req, res) => res.json([{ id: 'CASEM-101', name: 'Демонстрационная фича', backUrl: 'https://gitlab.example.test/team/app/-/merge_requests/101' }]));
    app.get('/feature/api/mr-labels', (req, res) => res.json({ labels: [{ name: 'ready', color: '#2463eb' }] }));
    app.get('/admin', (req, res) => res.render('admin', { adminInfo: { email: 'demo@example.test', mattermostUserId: 'demo', yandexId: 'demo' } }));
    app.get('/admin/api/health', (req, res) => res.json({ gitlab: { status: 'ok', ms: 43 }, jira: { status: 'ok', ms: 82 }, mattermost: { status: 'ok', ms: 27 }, teamcity: { status: 'not_configured' } }));
    app.get('/admin/api/system-info', (req, res) => res.json({ memory: { rss: 100000000 }, uptime: 3600, nodeVersion: 'Demo', platform: 'preview', database: { size: 1024000 } }));
    app.get('/admin/api/log-files', (req, res) => res.json({ dates: ['2026-09-25'] }));
    app.get('/admin/api/latest-log', (req, res) => res.json({ currentDate: '2026-09-25', currentModule: req.query.module || 'app', availableDates: ['2026-09-25'], availableModules: ['app', 'cron'], logFile: 'demo.log', logModified: '12:00', showingLastLines: 1, totalLines: 1, logContent: '[INFO] Демонстрационный лог. Реальные данные не используются.' }));
    app.get('/review', (req, res) => res.render('review', { error: null, availableChannels: [{ id: 'demo', name: 'Backend · демо' }, { id: 'other', name: 'Frontend · демо' }], user_id: 'preview-user' }));
    app.get('/review/api/user-tasks', (req, res) => res.json({ tasks: [{ value: 'CASEM-101', key: 'CASEM-101', text: 'CASEM-101', summary: 'Улучшить страницу ревью' }] }));
    app.get('/review/api/task-details', (req, res) => res.json({ mergeRequestUrls: [{ url: 'https://gitlab.example.test/team/app/-/merge_requests/101', title: 'Улучшить страницу ревью' }] }));
    app.get('/review/api/channel-users', (req, res) => res.json({ users: [{ username: 'reviewer', displayName: 'Демо-ревьювер' }] }));
    app.get('/review/api/channel-settings', (req, res) => res.json({ allow_arch_review: req.query.channel_id === 'demo', arch_review_tag: '@demo-arch' }));
    app.get('/review/api/preview', (req, res) => res.json({ message: `${req.query.taskKey}\n${req.query.messageText || req.query.mergeRequest}\n${req.query.reviewType === 'arch' ? 'IN ARCH-REVIEW · ' + req.query.archReviewTag : 'IN REVIEW'}\n${req.query.reviewer || ''}` }));
    app.post('/review/api/send', (req, res) => res.json({ success: true, message: 'Демо: форма проверена. Сообщение не отправлено, Jira не изменена.' }));
    app.use((req, res) => res.status(404).send('Это изолированный предпросмотр. Доступны /, /login, /auth/error, /reminders. Действия отключены.'));
    return app;
}

if (require.main === module) {
    createPreviewApp().listen(3099, '127.0.0.1', () => console.log('UI preview: http://127.0.0.1:3099 (demo data, no integrations)'));
}
module.exports = { createPreviewApp };
