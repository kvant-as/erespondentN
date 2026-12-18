// cookie.js

/* Согласие на cookie (баннер и окно настроек — base.html), как в enPlans.
   Необходимые cookie работают всегда, функциональные — только после
   согласия. Выбор хранится в необходимом cookie eresespondentN-access в виде
   «v2.f1» / «v2.f0» (f — функциональные). Старое значение «accepted» —
   от прежнего баннера, где согласием считалось «продолжение работы на
   сайте», — действительным согласием не считаем и спрашиваем заново.

   Для других скриптов (cookie.js подключается раньше base.js):
     CookieConsent.allows('functional') — можно ли писать такой cookie;
     CookieConsent.openSettings()       — открыть окно настроек. */
window.CookieConsent = (function () {
    const CONSENT_COOKIE = 'eresespondentN-access';
    const CONSENT_DAYS = 365;
    const VERSION = 'v2';
    // Удаляются при отказе / отзыве согласия.
    const FUNCTIONAL_COOKIES = ['info-modal-v2'];
    // Остались в браузерах от удалённых функций — стираем при загрузке.
    // faq_visited — показ телефонов после захода в справку (удалено в 2026).
    // info-modal — флаг прошлого набора слайдов (заменён на info-modal-v2).
    const OBSOLETE_COOKIES = ['faq_visited', 'info-modal'];

    function readCookie(name) {
        const match = document.cookie.split('; ').find((part) => part.startsWith(name + '='));
        return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
    }

    function writeCookie(name, value, days) {
        const expires = new Date(Date.now() + days * 864e5).toUTCString();
        document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
    }

    function deleteCookie(name) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
    }

    function readChoice() {
        const raw = readCookie(CONSENT_COOKIE);
        const m = raw && raw.match(/^v2\.f([01])$/);
        return m ? { functional: m[1] === '1' } : null;
    }

    let choice = readChoice();

    function allows(category) {
        if (category === 'necessary') return true;
        return !!(choice && choice[category]);
    }

    function save(next) {
        choice = { functional: !!next.functional };
        writeCookie(CONSENT_COOKIE, `${VERSION}.f${choice.functional ? 1 : 0}`, CONSENT_DAYS);
        if (!choice.functional) FUNCTIONAL_COOKIES.forEach(deleteCookie);
        hideBanner();
        closeSettings();
    }

    function banner() { return document.getElementById('cookie-consent-banner'); }
    function dialog() { return document.getElementById('cookie-settings'); }

    function showBanner() {
        const el = banner();
        if (!el) return;
        el.hidden = false;
        requestAnimationFrame(() => el.classList.add('show'));
    }

    function hideBanner() {
        const el = banner();
        if (!el || el.hidden) return;
        el.classList.remove('show');
        setTimeout(() => { el.hidden = true; }, 300);
    }

    let returnFocus = null;

    function openSettings() {
        const dlg = dialog();
        if (!dlg) return;
        const toggle = dlg.querySelector('[data-cookie-category="functional"]');
        // Выбора ещё не было — тумблер включён по умолчанию; иначе — как сохранено.
        if (toggle) toggle.checked = choice ? allows('functional') : true;
        returnFocus = document.activeElement;
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
    }

    function closeSettings() {
        const dlg = dialog();
        if (!dlg || !dlg.open) return;
        if (typeof dlg.close === 'function') dlg.close();
        else dlg.removeAttribute('open');
    }

    function init() {
        OBSOLETE_COOKIES.forEach((name) => { if (readCookie(name) !== null) deleteCookie(name); });

        const dlg = dialog();
        if (dlg) {
            dlg.addEventListener('close', () => {
                if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
                returnFocus = null;
            });
            // Клик по подложке вокруг окна — закрыть.
            dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSettings(); });
        }

        document.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-cookie-action]');
            if (!btn) return;
            e.preventDefault(); // ссылка «Настройки cookie» в подвале — href="#"
            const action = btn.dataset.cookieAction;
            if (action === 'accept') save({ functional: true });
            else if (action === 'reject') save({ functional: false });
            else if (action === 'settings') openSettings();
            else if (action === 'close') closeSettings();
            else if (action === 'save') {
                const toggle = dialog()?.querySelector('[data-cookie-category="functional"]');
                save({ functional: !!(toggle && toggle.checked) });
            }
        });

        if (!choice) {
            // Прежний баннер мог оставить «accepted» — это не согласие по целям.
            if (readCookie(CONSENT_COOKIE)) deleteCookie(CONSENT_COOKIE);
            setTimeout(showBanner, 400);
        }
    }

    return { init, allows, openSettings, writeCookie, readCookie };
})();

