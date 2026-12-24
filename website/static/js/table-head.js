/* Шапка таблицы (.table-report-area) остаётся вверху, пока таблица не
   закончится: список отчётов, разделы отчёта, проверка отчётов. Устроено как
   в enPlans (plan.js :: syncTableHead).
   Обычно шапку держит position: sticky. Если таблица шире экрана (is-wide),
   её контейнер листается вбок и sticky относительно страницы в нём не
   работает — тогда шапку сдвигает скрипт. Стили — base.css (.report-area). */
onPage(function () {
    'use strict';

    const table = document.querySelector('.report-area .table-report-area');
    const head = table && table.tHead;
    if (!head) return;
    const box = table.closest('.report-area');

    function sync() {
        const height = head.offsetHeight;
        if (!height) return;   // список ещё загружается

        // Под чем закрепляем: шапка сайта и меню, если оно тоже закреплено.
        const menuBottom = Math.max(0, ...Array.from(
            document.querySelectorAll('.fixed-header, .sticky_menu, .report-area-menu'))
            .filter((el) => /sticky|fixed/.test(getComputedStyle(el).position))
            .map((el) => el.getBoundingClientRect().bottom));

        // На низком экране вся шапка не оставит места строкам — закрепляем
        // только её нижнюю строку (+1 — линия над ней).
        const last = head.rows[head.rows.length - 1];
        const cut = head.rows.length > 1 && window.innerHeight - menuBottom - height < 200
            ? height - last.offsetHeight - 1 : 0;
        const top = Math.round(menuBottom) - cut;
        const passed = top - table.getBoundingClientRect().top;
        const wide = table.scrollWidth > box.clientWidth + 1;

        box.classList.toggle('is-wide', wide);
        box.classList.toggle('is-stuck', passed > 0);
        box.style.setProperty('--head-top', `${top}px`);
        box.style.setProperty('--head-cut', `${cut}px`);
        head.style.transform = wide && passed > 0
            ? `translateY(${Math.min(passed, table.offsetHeight - height)}px)` : '';
    }

    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    const observer = new ResizeObserver(() => { if (table.isConnected) sync(); else observer.disconnect(); });
    observer.observe(table);
    observer.observe(box);
    sync();
});
