document.addEventListener('DOMContentLoaded', function() {
    var previousfuelRow = null;
    var selectedfuelId = null;
    var contextMenu_report = document.getElementById('contextMenu_report');
    var remove_section = document.getElementById('remove_section');
    var link_changefuel_modal = document.getElementById('link_changefuel_modal');
    var longPressTimer = null;
    var LONG_PRESS_DELAY = 500;
    var isLongPress = false;

    // ------------------------------------------------------------------
    //  Вспомогательное
    // ------------------------------------------------------------------
    function notify(message, ok) {
        if (typeof messageFlash !== 'undefined' && message) {
            messageFlash.addMessage(message, ok ? 'success' : 'error');
        } else if (message && !ok) {
            alert(message);
        }
    }

    // Форма Добавить/Редактировать/Удалить раньше делала обычный POST с
    // редиректом — вся страница перезагружалась и позиция прокрутки в
    // длинной таблице сбрасывалась. Теперь запрос уходит через fetch, а
    // обновляется только тело таблицы (см. refreshSectionsTable). На время
    // операции держим прокрутку "прибитой" — снятие фокуса с кнопки/закрытие
    // модалки в некоторых браузерах само прокручивает страницу к началу.
    async function withScrollPreserved(fn) {
        var scrollY = window.scrollY;
        var active = true;
        var onScroll = function() {
            if (active && window.scrollY !== scrollY) window.scrollTo(0, scrollY);
        };
        window.addEventListener('scroll', onScroll);
        try {
            return await fn();
        } finally {
            if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
            setTimeout(function() {
                active = false;
                window.removeEventListener('scroll', onScroll);
            }, 1500);
        }
    }

    async function ajaxSubmit(form, onSuccess) {
        return await withScrollPreserved(async function() {
            var submitBtn = form.querySelector('button[type="submit"]');
            var wasDisabled = submitBtn ? submitBtn.disabled : null;
            if (submitBtn) submitBtn.disabled = true;
            try {
                var resp = await fetch(form.action, {
                    method: 'POST',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    body: new FormData(form)
                });
                var json = null;
                try { json = await resp.json(); } catch (e) { json = null; }

                if (json && typeof json.success === 'boolean') {
                    notify(json.message, json.success);
                    if (json.success && typeof onSuccess === 'function') {
                        await onSuccess();
                    }
                    return json.success;
                }
                // Ответ не JSON (напр. редирект авторизации) — ведём себя как раньше.
                PageNav.refresh();
                return false;
            } catch (e) {
                console.error('[report] ajaxSubmit error', e);
                notify('Не удалось выполнить операцию', false);
                return false;
            } finally {
                if (submitBtn) submitBtn.disabled = wasDisabled;
            }
        });
    }

    function currentReportRoute() {
        var table = document.getElementById('fuel-table-report');
        if (table && table.dataset.reportType && table.dataset.versionId) {
            return { type: table.dataset.reportType, id: table.dataset.versionId };
        }
        var m = window.location.pathname.match(/\/(?:reports|audit-area)\/(fuel|heat|electro)\/(\d+)/);
        return m ? { type: m[1], id: m[2] } : null;
    }

    // Перерисовывает только тело таблицы раздела и заново навешивает
    // обработчики строк — узлы строк каждый раз новые.
    async function refreshSectionsTable() {
        var route = currentReportRoute();
        var tbody = document.getElementById('sections-tbody');
        if (!route || !tbody) return;
        try {
            var resp = await fetch('/reports/' + route.type + '/' + route.id + '/partial/rows', {
                headers: { 'X-Requested-With': 'XMLHttpRequest' }
            });
            if (!resp.ok) return;
            tbody.innerHTML = await resp.text();
        } catch (e) {
            console.error('[report] refreshSectionsTable error', e);
            return;
        }
        selectedfuelId = null;
        previousfuelRow = null;
        if (remove_section) remove_section.disabled = true;
        if (link_changefuel_modal) link_changefuel_modal.disabled = true;
        bindSectionRows();
        syncPodRowActions();
        refreshReportStatus();
    }

    // ------------------------------------------------------------------
    //  Выбор строки + контекстное меню
    // ------------------------------------------------------------------
    function showContextMenu(event, row, index) {
        event.preventDefault();
        if (!contextMenu_report) return;
        if (row.dataset.id) {
            if (!row.classList.contains('active-report')) {
                selectRow(row, index);
            }

            var pageX, pageY;
            if (event.touches) {
                pageX = event.touches[0].pageX;
                pageY = event.touches[0].pageY;
            } else {
                pageX = event.pageX;
                pageY = event.pageY;
            }

            contextMenu_report.style.top = pageY + 'px';
            contextMenu_report.style.display = 'flex';
            // Не выпускаем меню за правый край экрана.
            var maxLeft = window.scrollX + document.documentElement.clientWidth - contextMenu_report.offsetWidth - 8;
            contextMenu_report.style.left = Math.max(8, Math.min(pageX, maxLeft)) + 'px';

            if (navigator.vibrate) {
                navigator.vibrate(50);
            }
        }
    }

    function bindSectionRows() {
        var section_row = document.querySelectorAll('.section_row');
        section_row.forEach(function(row, index) {
            if (row.dataset.bound === '1') return;
            row.dataset.bound = '1';

            row.addEventListener('click', function(event) {
                if (isLongPress) {
                    isLongPress = false;
                    return;
                }
                if (event.button === 0 && this.dataset.id) {
                    selectRow(this, index);
                }
            });

            row.addEventListener('contextmenu', function(event) {
                event.preventDefault();
                showContextMenu(event, this, index);
            });

            row.addEventListener('touchstart', function(event) {
                isLongPress = false;
                longPressTimer = setTimeout(function() {
                    isLongPress = true;
                    showContextMenu(event, row, index);
                }, LONG_PRESS_DELAY);
            });
            row.addEventListener('touchmove', function() { clearTimeout(longPressTimer); });
            row.addEventListener('touchend', function(event) {
                clearTimeout(longPressTimer);
                // Без клика вслед за удержанием: он закрыл бы только что открытое меню.
                if (isLongPress) {
                    event.preventDefault();
                    isLongPress = false;
                }
            });
            row.addEventListener('touchcancel', function() { clearTimeout(longPressTimer); });
        });
    }

    document.addEventListener('click', function(event) {
        if (contextMenu_report && !contextMenu_report.contains(event.target)) {
            contextMenu_report.style.display = 'none';
        }
    });
    document.addEventListener('touchstart', function(event) {
        if (contextMenu_report && !contextMenu_report.contains(event.target)) {
            contextMenu_report.style.display = 'none';
        }
    });

    function selectRow(row, index) {
        selectedfuelId = row.dataset.id;

        var productCodeInput = row.querySelector('.product-cod_fuel');
        var productCode = productCodeInput ? productCodeInput.value : '';

        if (row.classList.contains('active-report')) {
            row.classList.remove('active-report');
            row.querySelectorAll('input').forEach(function(input) {
                input.classList.remove('active-input');
            });
            previousfuelRow = null;
            if (remove_section) remove_section.disabled = true;
            if (link_changefuel_modal) link_changefuel_modal.disabled = true;
        } else {
            if (previousfuelRow !== null) {
                previousfuelRow.classList.remove('active-report');
                previousfuelRow.querySelectorAll('input').forEach(function(input) {
                    input.classList.remove('active-input');
                });
            }

            row.classList.add('active-report');
            row.querySelectorAll('input').forEach(function(input) {
                input.classList.add('active-input');
            });
            previousfuelRow = row;

            var canRemove = true, canEdit = true;
            if (productCode === '9010') {
                canRemove = false; canEdit = true;
            } else if (productCode === '9100' || productCode === '9001') {
                canRemove = false; canEdit = false;
            }
            if (remove_section) remove_section.disabled = !canRemove;
            if (link_changefuel_modal) link_changefuel_modal.disabled = !canEdit;
        }

        syncPodRowActions();
    }

    // --- Кнопки "Редактировать" / "Удалить" в под-меню отчёта (content-pod-menu) ---
    // Дублируют действия контекстного меню строки (contextMenu_report), но
    // вызываются из верхнего меню. Доступны только когда в таблице выбрана
    // строка (и её код продукции допускает действие); на отправленном или
    // одобренном отчёте весь блок отключён классом .functions_menu.disabled
    // (см. macros/content.html), поэтому клики до обработчиков не доходят.
    function syncPodRowActions() {
        var podEdit = document.getElementById('pod-edit-section-btn');
        var podRemove = document.getElementById('pod-remove-section-btn');
        if (!podEdit && !podRemove) return;

        var group = (podEdit || podRemove).closest('.functions_menu');
        var statusLocked = !!(group && group.classList.contains('disabled'));
        // Без выбранной строки обе кнопки неактивны (даже если статус отчёта
        // позволяет редактирование). Контекстное меню помечает свои кнопки
        // классом .disabled по статусу, но не свойством .disabled — поэтому
        // ориентируемся именно на наличие выбранной строки.
        var hasRow = !!document.querySelector('.section_row.active-report');
        var editDisabled = statusLocked || !hasRow || !link_changefuel_modal || link_changefuel_modal.disabled;
        var removeDisabled = statusLocked || !hasRow || !remove_section || remove_section.disabled;

        if (podEdit) podEdit.classList.toggle('disabled', editDisabled);
        if (podRemove) podRemove.classList.toggle('disabled', removeDisabled);
    }

    var pod_edit_section_btn = document.getElementById('pod-edit-section-btn');
    if (pod_edit_section_btn) {
        pod_edit_section_btn.addEventListener('click', function() {
            if (pod_edit_section_btn.classList.contains('disabled')) return;
            if (selectedfuelId) {
                if (contextMenu_report) contextMenu_report.style.display = 'none';
                openChangefuel_modal();
            }
        });
    }

    var pod_remove_section_btn = document.getElementById('pod-remove-section-btn');
    if (pod_remove_section_btn) {
        pod_remove_section_btn.addEventListener('click', function() {
            if (pod_remove_section_btn.classList.contains('disabled')) return;
            submitRemoveSection();
        });
    }

    // ------------------------------------------------------------------
    //  Удаление продукции (AJAX)
    // ------------------------------------------------------------------
    async function submitRemoveSection() {
        var activeRow = document.querySelector('.section_row.active-report');
        if (activeRow === null) {
            alert('Выберите продукцию для удаления');
            return;
        }
        var section_id = activeRow.dataset.id;
        if (!section_id) return;
        var deleteForm = document.getElementById('remove_section_form');
        if (!deleteForm) return;
        if (contextMenu_report) contextMenu_report.style.display = 'none';

        var codeInput = activeRow.querySelector('.product-cod_fuel');
        var nameInput = activeRow.querySelector('.product-name_fuel');
        var product = [codeInput && codeInput.value, nameInput && nameInput.value].filter(Boolean).join(' — ');
        var text = (product ? 'Строка «' + product + '»' : 'Строка') + ' будет удалена из раздела вместе с её данными. Это действие нельзя отменить.';
        var ok = window.appConfirm
            ? await window.appConfirm({ title: 'Удалить продукцию?', text: text, confirmText: 'Удалить строку' })
            : window.confirm(text);
        if (!ok) return;

        deleteForm.action = '/remove_section/' + section_id;
        addCsrfTokenToForm(deleteForm);
        ajaxSubmit(deleteForm, refreshSectionsTable);
    }

    if (remove_section) {
        remove_section.addEventListener('click', function(event) {
            event.preventDefault();
            submitRemoveSection();
        });
    }

    // ------------------------------------------------------------------
    //  Редактирование продукции (changefuel_modal) — логика без изменений,
    //  добавлена только отправка через AJAX.
    // ------------------------------------------------------------------
    function openChangefuel_modal() {
        var activeRow = document.querySelector('.section_row.active-report');
        if (!activeRow) return;

        var productCode = activeRow.querySelector('.product-cod_fuel').value;
        var productName = activeRow.querySelector('.product-name_fuel').value;

        function replaceDotsWithCommas(value) {
            return (value || '').replace(/\./g, ',');
        }

        document.getElementById('modal_product_name').value = productName;
        document.getElementById('modal_oked').value = activeRow.querySelector('input[name="Oked_fuel"]').value;
        document.getElementById('modal_produced').value = replaceDotsWithCommas(activeRow.querySelector('input[name="produced_fuel"]').value);
        document.getElementById('modal_Consumed_Quota').value = replaceDotsWithCommas(activeRow.querySelector('input[name="Consumed_Quota_fuel"]').value);
        document.getElementById('modal_Consumed_Fact').value = replaceDotsWithCommas(activeRow.querySelector('input[name="Consumed_Fact_fuel"]').value);
        document.getElementById('modal_Consumed_Total_Quota').value = replaceDotsWithCommas(activeRow.querySelector('input[name="Consumed_Total_Quota_fuel"]').value);
        document.getElementById('modal_Consumed_Total_Fact').value = replaceDotsWithCommas(activeRow.querySelector('input[name="Consumed_Total_Fact_fuel"]').value);
        document.getElementById('modal_note').value = activeRow.querySelector('input[name="note_fuel"]').value;
        document.getElementById('modal_id').value = selectedfuelId;

        var inputs = document.querySelectorAll('#changefuel_modal input[type="text"]');
        var isOtherConsumption = productCode === "9010";
        var is7000 = productCode === "7000";

        inputs.forEach(function(input, index) {
            if (isOtherConsumption) {
                if (index < inputs.length - 2) {
                    input.style.color = "rgb(132, 132, 132)";
                    input.readOnly = true;
                } else {
                    input.style.color = "";
                    input.readOnly = false;
                }
                input.required = index >= inputs.length - 2;
            } else if (is7000) {
                if (index === 5 || index === 6 || index === 7) {
                    input.readOnly = false;
                    input.style.color = "";
                } else {
                    input.style.color = "rgb(132, 132, 132)";
                    input.readOnly = true;
                }
            } else {
                if (index === 0 || index === 1 || index === 4 || index === 5) {
                    input.style.color = "rgb(132, 132, 132)";
                    input.readOnly = true;
                } else {
                    input.style.color = "";
                    input.readOnly = false;
                }
            }
        });

        var cm = document.getElementById('changefuel_modal');
        if (cm) cm.classList.add('active');
    }

    if (link_changefuel_modal) {
        link_changefuel_modal.addEventListener('click', function() {
            if (selectedfuelId) {
                if (contextMenu_report) contextMenu_report.style.display = 'none';
                openChangefuel_modal();
            }
        });
    }

    var changeSectionForm = document.getElementById('changeSectionForm');
    if (changeSectionForm) {
        changeSectionForm.addEventListener('submit', function(e) {
            e.preventDefault();
            ajaxSubmit(changeSectionForm, function() {
                var cm = document.getElementById('changefuel_modal');
                if (cm) cm.classList.remove('active');
                return refreshSectionsTable();
            });
        });
    }

    if (document.getElementById('changefuel_modal')) {
        handleModal(document.getElementById('changefuel_modal'), document.getElementById('link_changefuel_modal'));
    }

    // ------------------------------------------------------------------
    //  Добавление продукции — поэтапная модалка (шаг 1: выбор, шаг 2: параметры)
    // ------------------------------------------------------------------
    var addSectionModal = document.getElementById('addSection_modal');
    var addSectionForm = document.getElementById('addSectionForm');
    var addStep1 = document.getElementById('addSectionStep1');
    var addStep2 = document.getElementById('addSectionStep2');
    var addNextBtn = document.getElementById('addSectionNextBtn');
    var addBackBtn = document.getElementById('addSectionBackBtn');
    var chooseProdTableBody = document.getElementById('chooseProdTableBody');
    var nameOfProductInput = addSectionForm ? addSectionForm.querySelector('input[name="name_of_product"]') : null;
    var addIdProductInput = document.getElementById('add_id_product');
    var addUnitNameInput = document.getElementById('add_unit_name');
    var addProductCodeInput = document.getElementById('add_product_code');
    var addSearchInput = addSectionForm ? addSectionForm.querySelector('input[name="search_product"]') : null;

    function parseNum(v) {
        var n = parseFloat(String(v == null ? '' : v).replace(',', '.').replace(/\s/g, ''));
        return isFinite(n) ? n : 0;
    }
    function formatNum(n) {
        if (!isFinite(n)) n = 0;
        var r = Math.round(n * 100) / 100;
        return r.toFixed(2).replace('.', ',');
    }

    function isPercentUnit(unitName) {
        return unitName === '%' || unitName === '% (включая покупную)';
    }

    // Значения серых полей считаются так же, как в бэкенде
    // (website/report.py: calculate_consumed_fact / calculate_total_quota).
    function recalcAddCalculatedFields() {
        if (!addSectionForm) return;
        var code = addProductCodeInput ? addProductCodeInput.value : '';
        if (code === '7000') return; // для 7000 серые поля не пересчитываются

        var producedEl = addSectionForm.querySelector('input[name="produced_add"]');
        var quotaEl = addSectionForm.querySelector('input[name="Consumed_Quota_add"]');
        var totalFactEl = addSectionForm.querySelector('input[name="Consumed_Total_Fact_add"]');
        var factEl = addSectionForm.querySelector('input[name="Consumed_Fact_add"]');
        var totalQuotaEl = addSectionForm.querySelector('input[name="Consumed_Total_Quota_add"]');
        if (!producedEl || !quotaEl || !totalFactEl || !factEl || !totalQuotaEl) return;

        var produced = parseNum(producedEl.value);
        var quota = parseNum(quotaEl.value);
        var totalFact = parseNum(totalFactEl.value);
        var divisor = isPercentUnit(addUnitNameInput ? addUnitNameInput.value : '') ? 100 : 1000;

        factEl.value = (produced === 0) ? '0,00' : formatNum((totalFact / produced) * divisor);
        totalQuotaEl.value = (quota === 0) ? '0,00' : formatNum((produced * quota) / divisor);
    }

    // Правила активности полей шага 2 по коду продукции (перенесено из старой
    // версии report.js — поведение сохранено).
    function applyAddFieldRules(code) {
        if (!addSectionForm) return;
        var is7000 = code === '7000';
        var isZeroed = ['0020', '0021', '0024', '0025', '0026', '0027', '0030', '0031'].indexOf(code) !== -1;
        var inputs = addSectionForm.querySelectorAll('.modal_table input');

        inputs.forEach(function(input) {
            var name = input.getAttribute('name');
            if (name === 'current_version' || name === 'add_id_product' ||
                name === 'search_product' || name === 'section_number' || !name) {
                return;
            }

            var editable;
            if (is7000) {
                editable = ['oked_add', 'Consumed_Total_Quota_add', 'Consumed_Total_Fact_add', 'note_add'].indexOf(name) !== -1;
            } else if (isZeroed) {
                editable = ['produced_add', 'Consumed_Quota_add', 'Consumed_Total_Fact_add', 'note_add'].indexOf(name) !== -1;
            } else {
                editable = ['oked_add', 'produced_add', 'Consumed_Quota_add', 'Consumed_Total_Fact_add', 'note_add'].indexOf(name) !== -1;
            }

            if (editable) {
                input.readOnly = false;
                input.style.color = '';
            } else {
                input.readOnly = true;
                input.style.color = 'rgb(132, 132, 132)';
                if (name !== 'name_of_product') {
                    input.value = (name === 'oked_add') ? '' : '0,00';
                }
            }
        });

        recalcAddCalculatedFields();
    }

    function chooseProduct(tr) {
        if (!tr || !tr.dataset.id) return;
        var id = tr.dataset.id;
        var code = tr.dataset.code || (tr.cells[0] ? tr.cells[0].textContent.trim() : '');
        var unit = tr.dataset.unit || (tr.cells[2] ? tr.cells[2].textContent.trim() : '');
        var name = tr.cells[1] ? tr.cells[1].textContent.trim() : '';

        if (chooseProdTableBody) {
            chooseProdTableBody.querySelectorAll('tr.chosen-product').forEach(function(r) {
                r.classList.remove('chosen-product');
            });
        }
        tr.classList.add('chosen-product');

        if (addIdProductInput) addIdProductInput.value = id;
        if (addUnitNameInput) addUnitNameInput.value = unit;
        if (addProductCodeInput) addProductCodeInput.value = code;
        if (nameOfProductInput) {
            nameOfProductInput.value = name;
            nameOfProductInput.title = name;
        }
        if (addNextBtn) addNextBtn.disabled = false;
    }

    if (chooseProdTableBody) {
        chooseProdTableBody.addEventListener('click', function(event) {
            var tr = event.target.closest('tr');
            if (tr && tr.id !== 'noResultsRow') chooseProduct(tr);
        });
    }

    if (addSearchInput) {
        addSearchInput.addEventListener('input', function(e) {
            filterProducts(e.target.value);
        });
    }

    function showAddStep(step) {
        if (!addStep1 || !addStep2) return;
        addStep1.style.display = (step === 1) ? '' : 'none';
        addStep2.style.display = (step === 2) ? '' : 'none';
        var bar = document.getElementById('addSectionProgressBar');
        if (bar) bar.style.width = (step === 2) ? '100%' : '50%';
    }

    function resetAddWizard() {
        showAddStep(1);
        if (addSectionForm) addSectionForm.reset();
        if (addIdProductInput) addIdProductInput.value = '';
        if (addUnitNameInput) addUnitNameInput.value = '';
        if (addProductCodeInput) addProductCodeInput.value = '';
        if (addNextBtn) addNextBtn.disabled = true;
        if (chooseProdTableBody) {
            chooseProdTableBody.querySelectorAll('tr.chosen-product').forEach(function(r) {
                r.classList.remove('chosen-product');
            });
        }
        if (typeof filterProducts === 'function') filterProducts('');
    }

    if (addNextBtn) {
        addNextBtn.addEventListener('click', function() {
            if (!addIdProductInput || !addIdProductInput.value) return;
            applyAddFieldRules(addProductCodeInput ? addProductCodeInput.value : '');
            showAddStep(2);
        });
    }
    if (addBackBtn) {
        addBackBtn.addEventListener('click', function() { showAddStep(1); });
    }

    // Пересчёт серых полей в реальном времени
    if (addSectionForm) {
        ['produced_add', 'Consumed_Quota_add', 'Consumed_Total_Fact_add'].forEach(function(name) {
            var el = addSectionForm.querySelector('input[name="' + name + '"]');
            if (el) el.addEventListener('input', recalcAddCalculatedFields);
        });

        addSectionForm.addEventListener('submit', function(e) {
            e.preventDefault();
            recalcAddCalculatedFields();
            ajaxSubmit(addSectionForm, function() {
                if (addSectionModal) addSectionModal.classList.remove('active');
                resetAddWizard();
                return refreshSectionsTable();
            });
        });
    }

    if (addSectionModal) {
        var addOpener = document.querySelector('[data-action="link_addSection_modal"]');
        handleModal(addSectionModal, addOpener);
        if (addOpener) {
            addOpener.addEventListener('click', function() {
                // небольшая задержка — handleModal успевает открыть модалку
                setTimeout(resetAddWizard, 0);
            });
        }
    }

    // ------------------------------------------------------------------
    //  Кнопки статуса отчёта в под-меню
    // ------------------------------------------------------------------
    // Кнопки раздела «Статус» перерисовываются после правки данных
    // (refreshReportStatus), поэтому обработчики вешаются функцией.
    function bindStatusButtons() {
        var control = document.getElementById('control-report-btn');
        if (control) {
            control.addEventListener('click', function() {
                Process.submit(document.getElementById('control-report-form'), { scene: 'control', title: 'Проверяем отчёт…', doneTitle: 'Контроль пройден' });
            });
        }
        var agreed = document.getElementById('agreed-report-btn');
        if (agreed) {
            agreed.addEventListener('click', function() {
                Process.submit(document.getElementById('agreed-report-form'), { scene: 'agree', title: 'Согласовываем отчёт…', doneTitle: 'Отчёт согласован' });
            });
        }
        var sent = document.getElementById('sent-report-btn');
        if (sent) {
            SignModal.bind(sent);
        }
        var cancel = document.getElementById('cancel-sending-btn');
        if (cancel) {
            cancel.addEventListener('click', async function() {
                var text = 'Отчёт будет снят с проверки и вернётся в статус «Заполнение». Чтобы отправить его снова, нужно заново пройти контроль, согласовать и подписать ЭЦП.';
                var ok = window.appConfirm
                    ? await window.appConfirm({ title: 'Отменить отправку?', text: text, confirmText: 'Отменить отправку', icon: false })
                    : window.confirm(text);
                if (!ok) return;
                PageNav.submit(document.getElementById('cancel-sending-form'), null, { refresh: true });
            });
        }
    }
    bindStatusButtons();

    // После правки данных статус отчёта меняется на сервере (например,
    // «Контроль пройден» → «Заполнение»): обновляем статус в строке
    // навигации и кнопки раздела «Статус».
    async function refreshReportStatus() {
        var route = currentReportRoute();
        var actions = document.querySelector('[data-status-actions]');
        if (!route || !actions || window.location.pathname.indexOf('/reports/') !== 0) return;
        try {
            var resp = await fetch('/reports/' + route.type + '/' + route.id + '/partial/status', {
                headers: { 'X-Requested-With': 'XMLHttpRequest' }
            });
            if (!resp.ok || resp.redirected) return;
            var doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
            var status = doc.querySelector('[data-part="status"]');
            var fresh = doc.querySelector('[data-part="actions"] [data-status-actions]');
            var badge = document.querySelector('[data-report-status]');
            if (badge && status) badge.innerHTML = status.innerHTML;
            if (fresh) {
                actions.replaceWith(document.importNode(fresh, true));
                bindStatusButtons();
            }
        } catch (e) {
            console.error('[report] refreshReportStatus error', e);
        }
    }
    if (document.getElementById('export-table-btn')) {
        document.getElementById('export-table-btn').addEventListener('click', function() {
            Process.download(document.getElementById('export-table-form'), { scene: 'xlsx', title: 'Собираем таблицу Excel…', doneTitle: 'Файл скачивается' });
        });
    }

    // ------------------------------------------------------------------
    //  Переключение разделов Топливо / Тепло / Электро без перезагрузки:
    //  страница раздела загружается в фоне, из неё берутся строки таблицы,
    //  единицы измерения, список продукции для «Добавить» и заголовок.
    // ------------------------------------------------------------------
    var sectionLoading = false;

    function markActiveSection(type) {
        document.querySelectorAll('[data-report-section]').forEach(function(li) {
            li.classList.toggle('active_functions_menu', li.dataset.reportSection === type);
        });
    }

    async function switchSection(type, href, pushHistory) {
        var table = document.getElementById('fuel-table-report');
        var tbody = document.getElementById('sections-tbody');
        if (!table || !tbody) {
            PageNav.go(href);
            return;
        }
        if (sectionLoading) return;
        if (pushHistory && table.dataset.reportType === type) return;

        sectionLoading = true;
        // Скелетон показываем, только если ответ задерживается — иначе при
        // быстрой загрузке он лишь мигнёт.
        var skeletonTimer = setTimeout(function() { showSectionSkeleton(tbody); }, 150);
        try {
            var resp = await fetch(href, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
            if (!resp.ok || resp.redirected) throw new Error('bad response');
            var doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
            var newTable = doc.getElementById('fuel-table-report');
            var newTbody = doc.getElementById('sections-tbody');
            if (!newTable || !newTbody) throw new Error('no table');

            tbody.innerHTML = newTbody.innerHTML;
            table.dataset.reportType = type;
            table.querySelectorAll('[data-unit-label]').forEach(function(el) {
                var fresh = newTable.querySelector('[data-unit-label="' + el.dataset.unitLabel + '"]');
                if (fresh) el.textContent = fresh.textContent;
            });

            var chooseBody = document.getElementById('chooseProdTableBody');
            var newChooseBody = doc.getElementById('chooseProdTableBody');
            if (chooseBody && newChooseBody) chooseBody.innerHTML = newChooseBody.innerHTML;
            var sectionInput = document.getElementById('section_number');
            var newSectionInput = doc.getElementById('section_number');
            if (sectionInput && newSectionInput) sectionInput.value = newSectionInput.value;

            document.title = doc.title;
            markActiveSection(type);
            if (pushHistory) {
                history.pushState({ reportSection: type }, '', href);
            }

            if (contextMenu_report) contextMenu_report.style.display = 'none';
            selectedfuelId = null;
            previousfuelRow = null;
            if (remove_section) remove_section.disabled = true;
            if (link_changefuel_modal) link_changefuel_modal.disabled = true;
            bindSectionRows();
            syncPodRowActions();
        } catch (e) {
            PageNav.go(href);
        } finally {
            clearTimeout(skeletonTimer);
            sectionLoading = false;
            table.removeAttribute('aria-busy');
        }
    }

    // Строки-заглушки на время загрузки раздела: столько же, сколько было
    // строк (3–8), чтобы таблица не прыгала по высоте.
    function showSectionSkeleton(tbody) {
        var count = Math.min(8, Math.max(3, tbody.querySelectorAll('tr.section_row').length));
        var cells = '<td><span class="sk sk-grip"></span></td>' +
            '<td><span class="sk sk-name"></span></td>' +
            '<td><span class="sk sk-short"></span></td>' +
            '<td><span class="sk sk-short"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td><span class="sk sk-short"></span></td>' +
            '<td><span class="sk"></span></td>' +
            '<td colspan="2"></td>';
        var rows = '';
        for (var i = 0; i < count; i++) {
            rows += '<tr class="section-skeleton-row" aria-hidden="true">' + cells + '</tr>';
        }
        tbody.innerHTML = rows;
        tbody.closest('table').setAttribute('aria-busy', 'true');
    }

    document.querySelectorAll('[data-report-section]').forEach(function(li) {
        li.addEventListener('click', function() {
            switchSection(li.dataset.reportSection, li.dataset.href, true);
        });
    });

    window.addEventListener('popstate', function() {
        var m = window.location.pathname.match(/\/(?:reports|audit-area)\/(fuel|heat|electro)\/(\d+)/);
        if (m && document.getElementById('fuel-table-report')) {
            switchSection(m[1], window.location.pathname, false);
        }
    });

    // ------------------------------------------------------------------
    //  Выбор строки с клавиатуры: ↑/↓ — соседняя строка, Home/End — первая
    //  и последняя, Esc — снять выбор. Не мешает вводу текста и модалкам.
    // ------------------------------------------------------------------
    document.addEventListener('keydown', function(e) {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].indexOf(e.key) === -1) return;
        var el = document.activeElement;
        if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
        if (document.querySelector('.modal.active')) return;
        var tbody = document.getElementById('sections-tbody');
        if (!tbody) return;
        var rows = Array.from(tbody.querySelectorAll('tr.section_row'));
        if (!rows.length) return;
        var current = tbody.querySelector('tr.section_row.active-report');
        var i = current ? rows.indexOf(current) : -1;

        if (e.key === 'Escape') {
            if (current) selectRow(current, i);
            return;
        }
        var next;
        if (e.key === 'ArrowDown') next = i < 0 ? 0 : Math.min(i + 1, rows.length - 1);
        else if (e.key === 'ArrowUp') next = i < 0 ? rows.length - 1 : Math.max(i - 1, 0);
        else if (e.key === 'Home') next = 0;
        else next = rows.length - 1;
        e.preventDefault();
        if (next === i) return;
        selectRow(rows[next], next);
        rows[next].scrollIntoView({ block: 'nearest' });
    });

    // ------------------------------------------------------------------
    //  Порядок строк: перетаскивание за ручку (.section-grip) или Alt+↑/↓
    //  у выбранной строки. Служебные строки 9001/9010/9100 не перемещаются
    //  и всегда остаются внизу. Порядок сохраняется на сервере.
    // ------------------------------------------------------------------
    var reorderTbody = document.getElementById('sections-tbody');
    var draggedRow = null;
    var saveTimer = null;

    function reorderableRows() {
        return Array.from(reorderTbody.querySelectorAll('tr.section_row.is-reorderable'));
    }

    function clearDropMarks() {
        reorderTbody.querySelectorAll('.drop-before, .drop-after').forEach(function(tr) {
            tr.classList.remove('drop-before', 'drop-after');
        });
    }

    function flashRow(row) {
        row.classList.remove('is-moved');
        void row.offsetWidth;
        row.classList.add('is-moved');
    }

    function saveOrder() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(async function() {
            var route = currentReportRoute();
            if (!route) return;
            var csrf = document.querySelector('meta[name="csrf-token"]');
            try {
                var resp = await fetch('/reports/' + route.type + '/' + route.id + '/reorder', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Requested-With': 'XMLHttpRequest',
                        'X-CSRFToken': csrf ? csrf.content : ''
                    },
                    body: JSON.stringify({ ids: reorderableRows().map(function(tr) { return tr.dataset.id; }) })
                });
                var json = await resp.json().catch(function() { return null; });
                if (!json || !json.success) {
                    notify((json && json.message) || 'Не удалось сохранить порядок строк', false);
                    refreshSectionsTable();
                }
            } catch (e) {
                notify('Не удалось сохранить порядок строк', false);
                refreshSectionsTable();
            }
        }, 300);
    }

    if (reorderTbody) {
        reorderTbody.addEventListener('dragstart', function(e) {
            var grip = e.target.closest && e.target.closest('.section-grip');
            if (!grip) return;
            draggedRow = grip.closest('tr');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', draggedRow.dataset.id);
            if (e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(draggedRow, 24, 20);
            setTimeout(function() { if (draggedRow) draggedRow.classList.add('is-dragging'); }, 0);
        });

        reorderTbody.addEventListener('dragover', function(e) {
            if (!draggedRow) return;
            var target = e.target.closest('tr.section_row');
            if (!target || target === draggedRow) return;
            var isService = !target.classList.contains('is-reorderable');
            var firstService = reorderTbody.querySelector('tr.section_row:not(.is-reorderable)');
            if (isService && target !== firstService) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            clearDropMarks();
            if (isService) {
                target.classList.add('drop-before');
            } else {
                var rect = target.getBoundingClientRect();
                target.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drop-before' : 'drop-after');
            }
        });

        reorderTbody.addEventListener('drop', function(e) {
            if (!draggedRow) return;
            var target = reorderTbody.querySelector('.drop-before, .drop-after');
            e.preventDefault();
            if (target && target !== draggedRow) {
                if (target.classList.contains('drop-before')) {
                    target.parentNode.insertBefore(draggedRow, target);
                } else {
                    target.parentNode.insertBefore(draggedRow, target.nextSibling);
                }
                flashRow(draggedRow);
                saveOrder();
            }
            clearDropMarks();
        });

        reorderTbody.addEventListener('dragend', function() {
            if (draggedRow) draggedRow.classList.remove('is-dragging');
            draggedRow = null;
            clearDropMarks();
        });

        document.addEventListener('keydown', function(e) {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            var row = reorderTbody.querySelector('tr.section_row.active-report.is-reorderable');
            if (!row) return;
            e.preventDefault();
            var rows = reorderableRows();
            var i = rows.indexOf(row);
            if (e.key === 'ArrowUp' && i > 0) {
                row.parentNode.insertBefore(row, rows[i - 1]);
            } else if (e.key === 'ArrowDown' && i < rows.length - 1) {
                row.parentNode.insertBefore(row, rows[i + 1].nextSibling);
            } else {
                return;
            }
            flashRow(row);
            row.scrollIntoView({ block: 'nearest' });
            saveOrder();
        });
    }

    // ------------------------------------------------------------------
    //  Инициализация
    // ------------------------------------------------------------------
    bindSectionRows();
    syncPodRowActions();
});

