(function () {
function escapeAdminText(value) { const span = document.createElement('span'); span.textContent = value; return span.innerHTML; }
async function adminJson(response) {
    if (response.redirected || response.status === 401) throw new Error('Сессия истекла. Обновите страницу и войдите заново.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить данные. Попробуйте обновить.');
    return data;
}

            let currentDate = '';
            let currentModule = 'app';



            function setHealth(id, status, ms, message) {
                const dot = document.getElementById(`health-${id}-dot`);
                const label = document.getElementById(`health-${id}`);
                const msEl = document.getElementById(`health-${id}-ms`);
                if (status === 'ok') {
                    dot.className = 'health-dot ok';
                    label.textContent = 'Доступен';
                    label.className = 'fw-bold text-success';
                    msEl.textContent = `${ms}ms`;
                } else if (status === 'not_configured') {
                    dot.className = 'health-dot off';
                    label.textContent = 'Не настроен';
                    label.className = 'fw-bold text-muted';
                    msEl.textContent = '';
                } else {
                    dot.className = 'health-dot err';
                    label.textContent = 'Ошибка';
                    label.className = 'fw-bold text-danger';
                    msEl.textContent = message || '';
                }
            }

            async function loadHealth() {
                const button = document.getElementById('refreshHealth');
                if (button.disabled) return;
                button.disabled = true;
                document.getElementById('currentTime').textContent = 'Проверяем доступность…';
                try {
                    const r = await fetch('/admin/api/health');
                    const data = await adminJson(r);
                    for (const k of ['gitlab', 'jira', 'teamcity', 'mattermost']) {
                        const v = data[k] || { status: 'error', message: 'Нет данных' };
                        setHealth(k, v.status, v.ms, v.message);
                    }
                    document.getElementById('currentTime').textContent = 'Проверено ' + new Date().toLocaleTimeString('ru-RU');
                } catch (e) {
                    ['gitlab', 'jira', 'teamcity', 'mattermost'].forEach(id => setHealth(id, 'error', null, e.message));
                    document.getElementById('currentTime').textContent = 'Не удалось проверить интеграции';
                } finally { button.disabled = false; }
            }

            async function loadSystemInfo() {
                const el = document.getElementById('systemInfo');
                try {
                    const r = await fetch('/admin/api/system-info');
                    const d = await adminJson(r);
                    const mem = (d.memory.rss / 1024 / 1024).toFixed(1);
                    const hours = Math.floor(d.uptime / 3600);
                    const mins = Math.floor((d.uptime % 3600) / 60);
                    const items = [
                        { icon: 'bi-cpu', label: 'Node', value: `<code>${escapeAdminText(d.nodeVersion)}</code>` },
                        { icon: 'bi-hdd', label: 'RAM', value: `${mem} MB` },
                        { icon: 'bi-clock-history', label: 'Аптайм', value: `${hours}ч ${mins}м` },
                        { icon: 'bi-database', label: 'Платформа', value: `<code>${escapeAdminText(d.platform)}</code>` },
                    ];
                    if (d.database?.size) items.push({ icon: 'bi-database-fill', label: 'БД', value: `${(d.database.size / 1024 / 1024).toFixed(1)} MB` });
                    el.innerHTML = `<div class="d-flex flex-wrap gap-3">${items.map(i => `
                        <div class="d-flex align-items-center gap-2">
                            <i class="bi ${i.icon} text-muted"></i>
                            <span class="text-muted small">${i.label}</span>
                            <span class="fw-semibold small">${i.value}</span>
                        </div>`).join('')}</div>`;
                } catch (e) {
                    el.textContent = e.message;
                }
            }

            async function loadLogFiles() {
                try {
                    const r = await fetch('/admin/api/log-files');
                    const d = await adminJson(r);
                    const sel = document.getElementById('logDateSelect');
                    sel.innerHTML = '';
                    (d.dates || []).forEach(dt => {
                        const o = document.createElement('option');
                        o.value = dt;
                        o.textContent = dt;
                        sel.appendChild(o);
                    });
                    if (d.dates?.length && !currentDate) currentDate = d.dates[0];
                    if (currentDate && d.dates?.includes(currentDate)) sel.value = currentDate;
                } catch (e) {
                    document.getElementById('latestLogContainer').textContent = e.message;
                }
            }

            function updateModuleSelect(modules) {
                const sel = document.getElementById('logModuleSelect');
                const prev = sel.value || currentModule;
                sel.innerHTML = '';
                (modules || []).forEach(m => {
                    const o = document.createElement('option');
                    o.value = m;
                    o.textContent = m;
                    sel.appendChild(o);
                });
                if (modules.includes(prev)) {
                    sel.value = prev;
                    currentModule = prev;
                } else if (modules.length) {
                    currentModule = modules[0];
                    sel.value = currentModule;
                }
            }

            async function loadLatestLog() {
                const el = document.getElementById('latestLogContainer');
                try {
                    const date = document.getElementById('logDateSelect').value;
                    const mod = document.getElementById('logModuleSelect').value || 'app';
                    const p = new URLSearchParams();
                    if (date) p.set('date', date);
                    p.set('module', mod);
                    const r = await fetch(`/admin/api/latest-log?${p}`);
                    const d = await adminJson(r);
                    if (d.currentDate) currentDate = d.currentDate;
                    if (d.currentModule) currentModule = d.currentModule;
                    if (d.availableDates) {
                        const sel = document.getElementById('logDateSelect');
                        sel.innerHTML = '';
                        d.availableDates.forEach(dt => {
                            const o = document.createElement('option');
                            o.value = dt;
                            o.textContent = dt;
                            sel.appendChild(o);
                        });
                        if (d.availableDates.includes(currentDate)) sel.value = currentDate;
                    }
                    if (d.availableModules) updateModuleSelect(d.availableModules);
                    if (d.error) {
                        el.textContent = d.error;
                        return;
                    }
                    if (d.logContent) {
                        const header = `# ${d.logFile} | ${d.logModified} | ${d.showingLastLines}/${d.totalLines} строк\n`;
                        el.innerHTML = (header + d.logContent)
                            .replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;')
                            .replace(/>/g, '&gt;')
                            .replace(/\r\n/g, '\n')
                            .replace(/\n/g, '<br>');
                    } else {
                        el.textContent = 'Лог-файл не найден';
                    }
                } catch (e) {
                    el.textContent = e.message;
                }
            }

            document.addEventListener('DOMContentLoaded', () => {
                document.getElementById('refreshHealth').addEventListener('click', loadHealth);
                loadHealth();
                loadSystemInfo();
                loadLogFiles().then(() => loadLatestLog());

                document.getElementById('refreshSystemInfo')?.addEventListener('click', loadSystemInfo);
                document.getElementById('refreshLog')?.addEventListener('click', loadLatestLog);
                document.getElementById('logDateSelect')?.addEventListener('change', e => {
                    currentDate = e.target.value;
                    loadLatestLog();
                });
                document.getElementById('logModuleSelect')?.addEventListener('change', e => {
                    currentModule = e.target.value;
                    loadLatestLog();
                });
            });

})();
