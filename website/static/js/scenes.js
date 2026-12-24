/* Объёмные сцены: контроль, согласование, отправка,
   проверка сертификата, экспорт. Обычные блоки с CSS 3D, библиотека не нужна.
   Стили и движение — css/scenes.css.

   Scenes.html(имя)          — разметка сцены
   Process.submit(form, …)   — отправить форму, пока идёт сцена
   Process.download(form, …) — скачать файл, пока идёт сцена

   Плоскость пола — X вправо, Y к зрителю, Z вверх. */
window.Scenes = (function () {
    'use strict';

    const vars = (o) => Object.entries(o).map(([k, v]) => `--${k}:${typeof v === 'number' ? v + 'px' : v}`).join(';');

    // Коробка стоит на точке (x, y, z). Зритель видит верх и две стены,
    // остальные грани нужны только тому, что вращается (full).
    function box(w, d, h, { x = 0, y = 0, z = 0, cls = '', full = false } = {}) {
        const faces = full ? 'tswenb' : 'tsw';
        return `<div class="s3-box ${cls}" style="${vars({ w, d, h, x, y, z })}">${
            [...faces].map((f) => `<i class="s3-${f}"></i>`).join('')}</div>`;
    }

    // Цилиндр — призма из узких граней, свет падает слева.
    function cylinder(r, h, { x = 0, y = 0, z = 0, cls = '', sides = 20 } = {}) {
        const w = (2 * r * Math.tan(Math.PI / sides)).toFixed(2);
        let faces = '';
        for (let i = 0; i < sides; i++) {
            const a = 360 / sides * i;
            // Грань, повёрнутая от зрителя, не видна ни при каком повороте сцены.
            const toViewer = Math.cos((a - 42) * Math.PI / 180);
            if (toViewer < -0.35) continue;
            const light = Math.round(50 + 50 * Math.cos((a - 78) * Math.PI / 180));
            faces += `<i style="width:${w}px;margin-left:-${w / 2}px;--a:${a}deg;--light:${light}%"></i>`;
        }
        return `<div class="s3-cyl ${cls}" style="${vars({ r, h, x, y, z })}">${faces}<b></b></div>`;
    }

    const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const badge = (text) => `<div class="s3-badge">${CHECK}<span>${text}</span></div>`;
    const stage = (name, world, extra = '') =>
        `<div class="s3 s3--${name}" aria-hidden="true"><div class="s3-world">${world}</div>${extra}</div>`;

    const scenes = {
        // Рамка едет над листом и проверяет строку за строкой.
        control() {
            const rows = [0, 1, 2, 3, 4].map((i) => `<li style="--i:${i}"><span></span><em>${CHECK}</em></li>`).join('');
            return stage('control', `
                <div class="s3-ground"></div>
                ${box(150, 190, 8, { z: -8, cls: 's3-paper' })}
                <ul class="s3-rows">${rows}</ul>
                <div class="s3-gate">
                    ${box(8, 10, 62, { x: 88, cls: 'is-blue' })}
                    <div class="s3-curtain"></div>
                    ${box(8, 10, 62, { x: -88, cls: 'is-blue' })}
                    ${box(184, 10, 8, { z: 62, cls: 'is-blue' })}
                </div>`, badge('Контроль'));
        },

        // Штамп висит над листом и опускается, когда сервер ответил.
        agree() {
            return stage('agree', `
                <div class="s3-ground"></div>
                ${box(150, 190, 8, { z: -8, cls: 's3-paper' })}
                <ul class="s3-rows"><li><span></span></li><li><span></span></li><li><span></span></li></ul>
                <div class="s3-imprint">Согласовано</div>
                <div class="s3-stamp-shadow"></div>
                <div class="s3-stamp">
                    ${box(112, 48, 10, { cls: 'is-dark' })}
                    ${box(104, 42, 12, { z: 10, cls: 'is-blue' })}
                    ${cylinder(9, 34, { z: 22, cls: 'is-handle' })}
                    ${cylinder(19, 16, { z: 56, cls: 'is-handle' })}
                </div>`);
        },

        // Лист уходит в конверт, конверт закрывается и улетает.
        send() {
            return stage('send', `
                <div class="s3-letter">
                    <div class="s3-letter-back"></div>
                    <div class="s3-letter-sheet"><i></i><i></i><i></i><i></i></div>
                    <div class="s3-letter-pocket"></div>
                    <div class="s3-letter-flap"></div>
                    <div class="s3-letter-seal">${CHECK}</div>
                </div>`, `<div class="s3-wind"><i></i><i></i><i></i></div>${badge('Отправлено')}`);
        },

        // Отмена решения: конверт прилетает обратно и открывается.
        recall() {
            return stage('recall', `
                <div class="s3-letter">
                    <div class="s3-letter-back"></div>
                    <div class="s3-letter-sheet"><i></i><i></i><i></i><i></i></div>
                    <div class="s3-letter-pocket"></div>
                    <div class="s3-letter-flap"></div>
                    <div class="s3-letter-seal">${CHECK}</div>
                </div>`);
        },

        // Сертификат поворачивается под лучом, вокруг — кольцо проверки.
        cert() {
            return stage('cert', `
                <div class="s3-ring s3-ring--back"></div>
                <div class="s3-cert">
                    <div class="s3-cert-side"></div><div class="s3-cert-side"></div><div class="s3-cert-side"></div>
                    <div class="s3-cert-face"><i></i><i></i><i></i><b>${CHECK}</b><u></u></div>
                </div>
                <div class="s3-ring"></div>`);
        },

        // Excel: ячейки поднимаются волной и складываются в таблицу.
        xlsx() {
            let cells = '';
            for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
                cells += `<div class="s3-cell" style="--x:${(c - 2) * 38}px;--y:${(r - 1.5) * 34}px;--i:${r + c}">${
                    box(35, 31, 10, { cls: r === 0 || c === 0 ? 'is-green' : 'is-cell' })}</div>`;
            }
            return stage('xlsx', `<div class="s3-ground"></div>${cells}`, badge('.xlsx'));
        },

        // DBF: база данных собирается из дисков.
        dbf() {
            const disks = [0, 1, 2, 3].map((i) => `<div class="s3-disk" style="--i:${i}">${cylinder(62, 22, { cls: 'is-disk', sides: 28 })}</div>`).join('');
            return stage('dbf', `<div class="s3-ground"></div>${disks}`, badge('.dbf'));
        },

        // XML: между скобками тега появляются вложенные строки.
        xml() {
            const bracket = (side) => `<div class="s3-bracket s3-bracket--${side}">${
                box(15, 66, 20, { cls: 'is-blue', full: true })}${box(15, 66, 20, { cls: 'is-blue', full: true })}</div>`;
            const tags = [[0, 62], [1, 46], [2, 54], [1, 40], [0, 62]]
                .map(([level, w], i) => `<li style="--i:${i};--level:${level};--w:${w}px"></li>`).join('');
            return stage('xml', `${bracket('left')}<ul class="s3-tags">${tags}</ul>${bracket('right')}`, badge('.xml'));
        },
    };

    return { box, cylinder, html: (name) => (scenes[name] ? scenes[name]() : '') };
})();

