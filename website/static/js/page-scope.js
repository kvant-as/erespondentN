/* Обработчики, которые скрипты страницы вешают на document и window.

   При переходах без перезагрузки (page-nav.js) document и window остаются
   прежними, поэтому такие обработчики надо снимать при уходе — иначе после
   возврата клик или отправка формы сработают дважды. Для этого каждому
   передаётся signal текущей страницы. Как в enPlans.

   Подключается в base.html ДО #page-content и сразу отслеживает первую
   страницу (она открыта обычной загрузкой); после #page-content вызывается
   PageScope.endFirst(). Дальше им пользуются page-nav.js и base.js. */
window.PageScope = (function () {
    'use strict';

    const LATE = [[document, 'DOMContentLoaded'], [window, 'load']];
    let current = new AbortController();

    function run(listener, target, event) {
        if (typeof listener === 'function') listener.call(target, event);
        else if (listener && typeof listener.handleEvent === 'function') listener.handleEvent(event);
    }

    // До вызова release() обработчики на document/window получают signal
    // страницы, а DOMContentLoaded и load отдаются в onLate(listener, target, type).
    // Вызовы могут быть вложенными: release() возвращает предыдущий перехват.
    function capture(onLate) {
        const signal = current.signal;
        const add = EventTarget.prototype.addEventListener;
        const previous = LATE.map(([target]) => Object.getOwnPropertyDescriptor(target, 'addEventListener'));
        LATE.forEach(([target, lateType]) => {
            target.addEventListener = function (type, listener, options) {
                if (type === lateType) {
                    onLate(listener, target, type);
                    return;
                }
                const opts = typeof options === 'boolean' ? { capture: options } : Object.assign({}, options);
                if (!opts.signal) opts.signal = signal;
                add.call(this, type, listener, opts);
            };
        });
        return function release() {
            LATE.forEach(([target], i) => {
                delete target.addEventListener;
                if (previous[i]) Object.defineProperty(target, 'addEventListener', previous[i]);
            });
        };
    }

    // Выполнить код страницы: всё, что он повесит на document и window,
    // снимется при уходе с неё.
    function runInPage(fn) {
        const release = capture((late, target, type) => run(late, target, new Event(type)));
        try { fn(); } finally { release(); }
    }

    // Уход со страницы: снять её обработчики и начать новую.
    function next() {
        current.abort();
        current = new AbortController();
    }

    // Обычная загрузка: DOMContentLoaded ждём как всегда, но то, что повесят
    // внутри него, тоже относится к первой странице.
    const endFirst = capture((listener, target, type) => {
        EventTarget.prototype.addEventListener.call(target, type, (event) => {
            runInPage(() => run(listener, target, event));
        });
    });

    return { capture, run, runInPage, next, endFirst, signal: () => current.signal };
})();