// Фильтр таблицы выбора продукции (шаг 1 модалки добавления).
function filterProducts(searchText) {
    const tbody = document.getElementById('chooseProdTableBody');
    if (!tbody) return;
    const rows = tbody.querySelectorAll('tr:not(#noResultsRow)');
    const noResultsRow = document.getElementById('noResultsRow');
    let hasVisibleRows = false;

    searchText = (searchText || '').toLowerCase().trim();

    rows.forEach(row => {
        const codeCell = row.cells[0];
        const nameCell = row.cells[1];
        let shouldShow = false;
        if (codeCell && nameCell) {
            const code = codeCell.textContent.toLowerCase();
            const name = nameCell.textContent.toLowerCase();
            shouldShow = (searchText === '') || code.includes(searchText) || name.includes(searchText);
        }
        row.style.display = shouldShow ? '' : 'none';
        if (shouldShow) hasVisibleRows = true;
    });

    if (noResultsRow) {
        noResultsRow.style.display = (hasVisibleRows || searchText === '') ? 'none' : '';
    }
}

// У проверяющего квитанции и сообщение организации — во весь экран
// модальном окне #reviewModal; без окна — прокрутка к квитанциям.
function openReviewModal() {
    const modal = document.getElementById('reviewModal');
    if (!modal) return false;
    modal.classList.add('active');
    const textarea = modal.querySelector('.message-field__textarea');
    if (textarea) setTimeout(function() { textarea.focus(); }, 50);
    return true;
}

