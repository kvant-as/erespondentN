/* «Помощь» → «Статусы отчетов»: объёмный путь отчёта. Лист едет по площадкам,
   на каждой видно, что с ним происходит. Сначала показ идёт сам; любая кнопка
   под сценой его останавливает и ведёт отчёт по шагам.
   Блоки — scenes.js, стили — css/scenes.css (.path3d). */
(function () {
    'use strict';

    const root = document.getElementById('status-path');
    if (!root) return;

    const { box, cylinder } = Scenes;
    // act: [надпись, куда идёт отчёт]; первая кнопка — основная.
    const STEPS = [
        { x: -420, y: 0, title: 'Организация заполняет отчёт', text: 'Продукцию и данные можно добавлять и менять. Когда всё готово, нажмите «Контроль».',
          act: [['Контроль', 1]] },
        { x: -260, y: 0, title: 'Система проверила отчёт', text: 'Ошибок нет. Сверьте данные с руководителем и нажмите «Согласовать». Любое изменение данных вернёт отчёт в «Заполнение».',
          act: [['Согласовать', 2], ['Изменить данные', 0]] },
        { x: -100, y: 0, title: 'Отчёт согласован', text: 'Нажмите «Отправить» и подпишите отчёт ЭЦП. Любое изменение данных вернёт его в «Заполнение».',
          act: [['Отправить', 3], ['Изменить данные', 0]] },
        { x: 90, y: 0, title: 'Аудитор рассматривает отчёт', text: 'Редактировать отчёт нельзя. Пока решения нет, отправку можно отменить — отчёт вернётся в «Заполнение».',
          act: [['Одобрить', 4], ['Вернуть с замечаниями', 5], ['К удалению', 6], ['Отменить отправку', 0]] },
        { x: 300, y: -125, title: 'Отчёт одобрен', text: 'Проверка пройдена, больше ничего делать не нужно.',
          act: [['Показать сначала', 0]] },
        { x: 300, y: 0, title: 'Аудитор нашёл ошибки', text: 'Они описаны в квитанции. Исправьте данные — отчёт вернётся в «Заполнение», и его нужно будет отправить снова.',
          act: [['Исправить данные', 0]] },
        { x: 300, y: 125, title: 'Отчёт нельзя исправить', text: 'Причина указана в квитанции. Создайте новый отчёт за этот период.',
          act: [['Показать сначала', 0]] },
    ];
    const FLOOR = 0, PAD = 12;
    const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const field = (name) => root.querySelector(`[data-path="${name}"]`);
    const stage = field('stage');
    const at = (i, html, cls) => `<div class="s3-group path3d-tool ${cls}" data-tool="${i}" style="--x:${STEPS[i].x}px;--y:${STEPS[i].y}px;--z:${PAD}px">${html}</div>`;

    const lines = [
        ['1', 'M-420 0H-260'], ['2', 'M-260 0H-100'], ['3', 'M-100 0H90'],
        ['4', 'M90 0H190V-125H300'], ['5', 'M90 0H300'], ['6', 'M90 0H190V125H300'],
    ].map(([to, d]) => `<path data-line="${to}" d="${d}"/>`).join('');

    stage.innerHTML = `<div class="s3 s3--path"><div class="s3-world">
        ${box(500, 190, 14, { x: -260, z: -14, cls: 'path3d-zone' })}
        ${box(420, 400, 14, { x: 215, z: -14, cls: 'path3d-zone is-auditor' })}
        <div class="path3d-floor-text" style="--x:-500px;--y:70px">У организации</div>
        <div class="path3d-floor-text" style="--x:15px;--y:175px">У аудитора</div>
        <svg class="path3d-lines" viewBox="-520 -210 1040 420">${lines}</svg>
        ${STEPS.map((s, i) => box(106, 106, PAD, { x: s.x, y: s.y, z: FLOOR, cls: `path3d-pad path3d-pad--${i}` })).join('')}
        ${at(0, `<div class="path3d-pencil">${cylinder(5, 50, { z: 12, cls: 'is-pencil', sides: 8 })}${cylinder(3, 12, { cls: 'is-dark', sides: 8 })}</div>`, '')}
        ${at(1, `<div class="path3d-gate">${box(6, 8, 50, { x: 56, cls: 'is-blue' })}<div class="path3d-curtain"></div>${box(6, 8, 50, { x: -56, cls: 'is-blue' })}${box(118, 8, 6, { z: 50, cls: 'is-blue' })}</div>`, '')}
        ${at(2, `<div class="path3d-stamp">${box(76, 34, 8, { cls: 'is-dark' })}${box(70, 30, 9, { z: 8, cls: 'is-blue' })}${cylinder(7, 24, { z: 17, cls: 'is-handle' })}${cylinder(14, 12, { z: 41, cls: 'is-handle' })}</div>`, '')}
        ${at(3, '<div class="path3d-lens"><i></i><i></i><i></i><b></b></div>', '')}
        <div class="path3d-token"><div class="path3d-hop">
            ${box(66, 84, 5, { cls: 's3-paper' })}
            <div class="path3d-sheet">
                <div class="path3d-rows">${[72, 54, 64, 46].map((w, i) => `<div style="--w:${w}%;--i:${i}"><span></span><em>${CHECK}</em></div>`).join('')}</div>
                <b class="path3d-mark">Согласовано</b><u class="path3d-ecp">ЭЦП</u>
            </div>
        </div></div>
        ${STEPS.map((s, i) => `<div class="path3d-label${i > 3 ? ' is-side' : ''}" data-label="${i}" style="--x:${i > 3 ? s.x + 62 : s.x}px;--y:${i > 3 ? s.y : s.y - 36}px;--z:${i > 3 ? 36 : i === 2 ? 148 : 128}px"></div>`).join('')}
    </div></div>`;

    // Плашки статусов — те же, что в отчётах: сервер отдал их в <template>.
    [...field('badges').content.children].forEach((badge, i) => root.querySelector(`[data-label="${i}"]`).append(badge.cloneNode(true)));

    const token = root.querySelector('.path3d-token');
    const hop = root.querySelector('.path3d-hop');
    const world = root.querySelector('.s3-world');
    const toggle = field('toggle');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let step = 0, playing = !reduced, visible = false, lap = 0, timer = null;

    function fit() {
        const width = stage.clientWidth;
        if (!width) return;
        const size = Math.min(1.1, Math.max(0.78, width / 1130));
        // Узкий экран: масштаб не мельчим, а ведём сцену за отчётом.
        const follow = width / 1130 < 0.78;
        const from = STEPS[step].x + (step > 3 ? 40 : 0);
        world.style.setProperty('--size', size);
        world.style.setProperty('--cam', `${follow ? -from : -5}px`);
        world.style.setProperty('--cam-y', `${follow ? -STEPS[step].y * 0.7 : 0}px`);
    }

    function show(next) {
        const back = next < step;
        step = next;
        const s = STEPS[step];
        root.dataset.step = step;
        // Отметки на листе копятся по дороге; решение аудитора их не снимает.
        root.dataset.passed = Math.min(step, 3);
        token.style.transform = `translate3d(${s.x}px, ${s.y}px, ${PAD}px)`;
        hop.classList.remove('is-hop');
        if (!back || !reduced) { void hop.offsetWidth; hop.classList.add('is-hop'); }
        root.querySelectorAll('[data-line]').forEach((line) => {
            const to = Number(line.dataset.line);
            line.classList.toggle('is-past', to <= 3 ? to <= step : to === step);
        });
        root.querySelectorAll('[data-label]').forEach((l) => l.classList.toggle('is-current', Number(l.dataset.label) === step));
        root.querySelectorAll('[data-tool]').forEach((t) => t.classList.toggle('is-active', Number(t.dataset.tool) === step));
        root.querySelectorAll('.path3d-pad').forEach((p, i) => p.classList.toggle('is-current', i === step));
        field('title').textContent = s.title;
        field('text').textContent = s.text;
        field('actions').replaceChildren(...s.act.map(([label, to], i) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = i ? 'app-btn app-btn--secondary' : 'app-btn';
            button.textContent = label;
            button.addEventListener('click', () => { play(false); show(to); field('actions').querySelector('button').focus({ preventScroll: true }); });
            return button;
        }));
        fit();
    }

    function tick() {
        clearTimeout(timer);
        if (!playing || !visible) return;
        timer = setTimeout(() => {
            if (!root.isConnected) return;
            if (step < 3) show(step + 1);
            else if (step === 3) show(4 + lap++ % 3);
            else show(0);
            tick();
        }, step > 3 ? 4200 : 3600);
    }

    function play(on) {
        playing = on;
        toggle.textContent = on ? 'Остановить показ' : 'Показать весь путь';
        // Пока показ идёт сам, программе чтения не сообщаем каждый шаг.
        field('caption').setAttribute('aria-live', on ? 'off' : 'polite');
        tick();
    }

    toggle.addEventListener('click', () => {
        const on = !playing;
        if (on && step > 3) show(0);
        play(on);
    });
    new ResizeObserver(fit).observe(stage);
    new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        root.classList.toggle('is-paused', !visible);
        tick();
    }).observe(stage);

    show(0);
    play(playing);
})();