window.Process = (function () {
    'use strict';

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let current = null;

    /* Окно с анимацией. Завершающая часть сцены идёт только после ответа
       сервера, поэтому «готово» никогда не показывается раньше времени. */
    function open({ scene, title, doneTitle }) {
        const root = document.createElement('div');
        root.className = 'process';
        root.innerHTML = `<div class="process-card">${Scenes.html(scene)}<p class="process-title" role="status"></p></div>`;
        const label = root.querySelector('.process-title');
        document.body.appendChild(root);
        // Текст ставим после вставки, иначе программа чтения его не прочтёт.
        requestAnimationFrame(() => { root.classList.add('is-open'); label.textContent = title; });
        // Отправка идёт сразу после проверки сертификата — её сцена короче.
        const short = scene === 'send' || scene === 'recall';
        const shown = sleep(reduced() ? 500 : short ? 1000 : 1900);
        return current = {
            ready: () => shown,
            async done() {
                root.querySelector('.s3').classList.add('is-done');
                label.textContent = doneTitle;
                await sleep(reduced() ? 900 : short ? 1200 : 1700);
            },
            close() {
                if (current !== this) return;
                current = null;
                root.classList.remove('is-open');
                setTimeout(() => root.remove(), 250);
            },
        };
    }

    // Кнопка статуса: форма уходит без перезагрузки (page-nav.js). Ошибку
    // показывает обычное сообщение страницы, успех — сама сцена.
    async function submit(form, options) {
        if (current) return false;
        const view = open(options);
        try {
            return await PageNav.submit(form, options.submitter || null, {
                refresh: options.refresh !== false,
                onReply: async (flashes) => {
                    const ok = flashes.some(([category]) => /^succ/.test(category)) &&
                        !flashes.some(([category]) => category === 'error');
                    await view.ready();
                    if (ok) await view.done(); else view.close();
                    return ok;
                },
            });
        } finally {
            view.close();
        }
    }

    function fileName(response, fallback) {
        const header = response.headers.get('content-disposition') || '';
        const utf = header.match(/filename\*=UTF-8''([^;]+)/i);
        const plain = header.match(/filename="?([^";]+)"?/i);
        try { return utf ? decodeURIComponent(utf[1]) : (plain ? plain[1].trim() : fallback); } catch (e) { return fallback; }
    }

    async function download(form, options) {
        if (current) return;
        const view = open(options);
        const fail = (message) => messageFlash.addMessage(message, 'error');
        try {
            const [response] = await Promise.all([
                fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'same-origin' }),
                view.ready(),
            ]);
            // Вместо файла сервер вернул страницу: нет доступа, закончилась сессия.
            if (!response.ok || (response.headers.get('content-type') || '').includes('text/html')) {
                fail('Не удалось сформировать файл. Обновите страницу и попробуйте ещё раз.');
                return;
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName(response, `report.${options.scene}`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            await view.done();
        } catch (error) {
            console.error('[process] download failed:', error);
            fail('Не удалось скачать файл. Проверьте соединение и попробуйте ещё раз.');
        } finally {
            view.close();
        }
    }

    return { submit, download };
})();

