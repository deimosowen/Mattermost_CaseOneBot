(function () {
    var theme = 'dark';
    try {
        var saved = localStorage.getItem('theme');
        if (saved === 'light' || saved === 'dark') theme = saved;
    } catch (_) { /* Storage can be unavailable in restricted contexts. */ }
    document.documentElement.setAttribute('data-bs-theme', theme);
})();
