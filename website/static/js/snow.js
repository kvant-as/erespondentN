/* Новогодний режим ErespondentN: редкие крупные кристаллы, которые медленно
 * сносит ветром, и сугроб на подвале. Снег идёт ПОД содержимым и бледнеет к
 * середине экрана, поэтому таблицы, формы и текст он не закрывает.
 * В enPlans снег другой — мелкие точки и звёздочки по всему экрану.
 * Включён, пока пользователь его не выключит; выбор хранится в localStorage
 * ('erespondent-newyear' = 'on' | 'off'), переключатель — [data-newyear-toggle]
 * в меню пользователя (#user-navigation) и в админке. Стили canvas — inline:
 * скрипт подключается и в админке (eres-admin), где base.css сайта нет. */
(function () {
  'use strict';

  var KEY = 'erespondent-newyear';
  var SPRITE = 128;
  var WIND = 9;
  var canvas = null, ctx = null, flakes = [], sprites = [], raf = 0, last = 0;
  var w = 0, h = 0, dpr = 1;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');

  function isOn() {
    try { return localStorage.getItem(KEY) !== 'off'; } catch (e) { return true; }
  }

  function rand(a, b) { return a + Math.random() * (b - a); }

  // Три рисунка кристалла: [доля луча, длина веточек] и кольцо в центре.
  var SHAPES = [
    { twigs: [[0.45, 0.26], [0.7, 0.18]], ring: 0.2 },
    { twigs: [[0.32, 0.18], [0.54, 0.26], [0.76, 0.16]], ring: 0 },
    { twigs: [[0.62, 0.3]], ring: 0.36 }
  ];

  function makeSprite(shape) {
    var c = document.createElement('canvas');
    c.width = c.height = SPRITE;
    var g = c.getContext('2d'), r = SPRITE / 2 - 6;
    g.translate(SPRITE / 2, SPRITE / 2);
    g.strokeStyle = '#4f9fd4';
    g.lineWidth = 4;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    for (var i = 0; i < 6; i++) {
      g.moveTo(0, 0);
      g.lineTo(0, -r);
      shape.twigs.forEach(function (t) {
        var y = -r * t[0], d = r * t[1];
        g.moveTo(-d * 0.87, y - d * 0.5);
        g.lineTo(0, y);
        g.lineTo(d * 0.87, y - d * 0.5);
      });
      if (shape.ring) {
        g.moveTo(0, -r * shape.ring);
        g.lineTo(r * shape.ring * 0.87, -r * shape.ring * 0.5);
      }
      g.rotate(Math.PI / 3);
    }
    g.stroke();
    return c;
  }

  function makeFlake(anywhere) {
    var size = rand(14, 38);
    return {
      x: rand(-w * 0.15, w),
      y: anywhere ? rand(0, h) : -size,
      size: size,
      sprite: sprites[Math.floor(rand(0, sprites.length))],
      // Крупные ближе: падают быстрее и заметнее мелких.
      vy: 8 + size * 0.45,
      sway: rand(4, 10),
      phase: rand(0, Math.PI * 2),
      rot: rand(0, Math.PI),
      vr: rand(-0.18, 0.18),
      alpha: 0.2 + size / 95
    };
  }

  function count() {
    return Math.max(12, Math.min(34, Math.round((w * h) / 42000)));
  }

  // Содержимое стоит посередине: там кристаллы почти прозрачные.
  function visibility(x) {
    if (w <= 768) return 0.45;
    var side = Math.min(1, Math.abs(x - w / 2) / (w / 2));
    return 0.25 + 0.75 * Math.pow(side, 3);
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var need = count();
    while (flakes.length < need) flakes.push(makeFlake(true));
    flakes.length = need;
    draw(0);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.phase += dt * 0.5;
      f.y += f.vy * dt;
      f.x += (WIND + Math.sin(f.phase) * f.sway) * dt;
      f.rot += f.vr * dt;
      if (f.y - f.size > h || f.x - f.size > w) f = flakes[i] = makeFlake(false);
      ctx.save();
      ctx.globalAlpha = f.alpha * visibility(f.x);
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rot);
      ctx.drawImage(f.sprite, -f.size / 2, -f.size / 2, f.size, f.size);
      ctx.restore();
    }
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    // Не чаще ~30 кадров в секунду: под «стеклом» шапки браузер размывает
    // каждый кадр заново.
    if (last && t - last < 30) return;
    var dt = last ? Math.min((t - last) / 1000, 0.05) : 0;
    last = t;
    draw(dt);
  }

  function run() {
    if (raf || document.hidden || still.matches) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function start() {
    if (!canvas) {
      sprites = SHAPES.map(makeSprite);
      canvas = document.createElement('canvas');
      canvas.className = 'snow-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;' +
        'pointer-events:none;z-index:-1;';
      document.body.appendChild(canvas);
      ctx = canvas.getContext('2d');
      window.addEventListener('resize', function () { if (isOn()) resize(); });
    }
    canvas.style.display = '';
    flakes = [];
    resize();
    run();
  }

  function stop() {
    pause();
    if (canvas) canvas.style.display = 'none';
  }

  function apply(on) {
    on ? start() : stop();
    // Сугроб на подвале — base.css.
    document.documentElement.classList.toggle('newyear', on);
    document.querySelectorAll('[data-newyear-toggle]').forEach(function (el) {
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (!isOn() || !canvas) return;
    document.hidden ? pause() : run();
  });

  // Делегирование на фазе перехвата (capture): переключатель не заглушит
  // stopPropagation в обработчиках меню.
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-newyear-toggle]');
    if (!btn) return;
    var on = !isOn();
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (err) {}
    apply(on);
  }, true);

  function init() { apply(isOn()); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
