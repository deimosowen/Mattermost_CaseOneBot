(function () {
    document.querySelectorAll('[data-user-avatar]').forEach(function (image) {
        function fallback() { image.remove(); }
        image.addEventListener('error', fallback, { once: true });
        if (image.complete && !image.naturalWidth) fallback();
    });
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    function refresh() {
        var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
        buttons.forEach(function (button) {
            button.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
            var label = button.querySelector('[data-theme-label]');
            if (label) label.textContent = dark ? 'Светлая тема' : 'Тёмная тема';
        });
    }
    buttons.forEach(function (button) {
        button.addEventListener('click', function () {
            var theme = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-bs-theme', theme);
            try { localStorage.setItem('theme', theme); } catch (_) { /* Theme works without storage. */ }
            refresh();
        });
    });
    window.addEventListener('storage', function (event) {
        if (event.key === 'theme' && ['dark', 'light'].includes(event.newValue)) {
            document.documentElement.setAttribute('data-bs-theme', event.newValue);
            refresh();
        }
    });
    refresh();
    // Client-side filtering only: the server already removed unauthorized tools.
    var search = document.querySelector('[data-tool-search]');
    var filters = document.querySelectorAll('[data-tool-filter]');
    var items = document.querySelectorAll('[data-tool-item]');
    var category = 'all';
    function filterTools() {
        var query = search ? search.value.trim().toLocaleLowerCase('ru') : '';
        var visible = 0;
        items.forEach(function (item) {
            var matches = (category === 'all' || item.dataset.toolCategory === category)
                && item.textContent.toLocaleLowerCase('ru').includes(query);
            item.hidden = !matches;
            if (matches) visible++;
        });
        var empty = document.querySelector('[data-tool-empty]');
        if (empty) empty.hidden = visible > 0;
    }
    if (search) search.addEventListener('input', filterTools);
    filters.forEach(function (button) {
        button.addEventListener('click', function () {
            category = button.dataset.toolFilter;
            filters.forEach(function (other) {
                var active = other === button;
                other.classList.toggle('is-active', active);
                other.setAttribute('aria-pressed', String(active));
            });
            filterTools();
        });
    });
    var controls = document.querySelector('[data-tool-controls]');
    if (controls) controls.hidden = false;
})();
