const { getVisibleMenuItems, getMenuKeyForPath } = require('../menuRegistry');

// Presentation preferences never grant access; route authorization remains server-side.
module.exports = function workspace(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim())
        .find(value => value.startsWith('workspace_design='));
    const requested = req.query.design;
    const saved = cookie ? cookie.slice('workspace_design='.length) : '';
    const design = ['classic', 'workspace'].includes(requested) ? requested : saved;
    res.locals.workspaceDesign = design === 'classic' ? 'classic' : 'workspace';
    if (['classic', 'workspace'].includes(requested)) {
        res.cookie('workspace_design', requested, { httpOnly: true, sameSite: 'lax', maxAge: 31536000000 });
    }
    const user = res.locals.user;
    const enabled = res.locals.isAuthenticated && user && user.isEnabled !== false;
    const visible = section => enabled
        ? getVisibleMenuItems(section, user.allowedMenuKeys || [], { isAdmin: user.isAdmin }) : [];
    res.locals.workspaceMenu = visible('main');
    res.locals.workspaceAdminMenu = visible('admin');
    res.locals.workspaceActiveKey = getMenuKeyForPath(req.path);
    res.locals.workspaceHome = req.path === '/';
    const switchUrl = new URL(req.originalUrl, 'http://localhost');
    switchUrl.searchParams.set('design', res.locals.workspaceDesign === 'classic' ? 'workspace' : 'classic');
    res.locals.workspaceSwitchUrl = switchUrl.pathname + switchUrl.search;
    next();
};
