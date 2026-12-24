/* Переходы между страницами без перезагрузки — как в enPlans.

   Как работает:
   - элемент с data-nav-href или обычная ссылка → fetch той же страницы, что
     отдаёт сервер при обычном переходе (отдельных partial-роутов нет),
     поэтому данные всегда свежие;
   - из ответа берётся #page-content (обёртка содержимого в base.html) и
     подменяется на текущей странице, плюс <title> и сообщения (#flash-data);
   - формы с data-nav-form отправляются через fetch, и показывается та
     страница, на которую сервер перенаправил. Сервер вернул на ту же
     страницу с ошибкой — показываем ошибку, введённое не трогаем;
   - <script> из нового содержимого выполняются заново по порядку, затем —
     общие инициализаторы (onPage в base.js) и DOMContentLoaded-обработчики;
   - обработчики, навешанные скриптами страницы на document/window,
     снимаются при уходе с неё (page-scope.js), чтобы не копились.

   Скрипты страниц выполняются много раз: оборачивайте их в функцию
   (function () { … })(), иначе повторное объявление const/let/class — ошибка.

   Новая страница на base.html: добавьте её адрес в PAGE_RES, иначе переход
   на неё будет обычным. Из скриптов: PageNav.go('/адрес') — открыть,
   PageNav.submit(form) — отправить форму, PageNav.refresh() — обновить данные.

   Если что-то идёт не так (сменился вход, ошибка сервера, адреса нет в
   PAGE_RES — админ-панель, файлы, выход) — обычный переход. */
