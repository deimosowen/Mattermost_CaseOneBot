(function () {
    var root = document.querySelector('.duty-directory');
    if (!root) return;
    var entries = Array.from(root.querySelectorAll('[data-duty-entry]'));
    if (!entries.length) return;
    var input = root.querySelector('[data-duty-search]');
    var buttons = root.querySelectorAll('[data-duty-filter]');
    var filter = 'all';
    function apply() {
        var query = input.value.trim().toLocaleLowerCase('ru');
        var visible = 0;
        entries.forEach(function (entry) {
            var matchesFilter = filter === 'all' || (filter === 'person' ? entry.dataset.missingPerson === 'true' : entry.dataset.missingSchedule === 'true');
            var text = entry.querySelector('.duty-channel').textContent + ' ' + entry.querySelector('.duty-person').textContent;
            entry.hidden = !matchesFilter || !text.toLocaleLowerCase('ru').includes(query);
            if (!entry.hidden) visible++;
            entry.querySelector('details').open = false;
        });
        buttons.forEach(function (button) { var active = button.dataset.dutyFilter === filter; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
        root.querySelector('[data-duty-empty]').hidden = visible > 0;
        root.querySelector('[data-duty-count]').textContent = 'Показано каналов: ' + visible + ' из ' + entries.length;
    }
    input.addEventListener('input', apply);
    buttons.forEach(function (button) { button.addEventListener('click', function () { filter = button.dataset.dutyFilter; apply(); }); });
    root.querySelector('[data-duty-reset]').addEventListener('click', function () { filter = 'all'; input.value = ''; apply(); input.focus(); });
    document.addEventListener('click', function (event) {
        root.querySelectorAll('.duty-more[open]').forEach(function (menu) { if (!menu.contains(event.target)) menu.open = false; });
    });
    root.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        root.querySelectorAll('.duty-more[open]').forEach(function (menu) { menu.open = false; if (menu.contains(document.activeElement)) menu.querySelector('summary').focus(); });
    });
    root.querySelector('[data-duty-tools]').hidden = false;
})();
