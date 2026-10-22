(function () {
    function localDate(value) {
        if (!value) return '—';
        var normalized = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
        var date = new Date(normalized);
        return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
    }
    document.querySelectorAll('[data-local-time]').forEach(function (element) { element.textContent = localDate(element.dataset.localTime); });
    function waitingSince(value) {
        if (!value) return 'Время отправки неизвестно';
        var normalized = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
        var elapsed = Date.now() - new Date(normalized).getTime();
        if (!Number.isFinite(elapsed) || elapsed < 0) return 'Время отправки неизвестно';
        var hours = Math.floor(elapsed / 3600000);
        return 'С отправки: ' + (hours < 1 ? 'меньше часа' : hours < 24 ? hours + ' ч' : Math.floor(hours / 24) + ' дн. ' + hours % 24 + ' ч');
    }
    var root = document.querySelector('[data-my-reviews]');
    if (root) {
        var data = null, tab = 'assigned', busy = false;
        var status = root.querySelector('[data-review-status]');
        var list = root.querySelector('[data-review-list]');
        var refresh = root.querySelector('[data-review-refresh]');
        var updated = root.querySelector('[data-review-updated]');
        var search = root.querySelector('[data-review-search]');
        function render() {
            list.replaceChildren();
            if (!data) return;
            var rows = (data[tab] || []).slice().sort(function (a, b) { return String(a.createdAt || 'z').localeCompare(String(b.createdAt || 'z')); });
            status.textContent = rows.length ? '' : (tab === 'assigned' ? 'Сейчас нет активных ревью, назначенных вам.' : 'У вас нет отправленных задач в активном ревью.');
            var query = search ? search.value.trim().toLocaleLowerCase('ru-RU') : '';
            if (query && rows.length) {
                rows = rows.filter(function (task) { return [task.key, task.channel, task.reviewer].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU').includes(query); });
                if (!rows.length) status.textContent = 'По вашему запросу ничего не найдено.';
            }
            if (data.partial) status.textContent = 'Часть каналов не удалось проверить. Список может быть неполным — попробуйте обновить.';
            rows.forEach(function (task) {
                var link = document.createElement('a');
                link.className = 'workspace-review-row';
                link.href = '/dashboard/reviews/' + encodeURIComponent(task.id);
                var content = document.createElement('span');
                var key = document.createElement('strong'); key.textContent = task.key;
                var details = document.createElement('small'); details.textContent = task.channel + ' · ' + (task.reviewer || 'Ревьювер не назначен');
                content.append(key, details);
                var meta = document.createElement('span'); meta.className = 'workspace-review-row-meta';
                var label = document.createElement('span'); label.textContent = 'Открыть ревью ↗';
                var time = document.createElement('small'); time.textContent = 'Обновлено ' + localDate(task.updatedAt || task.createdAt);
                var waiting = document.createElement('span'); waiting.className = 'workspace-review-wait';
                waiting.textContent = waitingSince(task.createdAt); waiting.title = 'С даты отправки задачи боту: ' + localDate(task.createdAt);
                meta.append(waiting, label, time); link.append(content, meta); list.append(link);
            });
            ['assigned', 'submitted'].forEach(function (key) { root.querySelector('[data-review-count="' + key + '"]').textContent = data[key].length; });
        }
        async function load() {
            if (busy) return;
            busy = true; refresh.disabled = true; root.setAttribute('aria-busy', 'true');
            data = null; list.replaceChildren(); status.textContent = 'Загружаем ваши задачи…'; updated.textContent = '';
            root.querySelectorAll('[data-review-count]').forEach(function (element) { element.textContent = '—'; });
            var controller = new AbortController(); var timeout = setTimeout(function () { controller.abort(); }, 25000);
            try {
                var response = await fetch('/dashboard/api/reviews', { headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: controller.signal });
                if (response.status === 401 || response.redirected) throw new Error('Сессия истекла. Обновите страницу и войдите заново.');
                var result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Не удалось загрузить ревью.');
                data = result; render(); updated.textContent = 'Проверено ' + localDate(result.checkedAt) + '. Статусы — по последним данным бота.';
            } catch (error) { status.textContent = error.name === 'AbortError' ? 'Сервис отвечает слишком долго. Попробуйте обновить список.' : error.message; }
            finally { clearTimeout(timeout); busy = false; refresh.disabled = false; root.removeAttribute('aria-busy'); }
        }
        root.querySelectorAll('[data-review-tab]').forEach(function (button) {
            button.addEventListener('click', function () {
                tab = button.dataset.reviewTab;
                root.querySelectorAll('[data-review-tab]').forEach(function (other) { other.classList.toggle('is-active', other === button); other.setAttribute('aria-pressed', String(other === button)); });
                render();
            });
        });
        if (search) {
            root.querySelector('[data-review-search-control]').hidden = false;
            search.addEventListener('input', render);
        }
        refresh.addEventListener('click', load); load();
    }
    var dutyRoot = document.querySelector('[data-my-duties]');
    if (dutyRoot) {
        var dutyRefresh = dutyRoot.querySelector('[data-duty-refresh]');
        async function loadDuties() {
            if (dutyRefresh.disabled) return;
            dutyRefresh.disabled = true; dutyRoot.setAttribute('aria-busy', 'true');
            var output = dutyRoot.querySelector('[data-duty-status]');
            var dutyList = dutyRoot.querySelector('[data-duty-list]');
            dutyList.replaceChildren(); output.textContent = 'Загружаем дежурства…';
            var controller = new AbortController(); var timeout = setTimeout(function () { controller.abort(); }, 25000);
            try {
                var response = await fetch('/dashboard/api/duties', { headers: { Accept: 'application/json' }, signal: controller.signal });
                if (response.status === 401 || response.redirected) throw new Error('Сессия истекла. Обновите страницу и войдите заново.');
                var result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Не удалось загрузить дежурства.');
                output.textContent = result.partial ? 'Часть данных недоступна. Попробуйте обновить.' : result.items.length ? '' : 'Вы не участвуете в дежурствах доступных каналов.';
                result.items.forEach(function (item) {
                    var row = document.createElement('div'); row.className = 'workspace-review-row';
                    var info = document.createElement('span'); var name = document.createElement('strong'); name.textContent = item.channel;
                    var current = document.createElement('small'); current.textContent = item.isCurrent ? 'Сейчас дежурите вы' : 'Сейчас дежурит: ' + item.currentName;
                    info.append(name, current);
                    var next = document.createElement('span'); next.className = 'workspace-duty-next';
                    next.textContent = item.nextAt ? 'Ваша следующая смена ≈ ' + localDate(item.nextAt) : item.forecastUnavailable ? 'Прогноз временно недоступен' : item.hasSchedule ? 'Дата вашей смены пока не определена' : 'Расписание не настроено';
                    row.append(info, next); dutyList.append(row);
                });
            } catch (error) { output.textContent = error.name === 'AbortError' ? 'Сервис отвечает слишком долго. Попробуйте обновить.' : error.message; }
            finally { clearTimeout(timeout); dutyRefresh.disabled = false; dutyRoot.removeAttribute('aria-busy'); }
        }
        dutyRefresh.addEventListener('click', loadDuties); loadDuties();
    }
    var blockForm = document.querySelector('[data-home-block-form]');
    if (blockForm) {
        var blockFields = Array.from(blockForm.querySelectorAll('[name="block"]'));
        blockForm.querySelector('[data-block-defaults]').addEventListener('click', function () {
            var defaults = ['shortcuts', 'reviews', 'duties'].filter(function (key) { return Array.from(blockFields[0].options).some(function (option) { return option.value === key; }); });
            blockFields.forEach(function (field, index) { field.value = defaults[index] || ''; });
        });
        blockForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            var output = blockForm.querySelector('[data-block-status]');
            var blocks = blockFields.map(function (field) { return field.value; }).filter(Boolean);
            if (new Set(blocks).size !== blocks.length) { output.textContent = 'Каждый блок можно выбрать только один раз.'; return; }
            var button = blockForm.querySelector('[type="submit"]'); if (button.disabled) return;
            button.disabled = true; output.textContent = 'Сохраняем…';
            try {
                var response = await fetch('/dashboard/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks: blocks, csrf: blockForm.elements.csrf.value }) });
                if (response.status === 401 || response.redirected) throw new Error('Сессия истекла. Обновите страницу.');
                var result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Не удалось сохранить.');
                location.reload();
            } catch (error) { output.textContent = error.message; }
            finally { button.disabled = false; }
        });
    }
    var form = document.querySelector('[data-shortcut-form]');
    if (form) {
        var fields = Array.from(form.querySelectorAll('select[name="shortcut"]'));
        form.querySelector('[data-shortcut-defaults]').addEventListener('click', function () {
            var defaults = ['review', 'duty_list', 'feature_ready'].filter(function (key) { return Array.from(fields[0].options).some(function (option) { return option.value === key; }); });
            fields.forEach(function (field, index) { field.value = defaults[index] || ''; });
        });
        form.addEventListener('submit', async function (event) {
            event.preventDefault();
            var output = form.querySelector('[data-shortcut-status]');
            var keys = fields.map(function (field) { return field.value; }).filter(Boolean);
            if (new Set(keys).size !== keys.length) { output.textContent = 'Каждый раздел можно выбрать только один раз.'; return; }
            var button = form.querySelector('[type="submit"]'); if (button.disabled) return;
            button.disabled = true; output.textContent = 'Сохраняем…';
            try {
                var response = await fetch('/dashboard/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shortcuts: keys, csrf: form.elements.csrf.value }) });
                if (response.status === 401 || response.redirected) throw new Error('Сессия истекла. Обновите страницу.');
                var result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Не удалось сохранить.');
                location.reload();
            } catch (error) { output.textContent = error.message; }
            finally { button.disabled = false; }
        });
    }
})();
