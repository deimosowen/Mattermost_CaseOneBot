(function () {
    // Opt-in filtering on static lists; form names and existing handlers stay intact.
    document.querySelectorAll('[data-list-search], [data-card-search]').forEach(function (container) {
        var table = container.hasAttribute('data-list-search');
        var entries = table ? Array.from(container.querySelectorAll('tbody > tr')) : Array.from(container.children);
        if (!entries.length) return;
        var label = document.createElement('label'); label.className = 'workspace-list-search';
        var caption = document.createElement('span'); caption.textContent = container.dataset.listSearch || container.dataset.cardSearch;
        var input = document.createElement('input'); input.type = 'search'; input.className = 'form-control'; input.placeholder = 'Начните вводить…';
        label.append(caption, input);
        var anchor = table ? (container.closest('.table-responsive') || container) : container;
        anchor.before(label);
        var empty = document.createElement('p'); empty.className = 'text-body-secondary p-3'; empty.hidden = true; empty.setAttribute('role', 'status'); empty.textContent = 'Ничего не найдено. Измените запрос.'; anchor.after(empty);
        input.addEventListener('input', function () {
            var query = input.value.trim().toLocaleLowerCase('ru'); var count = 0;
            entries.forEach(function (entry) { entry.hidden = !entry.textContent.toLocaleLowerCase('ru').includes(query); if (!entry.hidden) count++; });
            empty.hidden = count > 0;
        });
    });
    document.querySelectorAll('button[title], a[title]').forEach(function (control) {
        if (!control.textContent.trim() && !control.hasAttribute('aria-label')) control.setAttribute('aria-label', control.title);
    });
})();
