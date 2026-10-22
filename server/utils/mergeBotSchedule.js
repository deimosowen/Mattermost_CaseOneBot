module.exports = function schedule(project, enabled, allowWrites, now = Date.now()) {
    if (!enabled) return { state: 'disabled', text: 'Не запланирован: отслеживание выключено' };
    if (!project || project.mode === 'disabled') return { state: 'disabled', text: 'Не запланирован: репозиторий выключен' };
    if (project.mode === 'active' && !allowWrites) return { state: 'disabled', text: 'Проверка заблокирована: внешние изменения выключены' };
    const checked = Date.parse(project.checked_at);
    if (!Number.isFinite(checked)) return { state: 'waiting', text: 'Ожидает первого обхода' };
    const nextAt = checked + project.rules.intervalSeconds * 1000;
    return { state: nextAt > now ? 'scheduled' : 'waiting', nextAt, remaining: Math.max(0, nextAt - now), text: 'Плановое время наступило — обновите результаты' };
};