function scrollToTickets() {
    if (openReviewModal()) return;
    const formElement = document.getElementById('ticket-area');
    if (formElement) {
        formElement.scrollIntoView({ behavior: 'smooth' });
    }
}

document.addEventListener('DOMContentLoaded', function() {
    const modal = document.getElementById('reviewModal');
    if (!modal) return;
    const close = function() { modal.classList.remove('active'); };
    const closeBtn = modal.querySelector('.modal-header .close');
    if (closeBtn) closeBtn.addEventListener('click', close);
    modal.addEventListener('click', function(e) { if (e.target === modal) close(); });
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && modal.classList.contains('active')) close();
    });
    document.addEventListener('click', function(e) {
        if (e.target.closest('[data-review-modal]')) openReviewModal();
    });
});

// Счётчик символов в сообщении проверяющего; кнопка отправки активна,
// только когда текст введён.
function updateCounter(textarea) {
    const counter = document.getElementById('messageCounter');
    const form = textarea.closest('form');
    const submitBtn = form ? form.querySelector('button[type="submit"]') : null;
    const currentLength = textarea.value.length;
    const maxLength = parseInt(textarea.getAttribute('maxlength'), 10);

    if (counter) {
        counter.textContent = currentLength + '/' + maxLength;
        if (currentLength > maxLength * 0.9) {
            counter.style.color = '#ef4444';
        } else if (currentLength > maxLength * 0.7) {
            counter.style.color = '#f59e0b';
        } else {
            counter.style.color = '#a0aec0';
        }
    }
    if (submitBtn) {
        submitBtn.disabled = currentLength === 0;
    }
}

