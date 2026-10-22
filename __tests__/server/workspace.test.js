const path = require('path');
const express = require('express');
const workspace = require('../../server/middleware/workspace');
const { menuKeys } = require('../../server/menuRegistry');

function context({ user = { displayName: 'Пользователь', username: 'user', allowedMenuKeys: ['review', 'reminders'], isEnabled: true }, pathname = '/', query = {}, cookie = '' } = {}) {
    const req = { path: pathname, originalUrl: pathname + '?channel_id=channel-1', query, headers: { cookie } };
    const res = { locals: { user, isAuthenticated: Boolean(user), appVersion: 'test' }, cookie: jest.fn() };
    const next = jest.fn();
    workspace(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    return res;
}

function render(view, locals) {
    const app = express();
    app.engine('ejs', require('ejs-locals'));
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '../../server/views'));
    return new Promise((resolve, reject) => app.render(view, locals, (error, html) => error ? reject(error) : resolve(html)));
}

describe('Workspace permissions and template integration', () => {
    test('MR context renders zero counts, escaped people, dates and safe pipeline links', async () => {
        const { locals } = context({ pathname:'/merge-bot', user:{isAdmin:true,isEnabled:true,allowedMenuKeys:['merge_bot']} });
        const selected = {id:1,project_id:1108,name:'Back',mode:'observe',rules:require('../../services/mergeBot/rules').defaults};
        const pull = {number:1,title:'Task',head:'feature',base:'develop',labels:[],status:'ready',sha:'abcdef123456',info:{author:{name:'<Anna>',username:'ann',url:'javascript:alert(1)'},draft:true,comments:0,changes:'1000+',createdAt:'2026-01-01T00:00:00Z',updatedAt:'invalid',reviewers:[{username:'bob'}],discussionsResolved:false,pipeline:{status:'failed',url:'javascript:alert(1)'}}};
        const html = await render('mergeBot',{...locals,projects:[selected],selected,pulls:[pull],labels:{ready:'Готов'},error:null});
        for(const text of ['&lt;Anna&gt;','Черновик','1000+','abcdef12','@bob','Есть незакрытые блокирующие обсуждения']) expect(html).toContain(text);
        expect(html).not.toContain('href="javascript:');
        expect(html).not.toContain('Invalid Date');
    });
    test('merge pagination renders only the selected page and retains filters in links', async () => {
        const { locals } = context({ pathname:'/merge-bot', user:{isAdmin:true,isEnabled:true,allowedMenuKeys:['merge_bot']} });
        const selected = {id:1,project_id:1108,name:'Back',mode:'observe',rules:require('../../services/mergeBot/rules').defaults};
        const all = Array.from({length:235},(_,i)=>({number:i+1,title:'Task',head:'feature',base:'develop',labels:[],status:'ready'}));
        const listing = require('../../server/utils/mergeBotList')(all,{page:'2',q:'Task'},1108);
        const html = await render('mergeBot',{...locals,projects:[selected],selected,pulls:listing.pulls,listing,labels:{ready:'Готов'},error:null});
        expect((html.match(/data-merge-row/g)||[])).toHaveLength(20);
        expect(html).toContain('Страница 2 из 12');
        expect(html).toContain('q=Task');
        expect(html).toContain('page=3');
        expect(html).toContain('name="returnQuery"');
        const empty = require('../../server/utils/mergeBotList')(all,{q:'missing'},1108);
        const emptyHtml = await render('mergeBot',{...locals,projects:[selected],selected,pulls:empty.pulls,listing:empty,labels:{},error:null});
        expect(emptyHtml).toContain('Нет MR по выбранным условиям');
        expect(emptyHtml).toContain('name="q"');
    });
    test.each(['workspace', 'classic'])('merge tracking and settings render escaped data in %s', async design => {
        const { locals } = context({ pathname: '/merge-bot', query: { design }, user: { isAdmin:true, isEnabled:true, allowedMenuKeys:['merge_bot'] } });
        const defaults = require('../../services/mergeBot/rules').defaults;
        const selected = {id:1,project_id:1108,name:'Back',mode:'observe',rules:defaults};
        const html = await render('mergeBot', {...locals,projects:[selected],selected,pulls:[{number:1,title:'<script>bad</script>',url:'javascript:alert(1)',head:'<head>',base:'develop',labels:['<label>'],status:'ready',actions:[]}],labels:{ready:'Готов'},error:null});
        expect(html).toContain('&lt;script&gt;'); expect(html).not.toContain('href="javascript:'); expect(html).toContain('name="q"');
        const settings = await render('mergeBotSettings', {...locals,projects:[selected],defaults,csrf:'c'.repeat(64),allowWrites:false,error:null});
        expect(settings).toContain('name="csrf"'); expect(settings).toContain('name="rules"'); expect(settings).toContain('action="/merge-bot/settings"');
    });
    test.each(['workspace', 'classic'])('patch form retains prefilled values, dependencies and submission in %s', async design => {
        const { locals } = context({ pathname: '/patch', query: { design } });
        const html = await render('patchForm', { ...locals, status: 'error', taskData: { backVersion: '75.1.2', frontVersion: '75.2.3', dependencies: [{ key: 'CASEM-2', summary: '<fix>' }] } });
        expect(html).toContain('action="/patch/create" method="post" id="patchForm"');
        for (const name of ['taskId', 'backVersion', 'frontVersion', 'buildMessageLink', 'comment']) expect(html).toContain('name="' + name + '"');
        expect(html).toContain('name="subtasks[]"');
        expect(html).toContain('value="75.1.2" required');
        expect(html).toContain('value="75.2.3" required');
        expect(html).toContain('value="CASEM-2"');
        expect(html).toContain('&lt;fix&gt;');
        for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('vm').Script)(match[1]);
    });
    test('reminder list retains working-day toggles, delete identifiers and multiline creation', async () => {
        const { locals } = context({ pathname: '/reminders' });
        const html = await render('reminders', { ...locals, error: null, channels: [{ name: 'Team', reminders: [{ id: 42, channel_id: 'channel', schedule: '0 9 * * 1-5', message: '<message>', use_working_days: true, user_name: 'User' }] }] });
        expect(html).toContain('id="workingDays-42"');
        expect(html).toContain('data-channel-id="channel"');
        expect(html).toContain('id="reminderCreate" >');
        expect(html).toContain('<textarea class="form-control" id="message" name="message"');
        expect(html).toContain('&lt;message&gt;');
        expect(html).toContain('schedulePreset');
    });
    test('admin overview retains diagnostics and shows only allowed administration links', async () => {
        const { locals } = context({ pathname: '/admin', user: { displayName: 'Admin', isEnabled: true, allowedMenuKeys: ['admin_panel', 'admin_users'] } });
        const html = await render('admin', { ...locals, adminInfo: { email: '<email>', mattermostUserId: 'test' } });
        expect(html).toContain('href="/admin/users"');
        expect(html).not.toContain('href="/admin/invite-channels"');
        for (const id of ['health-gitlab', 'health-jira', 'health-teamcity', 'health-mattermost', 'systemInfo', 'latestLogContainer', 'logDateSelect', 'logModuleSelect', 'refreshLog', 'refreshSystemInfo']) expect(html).toContain('id="' + id + '"');
        expect(html).toContain('&lt;email&gt;');
    });
    test('invite renders session-protected forms without a supplied user identity', async () => {
        const { locals } = context({ pathname: '/invite' });
        const html = await render('inviteToChannel', { ...locals, activeChannels: [{ id: 'channel', display_name: '<Team>' }], inactiveChannels: [], daysThreshold: 30,
            configured: true, error: null, partial: false, notice: null, csrf: 'b'.repeat(64) });
        expect(html).toContain('action="/invite" method="post"');
        expect(html).toContain('name="csrf"');
        expect(html).not.toContain('name="user_id"');
        expect(html).toContain('&lt;Team&gt;');
    });
    test.each(['workspace', 'classic'])('feature form keeps submission fields and scripts in %s', async design => {
        const { locals } = context({ pathname: '/feature', query: { design } });
        const html = await render('featureForm', { ...locals, status: 'error', user_id: 'user' });
        expect(html).toContain('action="/feature/ready" method="post" id="featureForm"');
        for (const name of ['taskId', 'taskName', 'backPullRequestUrl', 'frontPullRequestUrl', 'aqaPullRequestUrl', 'mergeTaskId', 'description']) {
            expect(html.match(new RegExp('name="' + name + '"', 'g'))).toHaveLength(1);
        }
        expect(html).toContain('maxItems: 3');
        expect(html).toContain('Произошла ошибка при отправке данных.');
        for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('vm').Script)(match[1]);
    });
    test.each([false, true])('duty settings preserves participant actions and admin restriction: %s', async isAdmin => {
        const { locals } = context({ pathname: '/duty' });
        const html = await render('dutySettings', { ...locals, channel_id: 'demo', channel: { name: 'Team' }, isAdmin,
            scheduleJson: 'null', tagSettingsJson: '[]', tagSettings: [], currentDutyIndex: 0, isCurrentDutyUnscheduled: false,
            statusBadgeClasses: { 'Текущий': 'bg-primary', 'Активный': 'bg-success', 'Отключен': 'bg-secondary' },
            employees: ['Текущий', 'Активный', 'Отключен'].map((status, id) => ({ id, name: 'Person ' + id, username: 'user' + id, status })) });
        for (const action of ['change-next', 'update-status', 'add-user']) expect(html).toContain('action="/duty/' + action + '" method="post"');
        expect(html.includes('name="force" value="true"')).toBe(isAdmin);
        for (const id of ['sortableTableBody', 'cronDescription', 'tagSettingsList', 'tagSettingForm', 'disableUntilDateModal', 'addUserModal']) expect(html).toContain('id="' + id + '"');
        expect(html).toContain('Отключить');
        expect(html).toContain('Включить');
        expect(html).toContain('Сдвинуть');
        for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('vm').Script)(match[1]);
    });
    test.each(['workspace', 'classic'])('duty list keeps settings and delete actions in %s', async design => {
        const { locals } = context({ pathname: '/duty/list', query: { design } });
        const html = await render('dutyList', { ...locals, error: null, duties: [
            { channelId: 'a&b', channelName: '<Team>', currentDuty: { name: '<Person>', username: 'person' }, hasSchedule: true, scheduleDescription: 'Каждый понедельник' },
            { channelId: 'second', channelName: 'Other', currentDuty: null, hasSchedule: false }
        ] });
        expect(html).toContain('/duty?channel_id=a%26b');
        expect(html.match(/action="\/duty\/delete-duty" method="post"/g)).toHaveLength(2);
        expect(html).toContain('name="channel_id" value="a&amp;b"');
        expect(html).toContain('return confirm(');
        expect(html).toContain('&lt;Team&gt;');
        expect(html).toContain('&lt;Person&gt;');
        expect(html).toContain('data-missing-person="true" data-missing-schedule="true"');
        expect(html).toContain('Каждый понедельник');
    });
    test('duty load failure is not presented as an empty schedule', async () => {
        const { locals } = context();
        const html = await render('dutyList', { ...locals, error: 'Unavailable', duties: [] });
        expect(html).toContain('Unavailable');
        expect(html).not.toContain('Пока нет дежурств');
        expect(html).not.toContain('data-duty-tools');
    });
    test.each(['workspace', 'classic'])('review form retains architecture and optional reviewers in %s', async design => {
        const { locals } = context({ pathname: '/review', query: { design } });
        const html = await render('review', { ...locals, error: null, availableChannels: [{ id: 'channel', name: 'Team' }], user_id: 'user' });
        expect(html).toContain('id="reviewTypeArch" value="arch"');
        expect(html).toContain('id="reviewers" name="reviewers"');
        expect(html).not.toContain('assignmentMode');
        for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('vm').Script)(match[1]);
    });
    test('only permitted navigation and home actions are rendered', async () => {
        const res = context();
        const html = await render('homeWorkspace', res.locals);
        expect(html).toContain('href="/review"');
        expect(html).toContain('href="/reminders"');
        expect(html).not.toContain('href="/admin');
        expect(html).not.toContain('href="/duty/list"');
        expect(html).toContain('action="/auth/logout" method="post"');
        expect(html).toContain('workspace-sidebar');
        expect(html.match(/<!DOCTYPE html>/g)).toHaveLength(1);
    });

    test.each([null, { isEnabled: false, isAdmin: true, allowedMenuKeys: menuKeys }])('anonymous/disabled users have no tools', user => {
        const { locals } = context({ user });
        expect(locals.workspaceMenu).toEqual([]);
        expect(locals.workspaceAdminMenu).toEqual([]);
    });

    test('admin navigation includes all registered destinations', async () => {
        const res = context({ user: { displayName: 'Admin', isEnabled: true, isAdmin: true, allowedMenuKeys: [] } });
        expect([...res.locals.workspaceMenu, ...res.locals.workspaceAdminMenu]).toHaveLength(menuKeys.length);
        const html = await render('homeWorkspace', res.locals);
        for (const item of [...res.locals.workspaceMenu, ...res.locals.workspaceAdminMenu]) expect(html).toContain(`href="${item.url}"`);
    });

    test('nested review settings highlight their own permission', () => {
        expect(context({ pathname: '/review/settings' }).locals.workspaceActiveKey).toBe('review_settings');
        expect(context({ pathname: '/dashboard/reviews/12' }).locals.workspaceActiveKey).toBe('review');
    });

    test('saved shortcuts respect order and current permissions; empty selection stays empty', async () => {
        const { locals } = context();
        const html = await render('homeWorkspace', { ...locals, shortcuts: ['reminders', 'admin_users', 'review'] });
        const shortcutLinks = [...html.matchAll(/class="workspace-shortcut" href="([^"]+)"/g)].map(match => match[1]);
        expect(shortcutLinks).toEqual(['/reminders', '/review']);
        const empty = await render('homeWorkspace', { ...locals, shortcuts: [] });
        expect(empty).not.toContain('class="workspace-shortcut"');
    });

    test('design switch retains resource parameters, validates choice and persists preference', () => {
        const res = context({ pathname: '/duty/settings', query: { design: 'classic' } });
        expect(res.locals.workspaceSwitchUrl).toBe('/duty/settings?channel_id=channel-1&design=workspace');
        expect(res.cookie).toHaveBeenCalledWith('workspace_design', 'classic', expect.objectContaining({ httpOnly: true, sameSite: 'lax' }));
        expect(context({ cookie: 'other=1; workspace_design=classic' }).locals.workspaceDesign).toBe('classic');
        expect(context({ query: { design: '../../secret' } }).locals.workspaceDesign).toBe('workspace');
    });

    test.each(['workspace', 'classic'])('login and error keep OAuth links in %s design', async design => {
        const { locals } = context({ user: null, query: { design } });
        const html = await render('login', locals);
        expect(html).toContain('href="/auth/yandex"');
        expect(html).not.toContain('workspace-sidebar');
        const error = await render('authError', { ...locals, errorMessage: '<script>bad</script>', returnUrl: '/' });
        expect(error).toContain('href="/auth/yandex"');
        expect(error).not.toContain('<script>bad</script>');
    });

    test.each(['workspace', 'classic'])('existing reminder form renders through %s layout', async design => {
        const { locals } = context({ query: { design } });
        const html = await render('reminders', { ...locals, error: null, channels: [] });
        expect(html).toContain('name="channel_id"');
        expect(html).toContain('name="schedule"');
        expect(html).toContain("fetch('/reminders/api/reminders'");
        expect(html).toContain(design === 'classic' ? 'id="themeSwitch"' : 'data-theme-toggle');
    });
});
