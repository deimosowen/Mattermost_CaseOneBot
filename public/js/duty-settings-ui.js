(function () {
    document.querySelectorAll('.duty-actions-trigger').forEach(function (button) {
        var menu = document.getElementById(button.getAttribute('popovertarget'));
        function position() {
            var rect = button.getBoundingClientRect();
            var width = Math.min(248, window.innerWidth - 24);
            menu.style.width = width + 'px';
            menu.style.left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) + 'px';
            var height = menu.offsetHeight;
            var top = rect.bottom + 6;
            if (top + height > window.innerHeight - 12) top = rect.top - height - 6;
            menu.style.top = Math.max(12, top) + 'px';
        }
        menu.addEventListener('toggle', function (event) {
            if (event.newState === 'open') position();
        });
        window.addEventListener('resize', function () { if (menu.matches(':popover-open')) position(); });
        document.addEventListener('scroll', function () { if (menu.matches(':popover-open')) menu.hidePopover(); }, true);
    });
})();
