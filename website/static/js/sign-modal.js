/* Окно «Проверка ЭЦП» перед отправкой отчёта (#SentModal, base.html): выбор
   способа → файл сертификата → проверка на сервере → отправка. Как в enPlans.
   «Аппаратный ключ» пока выключен. Файл проверяется дважды: здесь, чтобы
   сразу показать причину отказа, и при самой отправке (views.sent_version). */
window.SignModal = (function () {
    'use strict';

    let checkId = 0;   // ответ на устаревшую проверку ничего не отправляет
    const modal = () => document.getElementById('SentModal');
    const part = (name) => modal().querySelector(`[data-sign="${name}"]`);

    function versionId() {
        const fixed = document.getElementById('report-id-null').value.trim();
        const row = document.querySelector('.report_row.active-report');
        return fixed || (row && row.dataset.versionId) || '';
    }

    function showSlide(name) {
        modal().querySelectorAll('[data-sign-slide]').forEach((s) => { s.hidden = s.dataset.signSlide !== name; });
    }

    // 'empty' — зона выбора, 'picked' — карточка файла, 'checking' — сцена,
    // 'error' — карточка файла и причина отказа.
    function setView(view) {
        const checking = view === 'checking';
        part('label').hidden = checking;
        part('drop').hidden = view !== 'empty';
        part('file').hidden = view === 'empty' || checking;
        part('file').classList.toggle('is-error', view === 'error');
        part('checking').hidden = !checking;
        part('scene').innerHTML = checking ? Scenes.html('cert') : '';
        part('error').hidden = view !== 'error';
        part('note').hidden = checking || view === 'error';
        part('actions').hidden = checking;
        part('check').disabled = view === 'empty';
        part('check').querySelector('span').textContent = view === 'error' ? 'Проверить ещё раз' : 'Проверить ЭЦП';
    }

    function fileChanged() {
        checkId += 1;
        const file = part('input').files[0];
        part('name').textContent = file ? file.name : '';
        part('name').title = file ? file.name : '';
        part('size').textContent = file ? `${Math.max(1, Math.round(file.size / 1024))} КБ` : '';
        setView(file ? 'picked' : 'empty');
    }

    function clearFile() {
        part('input').value = '';
        fileChanged();
    }

    function open() {
        if (!versionId()) return;
        clearFile();
        showSlide('choice');
        modal().classList.add('active');
    }

    function close() {
        checkId += 1;
        modal().classList.remove('active');
    }

    function showError(title, text) {
        part('error-title').textContent = title;
        part('error-text').textContent = text;
        setView('error');
    }

    async function check() {
        const form = document.getElementById('sentForm');
        const id = versionId();
        const mine = checkId += 1;
        const stale = () => mine !== checkId || !modal() || !modal().classList.contains('active');
        const body = new FormData(form);
        part('status').textContent = 'Проверка сертификата…';
        setView('checking');
        try {
            const [response] = await Promise.all([
                fetch(`/verify-certificate/${id}`, { method: 'POST', body, credentials: 'same-origin' }),
                new Promise((resolve) => setTimeout(resolve, 600)),
            ]);
            const data = await response.json();
            if (stale()) return;
            if (!response.ok || !data.valid) {
                showError('Сертификат не прошёл проверку', data.error || 'Выберите другой файл.');
                return;
            }
            part('checking').classList.add('is-ok');
            part('scene').firstElementChild.classList.add('is-done');
            part('status').textContent = `${data.owner}, действует до ${data.valid_to}`;
            await new Promise((resolve) => setTimeout(resolve, 700));
            if (stale()) return;
            close();
            form.setAttribute('action', `/send-version/${id}`);
            Process.submit(form, { scene: 'send', title: 'Отправляем отчёт…', doneTitle: 'Отчёт отправлен на проверку' });
        } catch (error) {
            console.error('[sign] certificate check error', error);
            if (!stale()) showError('Не удалось проверить сертификат', 'Проверьте соединение и попробуйте ещё раз.');
        } finally {
            const box = modal() && part('checking');
            if (box) box.classList.remove('is-ok');
        }
    }

    onPage(function () {
        if (!modal()) return;
        modal().querySelector('.close').addEventListener('click', close);
        modal().addEventListener('click', (event) => { if (event.target === modal()) close(); });
        part('cert').addEventListener('click', () => { showSlide('cert'); part('input').focus({ preventScroll: true }); });
        part('back').addEventListener('click', () => { clearFile(); showSlide('choice'); });
        part('remove').addEventListener('click', clearFile);
        part('input').addEventListener('change', fileChanged);
        part('check').addEventListener('click', check);
        const drop = part('drop');
        drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('drag-over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));
        drop.addEventListener('drop', (event) => {
            event.preventDefault();
            drop.classList.remove('drag-over');
            if (!event.dataTransfer.files.length) return;
            const one = new DataTransfer();
            one.items.add(event.dataTransfer.files[0]);
            part('input').files = one.files;
            fileChanged();
        });
    });

    // Кнопки «Отправить» перерисовываются вместе со статусом отчёта.
    return { bind: (button) => button && button.addEventListener('click', () => { if (button.style.opacity !== '0.5') open(); }) };
})();