window.scrollToTickets = scrollToTickets;
window.openReviewModal = openReviewModal;
window.updateCounter = updateCounter;

// Отмена решения: отчёт снова на рассмотрении, окно остаётся открытым —
// в шаге «Решение проверки» уже стоит форма нового решения.
function initReviewUndo(form) {
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        const ok = await window.appConfirm({
            title: 'Отменить решение?',
            text: 'Отчёт вернётся в статус «На рассмотрении», организации придёт уведомление.',
            confirmText: 'Отменить решение',
            variant: 'warning',
            icon: false,
        });
        if (!ok) return;
        await Process.submit(form, { scene: 'recall', title: 'Отменяем решение…', doneTitle: 'Отчёт снова на рассмотрении' });
        openReviewModal();
    });
}

// Форма «Решение по отчёту»: одна главная кнопка меняется вместе с полем —
// пустое поле «Одобрить», есть текст «Вернуть с замечаниями»; «К удалению»
// доступно только с текстом и спрашивает подтверждение. Сервер проверяет
// то же самое. Поле растёт по тексту, счётчик виден ближе к лимиту.
function initReviewDecision(form) {
    const textarea = form.querySelector('[data-review-text]');
    const counter = form.querySelector('[data-review-counter]');
    const main = form.querySelector('[data-review-main]');
    const label = form.querySelector('[data-review-main-label]');
    const needsText = form.querySelectorAll('[data-review-needs-text]');
    if (!textarea || !main) return;
    const max = parseInt(textarea.getAttribute('maxlength'), 10) || 399;
    const maxHeight = 280;
    let sending = false;

    function grow() {
        textarea.style.height = 'auto';
        const next = Math.min(textarea.scrollHeight + 2, maxHeight);
        textarea.style.height = next + 'px';
        textarea.style.overflowY = textarea.scrollHeight + 2 > maxHeight ? 'auto' : 'hidden';
    }

    function sync() {
        const len = textarea.value.length;
        const hasText = textarea.value.trim().length > 0;
        if (counter) {
            counter.hidden = len < max * 0.7;
            counter.textContent = len + '/' + max;
            counter.classList.toggle('is-near', len > max * 0.9);
        }
        const mode = hasText ? 'remarks' : 'approve';
        main.value = mode;
        main.dataset.mode = mode;
        main.classList.toggle('app-btn--success', !hasText);
        main.classList.toggle('app-btn--warning', hasText);
        if (label) label.textContent = hasText ? 'Вернуть с замечаниями' : 'Одобрить';
        needsText.forEach(function(btn) { btn.disabled = !hasText; });
    }

    textarea.addEventListener('input', function() { sync(); grow(); });
    form.addEventListener('submit', async function(e) {
        const btn = e.submitter;
        if (sending) {
            e.preventDefault();
            return;
        }
        const decision = btn ? btn.value : '';
        const asks = {
            approve: { title: 'Одобрить отчёт?', text: 'Отчёт получит статус «Одобрен», организации придёт уведомление.', confirm: 'Одобрить', variant: 'success', done: 'Отчёт одобрен' },
            remarks: { title: 'Вернуть отчёт с замечаниями?', text: 'Отчёт получит статус «Есть замечания»: организация получит ваш текст на почту и сможет исправить отчёт.', confirm: 'Вернуть с замечаниями', variant: 'warning', done: 'Замечания отправлены' },
            delete: { title: 'Отметить отчёт к удалению?', text: (btn && btn.dataset.confirm) || 'Отчёт получит статус «Готов к удалению».', confirm: 'К удалению', variant: 'danger', done: 'Отчёт отмечен к удалению' },
        };
        const ask = asks[decision];
        e.preventDefault();
        if (ask) {
            const ok = window.appConfirm
                ? await window.appConfirm({ title: ask.title, text: ask.text, confirmText: ask.confirm, variant: ask.variant, icon: false })
                : window.confirm(ask.text);
            if (!ok) return;
            sendDecision(btn, ask);
        }
    });
    async function sendDecision(btn, ask) {
        if (sending) return;
        const back = form.querySelector('[data-review-return]');
        if (back && window.ReturnPoint) {
            back.value = window.ReturnPoint.url('er-return-audit') || '';
            if (back.value) window.ReturnPoint.arm('er-return-audit');
        }
        sending = true;
        await Process.submit(form, { submitter: btn, refresh: false, scene: 'send', title: 'Отправляем решение…', doneTitle: ask.done });
    }
    // Сервер вернул ошибку, страница осталась (page-nav.js) — можно повторить.
    form.addEventListener('nav-form:done', function() {
        sending = false;
        sync();
    });
    sync();
    grow();
}

document.addEventListener('DOMContentLoaded', function() {
    document.querySelectorAll('[data-review-decision]').forEach(initReviewDecision);
    document.querySelectorAll('[data-review-undo]').forEach(initReviewUndo);
    const textarea = document.querySelector('.message-field__textarea:not([data-review-text])');
    if (textarea) updateCounter(textarea);
    if (new URLSearchParams(window.location.search).get('tickets_cont') === 'true') {
        scrollToTickets();
    }
});
