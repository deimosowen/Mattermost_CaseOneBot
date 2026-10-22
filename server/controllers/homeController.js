const express = require('express');
const { getVisibleMenuItems } = require('../menuRegistry');
const preferences = require('../../db/models/homePreferences');
const crypto = require('crypto');

const router = express.Router();

router.get('/', async (req, res) => {
    if (!res.locals.isAuthenticated || !res.locals.user) {
        return res.render('login');
    }

    const isAdmin = res.locals.user?.isAdmin || false;
    const allowedMenuKeys = res.locals.user?.allowedMenuKeys || [];
    const availablePages = getVisibleMenuItems('main', allowedMenuKeys, { isAdmin });
    const adminPages = getVisibleMenuItems('admin', allowedMenuKeys, { isAdmin });

    let shortcuts = null;
    let homeBlocks = null;
    let preferencesUnavailable = false;
    if (res.locals.workspaceDesign === 'workspace' && req.user?.mattermostUserId && res.locals.user.isEnabled !== false) {
        try { shortcuts = await preferences.get(req.user.mattermostUserId); }
        catch (_) { preferencesUnavailable = true; }
        try { homeBlocks = await preferences.getLayout(req.user.mattermostUserId); }
        catch (_) { preferencesUnavailable = true; }
    }
    if (req.session && !req.session.dashboardCsrf) req.session.dashboardCsrf = crypto.randomBytes(32).toString('hex');
    res.set('Cache-Control', 'no-store');
    res.render(res.locals.workspaceDesign === 'workspace' ? 'homeWorkspace' : 'home', {
        shortcuts, homeBlocks, preferencesUnavailable, dashboardCsrf: req.session?.dashboardCsrf || '',
        availablePages: availablePages,
        isAdmin: isAdmin || adminPages.length > 0,
        adminPages: adminPages
    });
});

router.get('/PrivacyPolicy', (req, res) => {
    res.redirect('https://github.com/deimosowen/Mattermost_CaseOneBot/blob/main/PrivacyPolicy.md');
});

module.exports = router;