window.initCookieBanner = function() {
    const COOKIE_DAYS = 365;

    // Одно информационное окно на пользователя. Бампните версию в имени куки
    // (и в FUNCTIONAL_COOKIES выше), если поменяли набор слайдов и окно нужно
    // показать снова.
    const INFO_MODAL_COOKIE = 'info-modal-v2';

    // Флаг «окно уже показано» — функциональный cookie: пишем только
    // с согласия, иначе окно просто покажется снова при следующем заходе.
    function setCookie(name, value, days) {
        if (!CookieConsent.allows('functional')) return;
        CookieConsent.writeCookie(name, value || '', days);
    }

    function getCookie(name) {
        return CookieConsent.readCookie(name);
    }

    function closeModal(modal) {
        modal.classList.remove('active');
        setTimeout(() => {
            modal.style.display = 'none';
        }, 400);
    }

    // Навигация по слайдам внутри уже отфильтрованного окна.
    function initSlides(modalId = null) {
        const container = modalId ? document.getElementById(modalId) : document;
        if (!container) return;
        const slides = container.querySelectorAll('.modal-slide');
        const prevBtn = container.querySelector('.slide-prev-vertical');
        const nextBtn = container.querySelector('.slide-next-vertical');

        if (!slides.length) return;

        let currentSlide = 0;

        function showSlide(index) {
            slides.forEach(slide => slide.classList.remove('active'));
            slides[index].classList.add('active');

            const counter = slides[index].querySelector('.slide-counter');
            if (counter) counter.textContent = `${index + 1}/${slides.length}`;

            currentSlide = index;
        }

        function nextSlide() {
            showSlide((currentSlide + 1) % slides.length);
        }

        function prevSlide() {
            showSlide((currentSlide - 1 + slides.length) % slides.length);
        }

        if (prevBtn) prevBtn.addEventListener('click', prevSlide);
        if (nextBtn) nextBtn.addEventListener('click', nextSlide);

        // единственный слайд — навигация не нужна
        if (slides.length < 2) {
            if (prevBtn) prevBtn.style.display = 'none';
            if (nextBtn) nextBtn.style.display = 'none';
        }

        showSlide(0);
    }

    // Информационное окно: оставляем только слайды роли пользователя
    // (admin — все) и показываем один раз. К заполненности профиля не привязано.
    function initInfoModal() {
        const modal = document.getElementById('system-info-modal');
        if (!modal) return;

        const role = modal.getAttribute('data-user-role') || 'respondent';

        modal.querySelectorAll('.modal-slide').forEach(slide => {
            const slideRole = slide.getAttribute('data-role');
            if (role !== 'admin' && slideRole && slideRole !== role) {
                slide.remove();
            }
        });

        if (!modal.querySelector('.modal-slide')) return;
        if (getCookie(INFO_MODAL_COOKIE)) return;

        setTimeout(() => {
            modal.style.display = 'flex';
            setTimeout(() => {
                modal.classList.add('active');
                initSlides('system-info-modal');
            }, 10);
        }, 500);

        const closeBtn = modal.querySelector('.close');
        if (closeBtn) {
            closeBtn.addEventListener('click', function() {
                setCookie(INFO_MODAL_COOKIE, 'shown', COOKIE_DAYS);
                closeModal(modal);
            });
        }
    }

    CookieConsent.init();
    initInfoModal();
};

document.addEventListener('DOMContentLoaded', function() {
    if (typeof window.initCookieBanner === 'function') {
        window.initCookieBanner();
    }
});
