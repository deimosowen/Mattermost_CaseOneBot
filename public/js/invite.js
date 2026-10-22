(function () {
    var root = document.querySelector('.invite-page');
    if (!root) return;
    var input = root.querySelector('[data-invite-search]');
    if (input) {
        root.querySelector('[data-invite-search-control]').hidden = false;
        input.addEventListener('input', function () {
            var query = input.value.trim().toLocaleLowerCase('ru');
            var total = 0;
            root.querySelectorAll('[data-invite-group]').forEach(function (group) {
                var visible = 0;
                group.querySelectorAll('[data-invite-channel]').forEach(function (row) {
                    row.hidden = !Array.from(row.querySelectorAll('[data-channel-name], [data-channel-header]')).map(function (node) { return node.textContent; }).join(' ').toLocaleLowerCase('ru').includes(query);
                    if (!row.hidden) visible++;
                });
                group.hidden = visible === 0; total += visible;
            });
            root.querySelector('[data-invite-empty]').hidden = total > 0;
        });
    }
    root.querySelectorAll('form[action="/invite"]').forEach(function (form) {
        form.addEventListener('submit', function (event) {
            var button = form.querySelector('[type="submit"]');
            if (button.disabled) { event.preventDefault(); return; }
            button.disabled = true; button.textContent = 'Вступаем…';
        });
    });
    window.addEventListener('pageshow', function (event) { if (event.persisted) location.reload(); });
})();