(function () {
    'use strict';

    // Страницы, которые собраны на base.html.
    const PAGE_RES = [
        /^\/$/,
        /^\/(login|sign|code|forgot-password|change-email|FAQ|contacts)$/,
        /^\/news(\/\d+)?$/,
        /^\/profile(\/(common|organization|session|password|danger-zone))?$/,
        /^\/register\/(personal|organization)$/,
        /^\/reports$/,
        /^\/reports\/(fuel|heat|electro|report-info)\/\d+$/,
        /^\/audit-area\/[a-z_]+(\/\d+)?$/,
    ];
    // Затемнение содержимого включается не сразу — быстрый ответ не мигает.
    const LOADING_DELAY = 150;

    let inflight = null;   // AbortController текущего fetch
    let renderedKey = pageKey(window.location);
    let swapDone = Promise.resolve();

    function normPath(path) {
        return path.replace(/\/+$/, '') || '/';
    }

    // Адреса, между которыми страница переключается сама (раздел отчёта —
    // report.js, статус в списке проверки — audit.js), — одна страница.
    function pageKey(loc) {
        const path = normPath(loc.pathname);
        const section = path.match(/^\/(reports|audit-area)\/(?:fuel|heat|electro)\/(\d+)$/);
        if (section) return `/${section[1]}/*/${section[2]}`;
        if (/^\/audit-area\/[a-z_]+$/.test(path)) return '/audit-area/*';
        return path === '/news' ? path + loc.search : path;
    }

    function isAjaxUrl(url) {
        const u = new URL(url, window.location.href);
        const p = normPath(u.pathname);
        return u.origin === window.location.origin && PAGE_RES.some((re) => re.test(p));
    }

    // Шапка и меню зависят от того, кто вошёл, и при подмене содержимого не
    // меняются — если вход, имя или организация другие, нужна обычная загрузка.
    function accountKey(doc) {
        const menu = doc.getElementById('user-navigation');
        if (!menu) return '';
        const info = menu.querySelector('.account-info');
        return Array.from(menu.querySelectorAll('[data-nav-href]'), (b) => b.dataset.navHref.split('?')[0]).join('|') +
            (info ? info.textContent.replace(/\s+/g, ' ').trim() : '');
    }

    // Токен форм живёт ограниченное время, а страница теперь открыта дольше.
    function refreshCsrf(doc) {
        const fresh = doc.querySelector('meta[name="csrf-token"]');
        const meta = document.querySelector('meta[name="csrf-token"]');
        if (!fresh || !meta) return;
        meta.content = fresh.content;
        document.querySelectorAll('input[name="csrf_token"]').forEach((input) => { input.value = fresh.content; });
    }

    /* ---------- Линия загрузки сверху ----------
       Движение — в base.css (.page-progress), здесь только вкл/выкл. */
    const PROGRESS_MIN_MS = 220;  // чтобы на быстром переходе линия не мигала
    const progress = (function () {
        const bar = document.createElement('div');
        bar.className = 'page-progress';
        bar.setAttribute('aria-hidden', 'true');
        document.body.appendChild(bar);
        let startedAt = 0;
        let timer = null;

        function hide() {
            clearTimeout(timer);
            bar.classList.remove('is-loading');
        }

        return {
            start() {
                clearTimeout(timer);
                startedAt = Date.now();
                bar.classList.add('is-loading');
            },
            done() {
                clearTimeout(timer);
                timer = setTimeout(hide, Math.max(0, PROGRESS_MIN_MS - (Date.now() - startedAt)));
            },
            hide,
        };
    })();

    // Стили, подключённые внутри страницы, ждём до подмены — иначе она
    // мелькнёт без оформления. media=print — пока не применяются.
    async function loadPageStyles(newContent) {
        const links = Array.from(newContent.querySelectorAll('link[rel="stylesheet"]'));
        return Promise.all(links.map((old) => new Promise((resolve) => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.media = 'print';
            link.href = old.getAttribute('href');
            link.dataset.pageStyle = '';
            link.onload = link.onerror = () => resolve(link);
            setTimeout(() => resolve(link), 3000);
            document.head.appendChild(link);
            old.remove();
        })));
    }

    function readFlashes(doc) {
        const el = doc.getElementById('flash-data');
        try { return (el && JSON.parse(el.textContent || '[]')) || []; } catch (e) { return []; }
    }

    function showFlashes(doc) {
        if (typeof messageFlash === 'undefined') return;
        readFlashes(doc).forEach(([category, message]) => messageFlash.addMessage(message, category));
    }

    /* ---------- Скрипты новой страницы ----------
       Вставленные через importNode браузер не выполняет — пересоздаём каждый
       по порядку. Уже загруженный файл браузер повторно не запустит, поэтому
       выполняем его текст. Чужие библиотеки (карты) второй раз не нужны. */
    function scriptKey(src) {
        const u = new URL(src, window.location.href);
        return u.origin + u.pathname;
    }
    const scriptSources = new Map();
    const executedScripts = new Set();

    async function rerunLoadedScript(old) {
        const key = scriptKey(old.src);
        if (new URL(old.src).origin !== window.location.origin) {
            old.remove();
            return;
        }
        let source = scriptSources.get(key);
        if (source === undefined) {
            const res = await fetch(old.src, { credentials: 'same-origin' });
            if (!res.ok) throw new Error(`script ${key}: ${res.status}`);
            source = await res.text();
            scriptSources.set(key, source);
        }
        const script = document.createElement('script');
        script.textContent = `${source}\n//# sourceURL=${old.src}`;
        old.replaceWith(script);
    }

    async function runScripts(scripts) {
        for (const old of scripts) {
            const type = (old.getAttribute('type') || '').trim().toLowerCase();
            if (type && type !== 'text/javascript' && type !== 'application/javascript') continue;
            if (old.src && executedScripts.has(scriptKey(old.src))) {
                await rerunLoadedScript(old);
                continue;
            }
            const script = document.createElement('script');
            Array.from(old.attributes).forEach((attr) => script.setAttribute(attr.name, attr.value));
            if (!old.src) {
                script.textContent = old.textContent;
                old.replaceWith(script);
                continue;
            }
            executedScripts.add(scriptKey(old.src));
            script.async = false;
            await new Promise((resolve) => {
                script.onload = script.onerror = resolve;
                old.replaceWith(script);
            });
        }
    }

    async function swap(doc, newContent) {
        const styles = await loadPageStyles(newContent);
        if (typeof closePageOverlays === 'function') closePageOverlays();
        PageScope.next();

        const content = document.getElementById('page-content');
        const fragment = document.createDocumentFragment();
        Array.from(newContent.childNodes).forEach((node) => fragment.appendChild(document.importNode(node, true)));
        document.querySelectorAll('link[data-page-style]').forEach((link) => {
            if (!styles.includes(link)) link.remove();
        });
        styles.forEach((link) => { link.media = 'all'; });
        content.replaceChildren(fragment);
        refreshCsrf(doc);
        document.title = doc.title;

        const pending = [];
        const release = PageScope.capture((listener) => pending.push(listener));
        try {
            await runScripts(Array.from(content.querySelectorAll('script')));
            if (typeof initPage === 'function') initPage();
            pending.forEach((listener) => {
                try {
                    PageScope.run(listener, document, new Event('DOMContentLoaded'));
                } catch (e) {
                    console.error('[page-nav] page init failed:', e);
                }
            });
        } finally {
            release();
        }
    }

    /* ---------- Прокрутка ----------
       Положение хранится в history.state: «Назад» возвращает на то же
       место, хотя страница загружается заново. */
    let scrollTimer = null;
    function saveScroll() {
        clearTimeout(scrollTimer);
        window.history.replaceState(Object.assign({}, window.history.state, { scrollY: Math.round(window.scrollY) }), '');
    }
    window.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => { if (!inflight) saveScroll(); }, 150);
    }, { passive: true });

    // Списки догружаются после показа страницы, поэтому ждём, пока высоты
    // хватит (до 1,5 с), и бросаем, если пользователь начал листать сам.
    function restoreScroll(top) {
        const deadline = Date.now() + 1500;
        let cancelled = false;
        const cancel = () => { cancelled = true; };
        ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach((type) =>
            window.addEventListener(type, cancel, { once: true, passive: true }));
        (function attempt() {
            if (cancelled) return;
            window.scrollTo({ top, behavior: 'instant' });
            if (Math.abs(window.scrollY - top) > 2 && Date.now() < deadline) setTimeout(attempt, 100);
        })();
    }

    // Якорь в адресе. В «Помощи» и на странице организации его разбирает
    // сама страница, там элемента с таким id нет.
    function scrollToHash() {
        const id = decodeURIComponent(window.location.hash.slice(1));
        const target = id && document.getElementById(id);
        if (target) target.scrollIntoView({ block: 'start' });
    }

    // opts.body — отправка формы (POST); без него — обычный переход.
    // Возвращает true, если показана новая страница.
    async function go(url, opts = {}) {
        const target = new URL(url, window.location.href);
        // Якорь на открытой странице — просто прокрутка.
        if (!opts.body && opts.push !== false && target.hash && target.origin === window.location.origin &&
            pageKey(target) === renderedKey && target.search === window.location.search) {
            if (typeof closePageOverlays === 'function') closePageOverlays();
            if (window.location.hash === target.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
            else window.location.hash = target.hash;
            return true;
        }
        progress.start();
        if (!document.getElementById('page-content') || (!opts.body && !isAjaxUrl(target.href))) {
            window.location.href = target.href;
            return false;
        }

        if (inflight) inflight.abort();
        const ctrl = inflight = new AbortController();
        let leaving = false;  // дальше — обычная загрузка, линию не убираем
        function leave(href) {
            leaving = true;
            window.location.href = href;
            return false;
        }
        const loadingTimer = setTimeout(() => document.body.classList.add('page-nav-loading'), LOADING_DELAY);

        try {
            let res;
            try {
                res = await fetch(target.href, {
                    method: opts.body ? 'POST' : 'GET',
                    body: opts.body,
                    signal: ctrl.signal,
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: { 'Accept': 'text/html' },
                });
            } catch (e) {
                if (opts.body && e.name !== 'AbortError') return submitFailed();
                throw e;
            }
            const finalUrl = new URL(res.url || target.href);
            const isHtml = (res.headers.get('content-type') || '').includes('text/html');
            // Форму повторно не отправляем и введённое не теряем.
            if (opts.body && (!res.ok || !isHtml)) return submitFailed();
            if (!res.ok || !isHtml) return leave(target.href);

            const html = await res.text();
            if (ctrl !== inflight) return false;
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const newContent = doc.getElementById('page-content');

            // Окно с анимацией (scenes.js :: Process) узнаёт ответ сервера и
            // доигрывает до смены страницы; true — об успехе оно уже сказало.
            const told = opts.onReply ? await opts.onReply(readFlashes(doc)) : false;
            if (ctrl !== inflight) return false;

            // В res.url якоря нет: берём из ссылки или из страницы (сервер
            // отправил заполнить ОКПО — /profile/organization#okpo).
            if (!finalUrl.hash) {
                finalUrl.hash = target.hash;
                if (finalUrl.pathname === '/profile/organization' && target.pathname.startsWith('/reports')) finalUrl.hash = '#okpo';
            }

            if (!newContent || !isAjaxUrl(finalUrl.href) || accountKey(doc) !== accountKey(document)) {
                // Сообщения сервер уже отдал в этом ответе и второй раз не
                // отдаст — сохраняем, чтобы они показались после загрузки.
                showFlashes(doc);
                return leave(finalUrl.href);
            }

            // Сервер вернул на ту же страницу с ошибкой (неверный код,
            // занятая почта): показываем причину, введённое не трогаем.
            const samePage = pageKey(finalUrl) === renderedKey;
            if (opts.body && !opts.refresh && samePage && readFlashes(doc).some(([category]) => category === 'error')) {
                refreshCsrf(doc);
                showFlashes(doc);
                return false;
            }

            // Скрипты прошлой страницы должны доработать до подмены.
            await swapDone;
            if (ctrl !== inflight) return false;

            const newUrl = finalUrl.pathname + finalUrl.search + finalUrl.hash;
            const current = window.location.pathname + window.location.search + window.location.hash;
            const savedScroll = (window.history.state && window.history.state.scrollY) || 0;
            const stayAt = (opts.body || opts.keepScroll) && samePage ? window.scrollY : null;
            // Списки отчётов запоминают фильтры и строку (ReturnPoint).
            // При «Назад» адрес уже сменился — запоминать нечего.
            if (opts.push !== false) document.dispatchEvent(new Event('page:leave'));

            // Адрес меняем ДО запуска скриптов страницы — они читают
            // фильтры из location.search.
            if (opts.push !== false && newUrl !== current) {
                saveScroll();
                window.history.pushState({ pageNav: true }, '', newUrl);
            } else {
                window.history.replaceState({ pageNav: true, scrollY: savedScroll }, '', newUrl);
            }
            renderedKey = pageKey(finalUrl);

            const swapping = swap(doc, newContent);
            swapDone = swapping.catch(() => {});
            await swapping;
            if (stayAt !== null) {
                restoreScroll(stayAt);
            } else if (opts.push === false) {
                restoreScroll(savedScroll);
            } else {
                window.scrollTo({ top: 0, behavior: 'instant' });
                scrollToHash();
            }
            if (!told) showFlashes(doc);
            return true;
        } catch (e) {
            if (e.name === 'AbortError') return false;
            console.error('[page-nav] navigation failed, falling back to full load:', e);
            return leave(opts.body ? window.location.href : target.href);
        } finally {
            clearTimeout(loadingTimer);
            if (ctrl === inflight) {
                inflight = null;
                document.body.classList.remove('page-nav-loading');
                if (!leaving) progress.done();
            }
        }
    }

    function submitFailed() {
        if (typeof messageFlash !== 'undefined') {
            messageFlash.addMessage('Не удалось отправить форму. Проверьте соединение и попробуйте ещё раз.', 'error');
        }
        return false;
    }

    // Отправить форму без перезагрузки. Кнопку, которой её отправили, сервер
    // видит по name/value — FormData её не добавляет. opts.refresh — показать
    // свежую страницу и при ошибке (кнопки статуса: вводить там нечего).
    async function submit(form, submitter, opts = {}) {
        if (form.dataset.sending) return false;
        form.dataset.sending = 'true';
        const button = submitter || form.querySelector('button[type="submit"]');
        const body = new FormData(form);
        if (submitter && submitter.name) body.append(submitter.name, submitter.value);
        if (button) button.disabled = true;
        try {
            return await go(form.getAttribute('action') || window.location.href, { body, refresh: opts.refresh, onReply: opts.onReply });
        } finally {
            delete form.dataset.sending;
            if (button) {
                button.disabled = false;
                button.classList.remove('is-loading');
            }
            // Страница осталась (ошибка) — скрипт формы возвращает её в исходный вид.
            form.dispatchEvent(new Event('nav-form:done'));
        }
    }

    // Обработчики самой формы (проверка полей, подтверждение) срабатывают
    // раньше и могут отменить отправку.
    document.addEventListener('submit', (e) => {
        const form = e.target.closest('form[data-nav-form]');
        if (!form || e.defaultPrevented || !document.getElementById('page-content')) return;
        e.preventDefault();
        submit(form, e.submitter);
    });

    document.addEventListener('click', (e) => {
        const item = e.target.closest('[data-nav-href]');
        if (!item) return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || e.shiftKey) window.open(item.dataset.navHref, '_blank');
        else go(item.dataset.navHref);
    });

    // Обычные ссылки <a href>. Обработчики самой страницы срабатывают
    // раньше и могут отменить переход.
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href]');
        if (!link || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
        if ((link.getAttribute('href') || '').startsWith('#') || !isAjaxUrl(link.href)) return;
        e.preventDefault();
        go(link.href);
    });

    // Средняя кнопка мыши — в новой вкладке, как у обычной ссылки.
    document.addEventListener('auxclick', (e) => {
        const item = e.button === 1 && e.target.closest('[data-nav-href]');
        if (!item) return;
        e.preventDefault();
        window.open(item.dataset.navHref, '_blank');
    });

    // «Назад»/«Вперёд» между страницами. Переключения внутри страницы
    // (раздел отчёта, статус, вопрос в «Помощи») обрабатывает она сама.
    window.addEventListener('popstate', () => {
        if (pageKey(window.location) === renderedKey) {
            // «Назад» во время загрузки другой страницы — остаёмся здесь.
            if (inflight) inflight.abort();
            return;
        }
        if (isAjaxUrl(window.location.href)) go(window.location.href, { push: false });
        else window.location.reload();
    });

    // Возврат из кэша браузера: линия осталась от обычного перехода.
    window.addEventListener('pageshow', (e) => { if (e.persisted) progress.hide(); });

    // Скрипты первой страницы (она открыта обычной загрузкой).
    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('#page-content script[src]').forEach((s) => executedScripts.add(scriptKey(s.src)));
        showFlashes(document);
    });

    window.PageNav = {
        go,
        submit,
        refresh: () => go(window.location.href.split('#')[0], { keepScroll: true }),
    };
})();
