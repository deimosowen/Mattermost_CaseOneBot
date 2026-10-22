(function () {
    var root = document.querySelector('.merge-bot-page');
    if (!root) return;
    var countdown = root.querySelector('[data-merge-countdown]');
    if (countdown) {
        var remaining = Number(countdown.dataset.remaining), started = performance.now();
        function updateCountdown() {
            var seconds = Math.max(0, Math.ceil((remaining - (performance.now() - started)) / 1000));
            countdown.textContent = seconds > 0
                ? 'примерно через ' + Math.floor(seconds / 60) + ' мин ' + String(seconds % 60).padStart(2, '0') + ' с'
                : 'Плановое время наступило — обновите результаты';
            if (!seconds) clearInterval(countdownTimer);
        }
        var countdownTimer = setInterval(updateCountdown, 1000);
        updateCountdown();
    }
    root.querySelectorAll('form[action$="/tracking"]').forEach(function (form) {
        form.addEventListener('submit', function (event) {
            var button = form.querySelector('[type="submit"]');
            if (button.disabled) { event.preventDefault(); return; }
            button.disabled = true; button.textContent = 'Сохраняем…';
        });
    });
    window.addEventListener('pageshow', function (event) { if (event.persisted) location.reload(); });
    root.querySelectorAll('form[action="/merge-bot/settings"]').forEach(function (form) {
        var count = form.elements.rule_numberOfSuccessChecks, explanation = form.querySelector('[data-check-explanation]');
        var error = form.querySelector('[data-rule-error]');
        function describe() {
            explanation.textContent = count.value === '0'
                ? 'Ожидание билдов выключено. Approve для лейбла «после approve и проверок» по-прежнему обязателен.'
                : 'Минимум успешных проверок: ' + count.value + '. Условие действует только для этого репозитория.';
        }
        form.querySelector('[data-presets]').hidden = false;
        count.addEventListener('input', describe);
        form.querySelectorAll('[data-check-preset]').forEach(function (button) {
            button.addEventListener('click', function () { count.value = button.dataset.checkPreset; describe(); });
        });
        form.addEventListener('submit', function (event) {
            try { JSON.parse(form.elements.rules.value); }
            catch (_) { event.preventDefault(); error.textContent = 'Некорректная дополнительная конфигурация.'; error.hidden = false; return; }
            form.querySelector('[type="submit"]').disabled = true;
        });
    });
})();
