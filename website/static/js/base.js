// Страницы меняются без перезагрузки (page-nav.js), поэтому код, который
// настраивает содержимое #page-content, регистрируется через onPage и
// выполняется на каждой новой странице. Всё, что он вешает на document и
// window, снимается при уходе с неё (page-scope.js). Общее для всех страниц
// (шапка, меню, окна base.html) настраивается один раз, без onPage.
var pageInits = [];
function onPage(fn) { pageInits.push(fn); }
function initPage() {
    pageInits.forEach(function(fn) {
        try { fn(); } catch (e) { console.error('[page] init failed:', e); }
    });
}
document.addEventListener('DOMContentLoaded', function() { PageScope.runInPage(initPage); });

// function updateOnlineCount() {
//     fetch('/api/online-count')
//         .then(response => response.json())
//         .then(data => {
//             if (data.success) {
//                 const countElement = document.getElementById('onlineCount');
//                 if (countElement) {
//                     countElement.textContent = data.count;
//                 }
//             }
//         })
//         .catch(error => console.error('Error updating online count:', error));
// }

// setInterval(updateOnlineCount, 30000);

// Точка возврата к списку отчётов. Список (/reports у организации,
// /audit-area/... у проверяющего) при уходе со страницы запоминает своё
// состояние в sessionStorage этой вкладки: адрес с фильтрами, страницу,
// поиск, сортировку, выбранную строку и прокрутку. Кнопка «Вернуться к
// отчетам» открывает сохранённый адрес и просит список восстановиться;
// обычный переход в список через меню открывает его с нуля.
var ReturnPoint = (function() {
    function read(key) {
        try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { return null; }
    }
    function write(key, data) {
        try { sessionStorage.setItem(key, JSON.stringify(data)); } catch (e) {}
    }
    return {
        save: function(key, extra) {
            var data = Object.assign({}, extra || {}, {
                url: window.location.pathname + window.location.search,
                scrollY: Math.round(window.scrollY || 0)
            });
            write(key, data);
        },
        take: function(key) {
            var flag = null;
            try {
                flag = sessionStorage.getItem(key + ':restore');
                sessionStorage.removeItem(key + ':restore');
            } catch (e) {}
            var data = read(key);
            if (!flag || !data || !data.url || data.url.split('?')[0] !== window.location.pathname) return null;
            return data;
        },
        url: function(key) {
            var data = read(key);
            return data && data.url ? data.url : null;
        },
        arm: function(key) {
            try { sessionStorage.setItem(key + ':restore', '1'); } catch (e) {}
        },
        go: function(key, fallback) {
            var data = read(key);
            try { sessionStorage.setItem(key + ':restore', '1'); } catch (e) {}
            PageNav.go((data && data.url) || fallback);
            return false;
        },
        scroll: function(state, row) {
            requestAnimationFrame(function() {
                if (state && state.scrollY) {
                    window.scrollTo(0, state.scrollY);
                } else if (row) {
                    row.scrollIntoView({ block: 'center' });
                }
            });
        }
    };
})();
window.ReturnPoint = ReturnPoint;

// Окно подтверждения (#confirmModal в base.html). Возвращает Promise:
// true — пользователь нажал кнопку подтверждения, false — отменил
// (кнопка «Отмена», крестик, клик по фону или Esc).
var confirmModalCleanup = null;

function appConfirm(options) {
    options = options || {};
    var modal = document.getElementById('confirmModal');
    if (!modal) {
        return Promise.resolve(window.confirm(options.text || 'Подтвердите действие'));
    }
    if (confirmModalCleanup) confirmModalCleanup(false);

    var okBtn = modal.querySelector('[data-confirm-ok]');
    var cancelBtn = modal.querySelector('[data-confirm-cancel]');
    var closeBtn = modal.querySelector('.modal-header .close');
    modal.querySelector('#confirmModalTitle').textContent = options.title || 'Подтвердите удаление';
    modal.querySelector('#confirmModalText').textContent = options.text || '';
    okBtn.querySelector('span').textContent = options.confirmText || 'Удалить';
    var variant = options.variant || 'danger';
    okBtn.className = 'app-btn' + (variant === 'primary' ? '' : ' app-btn--' + variant);
    var okIcon = okBtn.querySelector('svg');
    if (okIcon) okIcon.style.display = options.icon === false ? 'none' : '';

    return new Promise(function(resolve) {
        function finish(result) {
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            if (closeBtn) closeBtn.removeEventListener('click', onCancel);
            modal.removeEventListener('click', onBackdrop);
            document.removeEventListener('keydown', onKey);
            modal.classList.remove('active');
            confirmModalCleanup = null;
            resolve(result);
        }
        function onOk() { finish(true); }
        function onCancel() { finish(false); }
        function onBackdrop(e) { if (e.target === modal) finish(false); }
        function onKey(e) { if (e.key === 'Escape') finish(false); }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        if (closeBtn) closeBtn.addEventListener('click', onCancel);
        modal.addEventListener('click', onBackdrop);
        document.addEventListener('keydown', onKey);
        confirmModalCleanup = finish;

        modal.classList.add('active');
        setTimeout(function() { cancelBtn.focus(); }, 0);
    });
}
window.appConfirm = appConfirm;

// «Выйти» в меню пользователя и в профиле — только после подтверждения.
document.addEventListener('click', async function(e) {
    if (!e.target.closest('[data-logout]')) return;
    e.preventDefault();
    closeUserMenu();
    const ok = await appConfirm({
        title: 'Выйти из аккаунта?',
        text: 'Чтобы продолжить работу, нужно будет снова ввести логин и пароль.',
        confirmText: 'Выйти',
        icon: false,
    });
    if (ok) PageNav.go('/logout');
});

// «Раскрыть все / Свернуть все» над лентой квитанций. Подпись зависит от того,
// что открыто сейчас: события можно раскрывать и по одному.
document.addEventListener('click', function(e) {
    const button = e.target.closest('[data-track-toggle]');
    if (!button) return;
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.closest('.modal').querySelectorAll('.track-event').forEach(function(item) { item.open = open; });
});
document.addEventListener('toggle', function(e) {
    if (!e.target.matches?.('.track-event')) return;
    const modal = e.target.closest('.modal');
    const button = modal?.querySelector('[data-track-toggle]');
    if (!button) return;
    const all = !modal.querySelector('.track-event:not([open])');
    button.setAttribute('aria-expanded', String(all));
    button.querySelector('span').textContent = all ? 'Свернуть все' : 'Раскрыть все';
}, true);

// Квитанции отчёта у автора — модальное окно (#ticketsModal в base.html),
// содержимое подгружается с /reports/<id>/tickets.
function openTicketsModal(versionId) {
    var modal = document.getElementById('ticketsModal');
    if (!modal || !versionId) return;
    var body = modal.querySelector('[data-tickets-body]');
    body.innerHTML = '<div class="tickets-modal-loading">Загрузка квитанций…</div>';
    modal.classList.add('active');
    fetch('/reports/' + versionId + '/tickets', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
        .then(function(r) {
            if (!r.ok || r.redirected) throw new Error('bad response');
            return r.text();
        })
        .then(function(html) { body.innerHTML = html; })
        .catch(function() {
            body.innerHTML = '<div class="tickets-modal-loading">Не удалось загрузить квитанции. Обновите страницу и попробуйте ещё раз.</div>';
        });
}
window.openTicketsModal = openTicketsModal;

document.addEventListener('DOMContentLoaded', function() {
    var modal = document.getElementById('ticketsModal');
    if (!modal) return;
    function closeTickets() { modal.classList.remove('active'); }
    var closeBtn = modal.querySelector('.modal-header .close');
    if (closeBtn) closeBtn.addEventListener('click', closeTickets);
    modal.addEventListener('click', function(e) { if (e.target === modal) closeTickets(); });
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && modal.classList.contains('active')) closeTickets();
    });
    document.addEventListener('click', function(e) {
        var opener = e.target.closest('[data-tickets-modal]');
        if (opener) openTicketsModal(opener.dataset.ticketsModal);
    });
});

// Ссылка из письма (?tickets=1) сразу открывает квитанции отчёта.
onPage(function() {
    var params = new URLSearchParams(window.location.search);
    var m = window.location.pathname.match(/\/reports\/(fuel|heat|electro)\/(\d+)/);
    if (params.get('tickets') === '1' && m) {
        openTicketsModal(m[2]);
        params.delete('tickets');
        var query = params.toString();
        history.replaceState(history.state, '', window.location.pathname + (query ? '?' + query : ''));
    }
});
// document.addEventListener('DOMContentLoaded', updateOnlineCount);

// messageFlash теперь общий модуль из common-models (один источник для
// enPlans и erespondentN вместо двух разъехавшихся копий — см.
// common_models/static_assets/js/message-flash.js), подключается в
// base.html отдельным <script> перед этим файлом.

function addCsrfTokenToForm(form) {
    var csrfToken = document.querySelector('meta[name="csrf-token"]')?.content;
    if (!csrfToken) return;
    
    var csrfInput = form.querySelector('input[name="csrf_token"]');
    if (!csrfInput) {
        csrfInput = document.createElement('input');
        csrfInput.type = 'hidden';
        csrfInput.name = 'csrf_token';
        form.appendChild(csrfInput);
    }
    csrfInput.value = csrfToken;
}

function updateHeaderButtonStyle(agreedActive, controlActive, sentActive, exportActive, ticketsActive) {
    const agreedVersionButton = document.getElementById('agreedVersionButton');
    const controlVersionButton = document.getElementById('control_versionButton');
    const sentVersionButton = document.getElementById('sentVersionButton');
    const exportVersionButton = document.getElementById('export_versionButton');
    const toTicketsBtn = document.getElementById('toTicketsBtn');
    
    if (agreedActive) {
        agreedVersionButton.style.opacity = '1';
        agreedVersionButton.style.cursor = 'pointer';
        agreedVersionButton.querySelector('img').style.filter = 'none';
        agreedVersionButton.querySelector('a').style.filter = 'none';
    } else {
        agreedVersionButton.style.opacity = '0.5';
        agreedVersionButton.style.cursor = 'not-allowed';
        agreedVersionButton.querySelector('img').style.filter = 'grayscale(100%)';
        agreedVersionButton.querySelector('a').style.filter = 'grayscale(100%)';
    }
    if (controlActive) {
        controlVersionButton.style.opacity = '1';
        controlVersionButton.style.cursor = 'pointer';
        controlVersionButton.querySelector('img').style.filter = 'none';
        controlVersionButton.querySelector('a').style.filter = 'none';
    } else {
        controlVersionButton.style.opacity = '0.5';
        controlVersionButton.style.cursor = 'not-allowed';
        controlVersionButton.querySelector('img').style.filter = 'grayscale(100%)';
        controlVersionButton.querySelector('a').style.filter = 'grayscale(100%)';
    }
    if (sentActive) {
        sentVersionButton.style.opacity = '1';
        sentVersionButton.style.cursor = 'pointer';
        sentVersionButton.querySelector('img').style.filter = 'none';
        sentVersionButton.querySelector('a').style.filter = 'none';
    } else {
        sentVersionButton.style.opacity = '0.5';
        sentVersionButton.style.cursor = 'not-allowed';
        sentVersionButton.querySelector('img').style.filter = 'grayscale(100%)';
        sentVersionButton.querySelector('a').style.filter = 'grayscale(100%)';
    }
    if (exportActive) {
        exportVersionButton.style.opacity = '1';
        exportVersionButton.style.cursor = 'pointer';
        exportVersionButton.querySelector('img').style.filter = 'none';
        exportVersionButton.querySelector('a').style.filter = 'none';
    } else {
        exportVersionButton.style.opacity = '0.5';
        exportVersionButton.style.cursor = 'not-allowed';
        exportVersionButton.querySelector('img').style.filter = 'grayscale(100%)';
        exportVersionButton.querySelector('a').style.filter = 'grayscale(100%)';
    }
    if (ticketsActive) {
        toTicketsBtn.style.opacity = '1';
        toTicketsBtn.style.cursor = 'pointer';
        toTicketsBtn.querySelector('img').style.filter = 'none';
        toTicketsBtn.querySelector('a').style.filter = 'none';
    } else {
        toTicketsBtn.style.opacity = '0.5';
        toTicketsBtn.style.cursor = 'not-allowed';
        toTicketsBtn.querySelector('img').style.filter = 'grayscale(100%)';
        toTicketsBtn.querySelector('a').style.filter = 'grayscale(100%)';
    }
}

onPage(function() {
    document.querySelectorAll('.clear-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const input = this.previousElementSibling;
            if (input && input.tagName === 'INPUT') {
                input.value = '';
            }
        });
    });
});

function setupPasswordToggle(passwordFieldId, showIconClass, hideIconClass) {
    const passwordField = document.querySelector(`#${passwordFieldId}`);
    const showPasswordIcon = document.querySelector(`.${showIconClass}`); 
    const hidePasswordIcon = document.querySelector(`.${hideIconClass}`);
    
    if (passwordField && showPasswordIcon && hidePasswordIcon) {
        showPasswordIcon.style.display = 'none';
        hidePasswordIcon.style.display = 'none';

        function showIcons() {
            updateIconsVisibility();
            showPasswordIcon.style.visibility = 'visible';
            hidePasswordIcon.style.visibility = 'visible';
        }

        function hideIcons() {
            showPasswordIcon.style.visibility = 'hidden';
            hidePasswordIcon.style.visibility = 'hidden';
        }

        function updateIconsVisibility() {
            if (passwordField.type === 'password') {
                showPasswordIcon.style.display = 'inline';
                hidePasswordIcon.style.display = 'none';
            } else {
                showPasswordIcon.style.display = 'none';
                hidePasswordIcon.style.display = 'inline';
            }
        }

        passwordField.addEventListener('mouseover', showIcons);
        showPasswordIcon.addEventListener('mouseover', showIcons);
        hidePasswordIcon.addEventListener('mouseover', showIcons);

        passwordField.addEventListener('mouseout', hideIcons);
        showPasswordIcon.addEventListener('mouseout', hideIcons);
        hidePasswordIcon.addEventListener('mouseout', hideIcons);

        showPasswordIcon.addEventListener('click', function() {
            passwordField.type = 'text';
            updateIconsVisibility();
        });

        hidePasswordIcon.addEventListener('click', function() {
            passwordField.type = 'password';
            updateIconsVisibility();
        });
    }
}

function filterSentedReports() {
    var year = document.getElementById('selected-year-audit').value;
    var quarter = document.getElementById('selected-quarter-audit').value;
    var status = document.getElementById('status-audit').value;
    var infoSelector = document.getElementById('selector-info-audit');
    
    if (!quarter) {
        infoSelector.textContent = "Пожалуйста, выберите квартал";
        infoSelector.style.color = "#ef4444";
        infoSelector.style.fontSize = "14px";
        infoSelector.style.marginTop = "5px";
        
        var quarterGrid = document.getElementById('quarter-grid-not-full');
        if (quarterGrid) {
            quarterGrid.classList.add('pulse-animation');
            setTimeout(function() {
                quarterGrid.classList.remove('pulse-animation');
            }, 1500);
        }

        return;
    }

    var url = `/audit-area/${status}?year=${year}&quarter=${quarter}`;
    PageNav.go(url);
}

/* message-animation */
// (function() {
//     var alertBox = document.querySelector('.custom-alert');
//     if (alertBox) {
//         var progressBar = alertBox.querySelector('.notif-progress');
//         if (progressBar) {
//             progressBar.style.animation = 'runProgress-mes 7.7s linear forwards';
//         }
//         setTimeout(function() {
//             alertBox.classList.add('show');
//         }, 100); 

//         setTimeout(function() {
//             alertBox.classList.remove('show');
//             alertBox.classList.add('hidden');
//         }, 7700); 
//     }
// })();
/* end message-animation */

/* only numbers */
onPage(function() {
    document.querySelectorAll('.numericInput').forEach(function(input) {
        input.addEventListener('input', function() {
            this.value = this.value.replace(/\D/g, '');
        });
    });
});
/* end only numbers */

/* numbers + dot only */
onPage(function() {
document.querySelectorAll('.numeric_dotInput').forEach(function(input) {
    input.addEventListener('input', function(event) {
        var oldValue = this.value;
        var selectionStart = this.selectionStart;
        var selectionEnd = this.selectionEnd;
        var processedValue = oldValue.replace(/,/g, '.'); 
        var value = processedValue.replace(/[^\d.]/g, '');
        var parts = value.split('.');
        if (parts.length > 1) {
            value = parts[0] + '.' + parts[1].slice(0, 2);
        }
        
        if (value.startsWith('0') && value.length > 1 && value[1] !== '.') {
            value = value.substring(1);
        }

        if (!value.includes('.')) {
            value += '.00';
        }
        
        value = value.replace('.', ',');

        var oldCommaIndex = oldValue.indexOf(',');
        var newCommaIndex = value.indexOf(',');

        this.value = value;

        if (selectionEnd - selectionStart > 1) {
            this.setSelectionRange(selectionEnd, selectionEnd);
        } else if (selectionStart <= oldCommaIndex) {
            var cursorPos = selectionStart + (newCommaIndex - oldCommaIndex);
            this.setSelectionRange(cursorPos, cursorPos);
        } else {
            this.setSelectionRange(selectionStart, selectionStart);
        }
    });

    input.addEventListener('focus', function(event) {
        if (this.value === '') {
            this.value = '0,00';
        }

        var commaIndex = this.value.indexOf(',');
        if (commaIndex !== -1) {
            this.setSelectionRange(commaIndex, commaIndex);
        }
    });

    input.addEventListener('click', function(event) {
        this.select();
    });
});
});
/* end numbers + dot only */


/* SORT AND RESIZE TABLE */
function initResizableTables() {
    const tables = document.querySelectorAll('.table-report-area');
    tables.forEach(table => {
        const thElements = table.querySelectorAll('th.resizable');
        let isResizing = false;
        let startX = 0;
        let startWidth = 0;
        let currentTh = null;

        thElements.forEach(th => {
            const resizer = th.querySelector('.resizer');
            if (resizer) {
                resizer.addEventListener('mousedown', function(e) {
                    isResizing = true;
                    startX = e.clientX;
                    startWidth = th.offsetWidth;
                    currentTh = th;
                    document.body.style.cursor = 'col-resize';
                    e.preventDefault();
                });
            }
        });

        table.addEventListener('mousemove', function(e) {
            if (isResizing) {
                const newWidth = startWidth + (e.clientX - startX);
                currentTh.style.width = newWidth + 'px';
                currentTh.style.minWidth = newWidth + 'px';
            }
        });

        table.addEventListener('mouseup', function() {
            if (isResizing) {
                isResizing = false;
                document.body.style.cursor = '';
            }
        });

        table.addEventListener('mouseleave', function() {
            if (isResizing) {
                isResizing = false;
                document.body.style.cursor = '';
            }
        });
    });
}

function initTableSorting() {
    const table = document.getElementById('report-table');
    if (!table) return;

    const headers = table.querySelectorAll('th.resizable[data-sort-col]');
    
    headers.forEach(th => {
        const sortLabel = th.querySelector('.sort-label');
        if (!sortLabel) return;
        
        sortLabel.style.cursor = 'pointer';
        
        sortLabel.addEventListener('click', (e) => {
            if (e.target.classList && e.target.classList.contains('resizer')) return;
            if (e.target.closest('.resizer')) return;
            
            const sortCol = th.getAttribute('data-sort-col');
            if (!sortCol) return;

            let currentDirection = th.getAttribute('data-sort-direction');
            let newDirection;
            
            const allThs = table.querySelectorAll('th.resizable');
            allThs.forEach(t => {
                t.removeAttribute('data-sort-direction');
                t.classList.remove('sort-active');
            });
            
            if (!currentDirection || currentDirection === 'desc') {
                newDirection = 'asc';
            } else {
                newDirection = 'desc';
            }
            
            th.setAttribute('data-sort-direction', newDirection);
            th.classList.add('sort-active');
            
            sortTable(table, sortCol, newDirection);
        });
    });
}

function initSecondTableSorting() {
    const table = document.getElementById('fuel-table-report');
    if (!table) return;

    const headers = table.querySelectorAll('th.resizable[data-sort-col]');
    
    headers.forEach(th => {
        const sortLabel = th.querySelector('.sort-label');
        if (!sortLabel) return;
        
        sortLabel.style.cursor = 'pointer';
        
        sortLabel.addEventListener('click', (e) => {
            if (e.target.classList && e.target.classList.contains('resizer')) return;
            if (e.target.closest('.resizer')) return;
            
            const sortCol = th.getAttribute('data-sort-col');
            if (!sortCol) return;

            let currentDirection = th.getAttribute('data-sort-direction');
            let newDirection;
            
            const allThs = table.querySelectorAll('th.resizable');
            allThs.forEach(t => {
                t.removeAttribute('data-sort-direction');
                t.classList.remove('sort-active');
            });
            
            if (!currentDirection || currentDirection === 'desc') {
                newDirection = 'asc';
            } else {
                newDirection = 'desc';
            }
            
            th.setAttribute('data-sort-direction', newDirection);
            th.classList.add('sort-active');
            
            sortSecondTable(table, sortCol, newDirection);
        });
    });
}

function sortTable(table, column, direction) {
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr.report_row'));
    
    // В строке на одну ячейку больше, чем в шапке: третья — скрытый номер отчёта.
    const headerIndex = Array.from(table.querySelectorAll('thead th')).findIndex(th => th.dataset.sortCol === column);
    if (headerIndex === -1) return;
    const columnIndex = headerIndex + 1;
    
    const statusOrder = {
        'Заполнение': 1,
        'Контроль пройден': 2,
        'Согласовано': 3,
        'На рассмотрении': 4,
        'Есть замечания': 5,
        'Одобрен': 6,
        'Готов к удалению': 7
    };
    
    const sortedRows = rows.sort((rowA, rowB) => {
        const cellA = rowA.children[columnIndex];
        const cellB = rowB.children[columnIndex];
        
        let valueA, valueB;
        
        if (column === 'name') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } else if (column === 'region') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } else if (column === 'okpo' || column === 'unp') {
            valueA = cellA.querySelector('input')?.value.trim() || cellA.textContent.trim();
            valueB = cellB.querySelector('input')?.value.trim() || cellB.textContent.trim();
        } else if (column === 'quarter') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10);
            valueB = parseInt(rawB, 10);
        } else if (column === 'year') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10);
            valueB = parseInt(rawB, 10);
        } else if (column === 'time') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            const parseDate = (str) => {
                const parts = str.split('-');
                return new Date(parts[2], parts[1] - 1, parts[0]);
            };
            valueA = parseDate(rawA);
            valueB = parseDate(rawB);
        } else if (column === 'status') {
            const textA = cellA.textContent.trim();
            const textB = cellB.textContent.trim();
            valueA = statusOrder[textA] || 999;
            valueB = statusOrder[textB] || 999;
        }
        
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return direction === 'asc' ? valueA - valueB : valueB - valueA;
        }
        
        if (valueA < valueB) return direction === 'asc' ? -1 : 1;
        if (valueA > valueB) return direction === 'asc' ? 1 : -1;
        return 0;
    });
    
    sortedRows.forEach(row => tbody.appendChild(row));
}

function sortSecondTable(table, column, direction) {
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr.section_row'));
    
    let columnIndex;
    
    switch(column) {
        case 'name':  
            columnIndex = 1;
            break;
        case 'code': 
            columnIndex = 2;
            break;
        case 'oked':    
            columnIndex = 3;
            break;
        case 'ed-izm': 
            columnIndex = 4;
            break;
        case 'section-1': 
            columnIndex = 5;
            break;
        case 'section-2': 
            columnIndex = 6;
            break;
        case 'section-3': 
            columnIndex = 7;
            break;
        case 'section-4': 
            columnIndex = 8;
            break;
        case 'section-5': 
            columnIndex = 9;
            break;
        case 'section-6': 
            columnIndex = 10;
            break;
        case 'note': 
            columnIndex = 11;
            break;
        default:
            columnIndex = -1;
    }
    
    if (columnIndex === -1) return;
    
    const specialCodes = ['9001', '9010', '9100'];
    
    const normalRows = [];
    const specialRows = [];
    
    rows.forEach(row => {
        const codeCell = row.children[2];
        const codeValue = codeCell.querySelector('input')?.value.trim() || codeCell.textContent.trim();
        
        if (specialCodes.includes(codeValue)) {
            specialRows.push(row);
        } else {
            normalRows.push(row);
        }
    });
    
    const sortedNormalRows = normalRows.sort((rowA, rowB) => {
        const cellA = rowA.children[columnIndex];
        const cellB = rowB.children[columnIndex];
        
        let valueA, valueB;
        
        if (column === 'name') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'code') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'oked') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'ed-izm') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'note') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            
            const cleanA = rawA ? rawA.toString().replace(',', '.') : '0';
            const cleanB = rawB ? rawB.toString().replace(',', '.') : '0';
            
            valueA = parseFloat(cleanA) || 0;
            valueB = parseFloat(cleanB) || 0;
        }
        
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return direction === 'asc' ? valueA - valueB : valueB - valueA;
        }
        
        if (valueA < valueB) return direction === 'asc' ? -1 : 1;
        if (valueA > valueB) return direction === 'asc' ? 1 : -1;
        return 0;
    });
    
    const allSortedRows = [...sortedNormalRows, ...specialRows];
    allSortedRows.forEach(row => tbody.appendChild(row));
}



function sortFuelTable(table, column, direction) {
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr.section_row'));
    
    let columnIndex;
    
    switch(column) {
        case 'name':  
            columnIndex = 1;
            break;
        case 'code': 
            columnIndex = 2;
            break;
        case 'oked':    
            columnIndex = 3;
            break;
        case 'ed-izm': 
            columnIndex = 4;
            break;
        case 'section-1': 
            columnIndex = 5;
            break;
        case 'section-2': 
            columnIndex = 6;
            break;
        case 'section-3': 
            columnIndex = 7;
            break;
        case 'section-4': 
            columnIndex = 8;
            break;
        case 'section-5': 
            columnIndex = 9;
            break;
        case 'section-6': 
            columnIndex = 10;
            break;
        case 'note': 
            columnIndex = 11;
            break;
        default:
            columnIndex = -1;
    }
    
    if (columnIndex === -1) return;
    
    // Специальные коды, которые должны быть внизу
    const specialCodes = ['9001', '9010', '9100'];
    
    const normalRows = [];
    const specialRows = [];
    
    rows.forEach(row => {
        const codeCell = row.children[2];
        const codeValue = codeCell.querySelector('input')?.value.trim() || codeCell.textContent.trim();
        
        if (specialCodes.includes(codeValue)) {
            specialRows.push(row);
        } else {
            normalRows.push(row);
        }
    });
    
    const sortedNormalRows = normalRows.sort((rowA, rowB) => {
        const cellA = rowA.children[columnIndex];
        const cellB = rowB.children[columnIndex];
        
        let valueA, valueB;
        
        if (column === 'name') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'code') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'oked') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'ed-izm') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'note') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            const cleanA = rawA ? rawA.toString().replace(',', '.') : '0';
            const cleanB = rawB ? rawB.toString().replace(',', '.') : '0';
            valueA = parseFloat(cleanA) || 0;
            valueB = parseFloat(cleanB) || 0;
        }
        
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return direction === 'asc' ? valueA - valueB : valueB - valueA;
        }
        
        if (valueA < valueB) return direction === 'asc' ? -1 : 1;
        if (valueA > valueB) return direction === 'asc' ? 1 : -1;
        return 0;
    });
    
    const allSortedRows = [...sortedNormalRows, ...specialRows];
    allSortedRows.forEach(row => tbody.appendChild(row));
}


function sortHeatTable(table, column, direction) {
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr.section_row'));
    
    let columnIndex;
    
    switch(column) {
        case 'name':  
            columnIndex = 1;
            break;
        case 'code': 
            columnIndex = 2;
            break;
        case 'oked':    
            columnIndex = 3;
            break;
        case 'ed-izm': 
            columnIndex = 4;
            break;
        case 'section-1': 
            columnIndex = 5;
            break;
        case 'section-2': 
            columnIndex = 6;
            break;
        case 'section-3': 
            columnIndex = 7;
            break;
        case 'section-4': 
            columnIndex = 8;
            break;
        case 'section-5': 
            columnIndex = 9;
            break;
        case 'section-6': 
            columnIndex = 10;
            break;
        case 'note': 
            columnIndex = 11;
            break;
        default:
            columnIndex = -1;
    }
    
    if (columnIndex === -1) return;
    
    const specialCodes = ['9001', '9010', '9100'];
    const normalRows = [];
    const specialRows = [];
    
    rows.forEach(row => {
        const codeCell = row.children[2];
        const codeValue = codeCell.querySelector('input')?.value.trim() || codeCell.textContent.trim();
        
        if (specialCodes.includes(codeValue)) {
            specialRows.push(row);
        } else {
            normalRows.push(row);
        }
    });
    
    const sortedNormalRows = normalRows.sort((rowA, rowB) => {
        const cellA = rowA.children[columnIndex];
        const cellB = rowB.children[columnIndex];
        
        let valueA, valueB;
        
        if (column === 'name') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'code') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'oked') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'ed-izm') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'note') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            const cleanA = rawA ? rawA.toString().replace(',', '.') : '0';
            const cleanB = rawB ? rawB.toString().replace(',', '.') : '0';
            valueA = parseFloat(cleanA) || 0;
            valueB = parseFloat(cleanB) || 0;
        }
        
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return direction === 'asc' ? valueA - valueB : valueB - valueA;
        }
        
        if (valueA < valueB) return direction === 'asc' ? -1 : 1;
        if (valueA > valueB) return direction === 'asc' ? 1 : -1;
        return 0;
    });
    
    const allSortedRows = [...sortedNormalRows, ...specialRows];
    allSortedRows.forEach(row => tbody.appendChild(row));
}


function sortElectroTable(table, column, direction) {
    const tbody = table.querySelector('tbody');
    const rows = Array.from(tbody.querySelectorAll('tr.section_row'));
    
    let columnIndex;
    
    switch(column) {
        case 'name':  
            columnIndex = 1;
            break;
        case 'code': 
            columnIndex = 2;
            break;
        case 'oked':    
            columnIndex = 3;
            break;
        case 'ed-izm': 
            columnIndex = 4;
            break;
        case 'section-1': 
            columnIndex = 5;
            break;
        case 'section-2': 
            columnIndex = 6;
            break;
        case 'section-3': 
            columnIndex = 7;
            break;
        case 'section-4': 
            columnIndex = 8;
            break;
        case 'section-5': 
            columnIndex = 9;
            break;
        case 'section-6': 
            columnIndex = 10;
            break;
        case 'note': 
            columnIndex = 11;
            break;
        default:
            columnIndex = -1;
    }
    
    if (columnIndex === -1) return;
    
    const specialCodes = ['9001', '9010', '9100'];
    const normalRows = [];
    const specialRows = [];
    
    rows.forEach(row => {
        const codeCell = row.children[2];
        const codeValue = codeCell.querySelector('input')?.value.trim() || codeCell.textContent.trim();
        
        if (specialCodes.includes(codeValue)) {
            specialRows.push(row);
        } else {
            normalRows.push(row);
        }
    });
    
    const sortedNormalRows = normalRows.sort((rowA, rowB) => {
        const cellA = rowA.children[columnIndex];
        const cellB = rowB.children[columnIndex];
        
        let valueA, valueB;
        
        if (column === 'name') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'code') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'oked') {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            valueA = parseInt(rawA, 10) || 0;
            valueB = parseInt(rawB, 10) || 0;
        } 
        else if (column === 'ed-izm') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else if (column === 'note') {
            valueA = cellA.querySelector('input')?.value.trim().toLowerCase() || cellA.textContent.trim().toLowerCase();
            valueB = cellB.querySelector('input')?.value.trim().toLowerCase() || cellB.textContent.trim().toLowerCase();
        } 
        else {
            const rawA = cellA.querySelector('input')?.value || cellA.textContent.trim();
            const rawB = cellB.querySelector('input')?.value || cellB.textContent.trim();
            const cleanA = rawA ? rawA.toString().replace(',', '.') : '0';
            const cleanB = rawB ? rawB.toString().replace(',', '.') : '0';
            valueA = parseFloat(cleanA) || 0;
            valueB = parseFloat(cleanB) || 0;
        }
        
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return direction === 'asc' ? valueA - valueB : valueB - valueA;
        }
        
        if (valueA < valueB) return direction === 'asc' ? -1 : 1;
        if (valueA > valueB) return direction === 'asc' ? 1 : -1;
        return 0;
    });
    
    const allSortedRows = [...sortedNormalRows, ...specialRows];
    allSortedRows.forEach(row => tbody.appendChild(row));
}

function initTableSortingAudit() {
    // Топливная таблица
    const fuelTable = document.querySelector('#fuel_section_table .table-report-area');
    if (fuelTable) {
        const headers = fuelTable.querySelectorAll('th.resizable[data-sort-col]');
        headers.forEach(th => {
            const sortLabel = th.querySelector('.sort-label');
            if (!sortLabel) return;
            
            sortLabel.style.cursor = 'pointer';
            
            sortLabel.addEventListener('click', (e) => {
                if (e.target.classList && e.target.classList.contains('resizer')) return;
                if (e.target.closest('.resizer')) return;
                
                const sortCol = th.getAttribute('data-sort-col');
                if (!sortCol) return;
                
                let currentDirection = th.getAttribute('data-sort-direction');
                let newDirection;
                
                const allThs = fuelTable.querySelectorAll('th.resizable');
                allThs.forEach(t => {
                    t.removeAttribute('data-sort-direction');
                    t.classList.remove('sort-active');
                });
                
                if (!currentDirection || currentDirection === 'desc') {
                    newDirection = 'asc';
                } else {
                    newDirection = 'desc';
                }
                
                th.setAttribute('data-sort-direction', newDirection);
                th.classList.add('sort-active');
                
                sortFuelTable(fuelTable, sortCol, newDirection);
            });
        });
    }
    
    // Тепловая таблица
    const heatTable = document.querySelector('#heat_section_table .table-report-area');
    if (heatTable) {
        const headers = heatTable.querySelectorAll('th.resizable[data-sort-col]');
        headers.forEach(th => {
            const sortLabel = th.querySelector('.sort-label');
            if (!sortLabel) return;
            
            sortLabel.style.cursor = 'pointer';
            
            sortLabel.addEventListener('click', (e) => {
                if (e.target.classList && e.target.classList.contains('resizer')) return;
                if (e.target.closest('.resizer')) return;
                
                const sortCol = th.getAttribute('data-sort-col');
                if (!sortCol) return;
                
                let currentDirection = th.getAttribute('data-sort-direction');
                let newDirection;
                
                const allThs = heatTable.querySelectorAll('th.resizable');
                allThs.forEach(t => {
                    t.removeAttribute('data-sort-direction');
                    t.classList.remove('sort-active');
                });
                
                if (!currentDirection || currentDirection === 'desc') {
                    newDirection = 'asc';
                } else {
                    newDirection = 'desc';
                }
                
                th.setAttribute('data-sort-direction', newDirection);
                th.classList.add('sort-active');
                
                sortHeatTable(heatTable, sortCol, newDirection);
            });
        });
    }
    
    // Электро таблица
    const electroTable = document.querySelector('#electro_section_table .table-report-area');
    if (electroTable) {
        const headers = electroTable.querySelectorAll('th.resizable[data-sort-col]');
        headers.forEach(th => {
            const sortLabel = th.querySelector('.sort-label');
            if (!sortLabel) return;
            
            sortLabel.style.cursor = 'pointer';
            
            sortLabel.addEventListener('click', (e) => {
                if (e.target.classList && e.target.classList.contains('resizer')) return;
                if (e.target.closest('.resizer')) return;
                
                const sortCol = th.getAttribute('data-sort-col');
                if (!sortCol) return;
                
                let currentDirection = th.getAttribute('data-sort-direction');
                let newDirection;
                
                const allThs = electroTable.querySelectorAll('th.resizable');
                allThs.forEach(t => {
                    t.removeAttribute('data-sort-direction');
                    t.classList.remove('sort-active');
                });
                
                if (!currentDirection || currentDirection === 'desc') {
                    newDirection = 'asc';
                } else {
                    newDirection = 'desc';
                }
                
                th.setAttribute('data-sort-direction', newDirection);
                th.classList.add('sort-active');
                
                sortElectroTable(electroTable, sortCol, newDirection);
            });
        });
    }
}

onPage(() => {
    initTableSortingAudit();
});

onPage(() => {
    if(document.querySelector('.table-report-area')){
        initResizableTables();
        initTableSorting();
        initSecondTableSorting();
    }
});
/* SORT AND RESIZE TABLE END*/





// Меню пользователя: на компьютере — список под аватаром, на телефоне —
// шторка снизу с разделами плитками (mobile.css), как в enPlans. Шторка
// переносится в <body>: у шапки есть transform, и position:fixed внутри неё
// отсчитывался бы от шапки, а не от окна.
const drawerMedia = window.matchMedia('(max-width: 768px)');
const getOverlay = () => document.querySelector('.overlay');
let userMenuHome = null;

function closeUserMenu() {
    const menu = document.getElementById('user-navigation');
    if (!menu || !menu.classList.contains('show')) return;
    menu.classList.remove('show');
    menu.classList.add('hidden');
    getOverlay()?.classList.remove('show');
    document.body.classList.remove('drawer-open');
    document.querySelector('.user-container')?.setAttribute('aria-expanded', 'false');
}

// Раздел, в котором сейчас пользователь: страницы меняются без перезагрузки,
// поэтому отмечаем его на каждой странице и при каждом открытии меню.
function markCurrentItem(items) {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    items.forEach((item) => {
        const href = item.dataset.navHref.split('?')[0];
        const section = href.startsWith('/audit-area') ? '/audit-area' : href;
        const current = path === href || (section !== '/' && section !== '/profile' && path.startsWith(`${section}/`));
        if (current) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    });
}

// Шапка: отметка раздела и белый фон, как только страницу прокрутили.
onPage(function() {
    markCurrentItem(document.querySelectorAll('.header-center [data-nav-href]'));
    syncHeaderFill();
});
function syncHeaderFill() {
    document.querySelector('.fixed-header')?.classList.toggle('is-filled', window.scrollY > 8);
}
window.addEventListener('scroll', syncHeaderFill, { passive: true });

// «Прочее» в шапке администратора: мышью открывается наведением, пальцем и с
// клавиатуры — нажатием. Шапка при переходах не меняется, обработчики одни.
(function initExtraMenu() {
    const root = document.querySelector('.admin-dropdown');
    if (!root) return;
    const button = root.querySelector('.menu-text');
    let openedAt = 0;
    let timer = null;

    function toggle(open) {
        clearTimeout(timer);
        if (open && !root.classList.contains('is-open')) openedAt = Date.now();
        root.classList.toggle('is-open', open);
        button.setAttribute('aria-expanded', String(open));
    }

    root.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') toggle(true); });
    root.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') timer = setTimeout(toggle, 180, false);
    });
    // Щелчок сразу после наведения не должен закрыть только что открытое.
    button.addEventListener('click', () => {
        toggle(!root.classList.contains('is-open') || Date.now() - openedAt < 400);
    });
    root.querySelector('.admin-dropdown-menu').addEventListener('click', () => toggle(false));
    root.addEventListener('focusout', (e) => {
        if (e.relatedTarget && !root.contains(e.relatedTarget)) toggle(false);
    });
    document.addEventListener('pointerdown', (e) => { if (!root.contains(e.target)) toggle(false); });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !root.classList.contains('is-open')) return;
        if (root.contains(document.activeElement)) button.focus();
        toggle(false);
    });
})();

function openUserMenu() {
    const menu = document.getElementById('user-navigation');
    if (!menu) return;
    markCurrentItem(menu.querySelectorAll('.nav-menu-list > [data-nav-href]'));
    menu.classList.remove('hidden');
    menu.classList.add('show');
    document.querySelector('.user-container')?.setAttribute('aria-expanded', 'true');
    // Затемнение — только под шторкой на телефоне; на компьютере у меню тень.
    if (drawerMedia.matches) {
        getOverlay()?.classList.add('show');
        document.body.classList.add('drawer-open');
        menu.focus({ preventScroll: true });
    }
}

function placeUserMenu() {
    const menu = document.getElementById('user-navigation');
    if (!menu || !userMenuHome) return;
    closeUserMenu();
    if (drawerMedia.matches) document.body.appendChild(menu);
    else userMenuHome.appendChild(menu);
}

// Шторку на телефоне (меню, чат) можно закрыть, потянув вниз за ручку или заголовок.
function initSheetSwipe(sheet, head, media, close) {
    if (!sheet || !head) return;
    let startY = null;
    let startTime = 0;
    let shift = 0;

    head.addEventListener('pointerdown', (e) => {
        if (!media.matches || !e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
        startY = e.clientY;
        startTime = e.timeStamp;
        shift = 0;
        head.setPointerCapture(e.pointerId);
        sheet.classList.add('is-dragging');
    });
    head.addEventListener('pointermove', (e) => {
        if (startY === null) return;
        shift = Math.max(0, e.clientY - startY);
        sheet.style.transform = `translateY(${shift}px)`;
    });
    const finish = (e) => {
        if (startY === null) return;
        const fast = shift > 30 && shift / Math.max(1, e.timeStamp - startTime) > 0.5;
        startY = null;
        sheet.classList.remove('is-dragging');
        sheet.style.transform = '';
        if (e.type === 'pointerup' && (shift > 90 || fast)) close();
    };
    head.addEventListener('pointerup', finish);
    head.addEventListener('pointercancel', finish);
}

document.addEventListener('DOMContentLoaded', function() {
    const menu = document.getElementById('user-navigation');
    const trigger = document.querySelector('.user-container');
    if (!menu || !trigger) return;
    userMenuHome = menu.parentElement;
    placeUserMenu();
    drawerMedia.addEventListener('change', placeUserMenu);
    initSheetSwipe(menu, menu.querySelector('.user-nav-head'), drawerMedia, closeUserMenu);

    trigger.addEventListener('click', () => {
        if (menu.classList.contains('show')) closeUserMenu();
        else openUserMenu();
    });
    trigger.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        trigger.click();
    });
    document.addEventListener('click', (e) => {
        // Выбран пункт или нажато мимо меню. Переключатель режима меню не закрывает.
        const item = e.target.closest('#user-navigation button');
        if (item ? !item.hasAttribute('data-newyear-toggle') : !e.target.closest('#user-navigation, .user-container')) closeUserMenu();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUserMenu(); });
});

// Чат поддержки (common_models.assistant) на телефоне — такая же шторка: стили
// в mobile.css, здесь подложка, свайп и место под экранную клавиатуру.
document.addEventListener('DOMContentLoaded', function initChatSheet() {
    const chat = document.getElementById('cmAssistant');
    if (!chat || !window.ChatModule) return;
    const phone = window.matchMedia('(max-width: 480px)');
    const view = window.visualViewport;
    let shown = false;

    const fitKeyboard = () => {
        const covered = view ? window.innerHeight - view.height - view.offsetTop : 0;
        if (shown && covered > 1) {
            chat.style.setProperty('--cma-keyboard', `${covered}px`);
            chat.style.setProperty('--cma-room', `${view.height - 8}px`);
        } else {
            chat.style.removeProperty('--cma-keyboard');
            chat.style.removeProperty('--cma-room');
        }
    };
    const sync = () => {
        const open = phone.matches && chat.classList.contains('is-open');
        if (open === shown) return;
        shown = open;
        getOverlay()?.classList.toggle('show', open);
        document.body.classList.toggle('drawer-open', open);
        fitKeyboard();
    };

    new MutationObserver(sync).observe(chat, { attributes: true, attributeFilter: ['class'] });
    phone.addEventListener('change', sync);
    view?.addEventListener('resize', fitKeyboard);
    view?.addEventListener('scroll', fitKeyboard);
    getOverlay()?.addEventListener('click', () => { if (shown) window.ChatModule.close(); });
    // Ссылка из чата открывает страницу под шторкой — убираем её с экрана.
    chat.addEventListener('click', (e) => { if (shown && e.target.closest('a[href]')) window.ChatModule.close(); });
    initSheetSwipe(chat, chat.querySelector('.cma-head'), phone, window.ChatModule.close);
});

// Закрыть всё, что открыто поверх страницы, — перед сменой страницы (page-nav.js).
function closePageOverlays() {
    closeUserMenu();
    if (confirmModalCleanup) confirmModalCleanup(false);
    document.getElementById('ticketsModal')?.classList.remove('active');
    if (window.CookieConsent) window.CookieConsent.closeSettings();
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
}

onPage(function () {
    setupPasswordToggle('password-field', 'show-icon', 'hide-icon');
    setupPasswordToggle('password-field1', 'show-icon1', 'hide-icon1');
    if (typeof window.initInfoModal === 'function') window.initInfoModal();

    /* ============= report_area =============*/
    var reportRows = document.querySelectorAll('.report_row');
    var previousReportRow = null;
    var contextMenuReport = document.getElementById('contextMenu_report');
    var longPressTimer = null;
    var LONG_PRESS_DELAY = 500;
    var isLongPress = false;

    // Дублирует контекстное меню строки на кнопки в под-меню (content-pod-menu):
    // доступно, только когда в таблице выбрана строка отчёта.
    function syncReportPodActions() {
        var hasRow = !!document.querySelector('.report_row.active-report');
        ['pod-edit-period-btn', 'pod-copy-report-btn', 'pod-delete-report-btn'].forEach(function(id) {
            var btn = document.getElementById(id);
            if (btn) btn.classList.toggle('disabled', !hasRow);
        });
    }

    function showContextMenu(event, row) {
        event.preventDefault();

        if (row.dataset.id) {
            selectedReportId = row.dataset.id;

            if (previousReportRow !== null) {
                previousReportRow.classList.remove('active-report');
            }
            row.classList.add('active-report');

            updateHeaderButtonStyle(true, true, true, true, true);
            previousReportRow = row;
            syncReportPodActions();

            var pageX, pageY;

            if (event.touches) {
                pageX = event.touches[0].pageX;
                pageY = event.touches[0].pageY;
            } else {
                pageX = event.pageX;
                pageY = event.pageY;
            }

            if (contextMenuReport) {
                contextMenuReport.style.top = pageY + 'px';
                contextMenuReport.style.display = 'flex';
                // Не выпускаем меню за правый край экрана.
                var maxLeft = window.scrollX + document.documentElement.clientWidth - contextMenuReport.offsetWidth - 8;
                contextMenuReport.style.left = Math.max(8, Math.min(pageX, maxLeft)) + 'px';
            }
        }
    }

    function bindReportRows() {
        document.querySelectorAll('.report_row').forEach(function(row) {
            if (row.dataset.bound === '1') return;
            row.dataset.bound = '1';

            row.addEventListener('click', function(event) {
                if (isLongPress) {
                    isLongPress = false;
                    return;
                }

                activeRow = null;
                updateHeaderButtonStyle(true, true, true, true, true);
                if (this.dataset.id) {
                    selectedReportId = this.dataset.id;
                    if (this.classList.contains('active-report')) {
                        this.classList.remove('active-report');
                        previousReportRow = null;
                        updateHeaderButtonStyle(false, false, false, false, false);
                    } else {
                        if (previousReportRow !== null) {
                            previousReportRow.classList.remove('active-report');
                        }
                        this.classList.add('active-report');
                        previousReportRow = this;
                    }
                }
                syncReportPodActions();
            });

            row.addEventListener('contextmenu', function(event) {
                event.preventDefault();
                showContextMenu(event, this);
            });

            row.addEventListener('touchstart', function(event) {
                isLongPress = false;
                longPressTimer = setTimeout(() => {
                    isLongPress = true;
                    showContextMenu(event, row);
                    if (navigator.vibrate) {
                        navigator.vibrate(50);
                    }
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

    bindReportRows();

    document.addEventListener('click', function(event) {
        if (contextMenuReport && !contextMenuReport.contains(event.target)) {
            contextMenuReport.style.display = 'none';
        }
    });

    document.addEventListener('touchstart', function(event) {
        if (contextMenuReport && !contextMenuReport.contains(event.target)) {
            contextMenuReport.style.display = 'none';
        }
    });
    /*end*/

    if(document.getElementById('add_report_modal')){
        handleModal(document.getElementById('add_report_modal'), document.getElementById('link_add_report'));
    }
    if(document.getElementById('SentModal')){
        SignModal.bind(document.getElementById('sentVersionButton'));
    }
    if(document.getElementById('change_period_report_modal')){
        handleModal(document.getElementById('change_period_report_modal'), document.getElementById('link_change_report'));
        link_change_report = document.getElementById('link_change_report')
        link_change_report.addEventListener('click', function(event) {
            event.preventDefault();
            var reportRow = document.querySelector('.report_row.active-report');
            if (reportRow) {
                var reportId = reportRow.querySelector('#report_id').value;
                var reportYear = reportRow.querySelector('#report_year').value;
                var reportQuarter = reportRow.querySelector('#report_quarter').value;

                document.getElementById('modal_change_report_id').value = reportId;
                document.getElementById('selected-year-change').value = reportYear;
                document.getElementById('selected-quarter-change').value = reportQuarter;

                if (window.periodSelectors && window.periodSelectors.change) {
                    window.periodSelectors.change.setYear(parseInt(reportYear));
                    if (reportQuarter) {
                        window.periodSelectors.change.setQuarter(reportQuarter);
                    }
                }
            }
            change_period_report_modal.classList.add('active');
            contextMenuReport.style.display = 'none';
        });

    }
    
    if(document.getElementById('copy_report_modal')){
        handleModal(document.getElementById('copy_report_modal'), document.getElementById('link_coppy_report'));
            link_coppy_report.addEventListener('click', function(event) {
            event.preventDefault();
            var reportRow = document.querySelector('.report_row.active-report');
            if (reportRow) {
                var reportId = reportRow.querySelector('#report_id').value;
                var reportYear = reportRow.querySelector('#report_year').value;
                var reportQuarter = reportRow.querySelector('#report_quarter').value;

                document.getElementById('modal_copy_report_id').value = reportId;
                document.getElementById('selected-year-copy').value = reportYear;
                document.getElementById('selected-quarter-copy').value = reportQuarter;

                if (window.periodSelectors && window.periodSelectors.copy) {
                    window.periodSelectors.copy.setYear(parseInt(reportYear));
                    if (reportQuarter) {
                        window.periodSelectors.copy.setQuarter(reportQuarter);
                    }
                }
            }
            copy_report_modal.classList.add('active');
            contextMenuReport.style.display = 'none';
        });
    }


    if(document.getElementById('del_reportButton')){
        const del_reportButton = document.getElementById('del_reportButton');
        del_reportButton.addEventListener('click', function(event) {
            var activeRow = document.querySelector('.report_row.active-report');
            if (activeRow !== null) {
                var ReportId = activeRow.dataset.id;
                if (ReportId) {
                    var deleteForm = document.getElementById('deleteReport');
                    deleteForm.action = '/delete-report/' + ReportId;
                    addCsrfTokenToForm(deleteForm);
                }
            } else {
                alert('Выберите отчет для удаления');
                event.preventDefault();
            }
        });
   }


    if(document.getElementById('del_reportButton')){
        const controlVersionButton = document.getElementById('control_versionButton');
        controlVersionButton.addEventListener('click', function(event) {
            var activeControlRow = document.querySelector('.report_row.active-report');
            if (activeControlRow !== null) {
                var controlForm = document.getElementById('control-version-form');
                var id = activeControlRow.dataset.versionId;
                if (id) {
                    controlForm.action = '/control-version/' + id;
                    addCsrfTokenToForm(controlForm);
                    Process.submit(controlForm, { scene: 'control', title: 'Проверяем отчёт…', doneTitle: 'Контроль пройден' });
                }
            } else {
                event.preventDefault();
            }
        });
    }

    if(document.getElementById('agreedVersionButton')){
        const agreedVersionButton = document.getElementById('agreedVersionButton');
        agreedVersionButton.addEventListener('click', function(event) {
            var activeRow = document.querySelector('.report_row.active-report');
            if (activeRow !== null) {
                var agreedForm = document.getElementById('agreed-version-form');
                var id = activeRow.dataset.versionId;
                if (id) {
                    agreedForm.action = '/agreed-version/' + id;
                    addCsrfTokenToForm(agreedForm);
                    Process.submit(agreedForm, { scene: 'agree', title: 'Согласовываем отчёт…', doneTitle: 'Отчёт согласован' });
                }
            } else {
                event.preventDefault();
            }
        });
    }

    if(document.getElementById('export_versionButton')){
        const exportVersionButton = document.getElementById('export_versionButton');
        exportVersionButton.addEventListener('click', function(event) {
            var activeexportRow = document.querySelector('.report_row.active-report');
            if (activeexportRow !== null) {
                var exportForm = document.getElementById('export-version-form');
                var id = activeexportRow.dataset.versionId;
                if (id) {
                    exportForm.action = '/export-version/' + id;
                    addCsrfTokenToForm(exportForm);
                    Process.download(exportForm, { scene: 'xlsx', title: 'Собираем таблицу Excel…', doneTitle: 'Файл скачивается' });
                }
            } else {
                event.preventDefault();
            }
        });
    }

    if(document.getElementById('toTicketsBtn')){
        const toTicketsBtn = document.getElementById('toTicketsBtn');
        toTicketsBtn.addEventListener('click', function(event) {
            var activeRow = document.querySelector('.report_row.active-report');
            if (activeRow !== null) {
                var id = activeRow.dataset.versionId;
                if (id) {
                    openTicketsModal(id);
                }
            } else {
                event.preventDefault();
            }
        });
    }

    // ===== /reports: пункты под-меню Редактировать период / Скопировать /
    //       Удалить — просто перенаправляют клик на кнопки контекстного меню
    //       строки (вся логика заполнения модалок уже там). =====
    (function() {
        var map = {
            'pod-edit-period-btn': 'link_change_report',
            'pod-copy-report-btn': 'link_coppy_report',
            'pod-delete-report-btn': 'del_reportButton'
        };
        Object.keys(map).forEach(function(podId) {
            var pod = document.getElementById(podId);
            var target = document.getElementById(map[podId]);
            if (!pod || !target) return;
            pod.addEventListener('click', function() {
                if (pod.classList.contains('disabled')) return;
                target.click();
            });
        });
        syncReportPodActions();
    })();

    // ===== /reports: Добавить / Изменить период / Копировать / Удалить —
    //       через AJAX, без полной перезагрузки: обновляется только таблица
    //       отчётов, позиция прокрутки сохраняется (как в enPlans). =====
    (function() {
        var tbody = document.getElementById('reports-tbody');
        // Только страница «Отчёты» автора: на странице проверки тоже есть
        // #reports-tbody и форма #deleteReport (там это «Отменить действие»).
        if (!tbody || !document.getElementById('add_report_modal')) return;

        function refreshReportsTable() {
            return fetch('/reports/partial/rows', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
                .then(function(r) { return r.ok ? r.text() : null; })
                .then(function(html) {
                    if (html == null) return;
                    tbody.innerHTML = html;

                    // После удаления последнего отчёта строк не остаётся —
                    // показываем заглушку "Нет доступных отчетов" и прячем
                    // таблицу (и наоборот при появлении первого отчёта).
                    var hasRows = tbody.querySelector('tr.report_row') != null;
                    var table = document.getElementById('report-table');
                    var emptyState = document.getElementById('reports-empty-state');
                    if (table) table.style.display = hasRows ? '' : 'none';
                    if (emptyState) emptyState.style.display = hasRows ? 'none' : '';

                    previousReportRow = null;
                    updateHeaderButtonStyle(false, false, false, false, false);
                    bindReportRows();
                    syncReportPodActions();
                });
        }

        function ajaxReportForm(form, closeModalId, confirmFn) {
            form.addEventListener('submit', function(e) {
                e.preventDefault();
                var confirmed = confirmFn ? confirmFn() : Promise.resolve(true);
                confirmed.then(function(ok) {
                    if (ok) sendReportForm(form, closeModalId);
                });
            });
        }

        function confirmReportDelete() {
            var row = document.querySelector('.report_row.active-report');
            var contextMenu = document.getElementById('contextMenu_report');
            if (contextMenu) contextMenu.style.display = 'none';
            var org = row ? (row.querySelector('#report_organization_name') || {}).value : '';
            var year = row ? (row.querySelector('#report_year') || {}).value : '';
            var quarter = row ? (row.querySelector('#report_quarter') || {}).value : '';
            var what = year && quarter ? 'Отчёт за ' + quarter + ' квартал ' + year + ' года' : 'Отчёт';
            return appConfirm({
                title: 'Удалить отчёт?',
                text: what + (org ? ' (' + org + ')' : '') + ' будет удалён вместе со всеми данными. Это действие нельзя отменить.',
                confirmText: 'Удалить отчёт'
            });
        }

        function sendReportForm(form, closeModalId) {
            var scrollY = window.scrollY;
            var submitBtn = form.querySelector('button[type="submit"]');
            var action = (submitBtn && submitBtn.getAttribute('formaction')) || form.getAttribute('action') || form.action;
            if (submitBtn) submitBtn.disabled = true;

            fetch(action, {
                method: 'POST',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                body: new FormData(form)
            }).then(function(r) {
                return r.json().catch(function() { return null; });
            }).then(function(json) {
                if (submitBtn) submitBtn.disabled = false;
                if (json && typeof json.success === 'boolean') {
                    if (json.message) messageFlash.addMessage(json.message, json.success ? 'success' : 'error');
                    if (json.success) {
                        if (closeModalId) {
                            var m = document.getElementById(closeModalId);
                            if (m) m.classList.remove('active');
                        }
                        refreshReportsTable().then(function() { window.scrollTo(0, scrollY); });
                    }
                } else {
                    PageNav.refresh();
                }
            }).catch(function(err) {
                if (submitBtn) submitBtn.disabled = false;
                console.error('[reports] ajax form error', err);
                messageFlash.addMessage('Не удалось выполнить операцию', 'error');
            });
        }

        var addForm = document.querySelector('#add_report_modal form');
        var changeForm = document.querySelector('#change_period_report_modal form');
        var copyForm = document.getElementById('copy-report-form');
        var deleteForm = document.getElementById('deleteReport');
        if (addForm) ajaxReportForm(addForm, 'add_report_modal');
        if (changeForm) ajaxReportForm(changeForm, 'change_period_report_modal');
        if (copyForm) ajaxReportForm(copyForm, 'copy_report_modal');
        if (deleteForm) ajaxReportForm(deleteForm, null, confirmReportDelete);
    })();
});

onPage(function() {
    if (document.getElementById('agreedVersionButton') ||
        document.getElementById('control_versionButton') ||
        document.getElementById('sentVersionButton') ||
        document.getElementById('export_versionButton') ||
        document.getElementById('toTicketsBtn')) {
        updateHeaderButtonStyle(false, false, false, false, false);
    }
});

/* Окно можно перетащить мышью за заголовок (на телефоне окна не двигаются). */
document.addEventListener('mousedown', (e) => {
    const header = e.target.closest('.change-position');
    const modal = header && header.closest('.modal-content');
    if (!modal || drawerMedia.matches) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const rect = modal.getBoundingClientRect();
    modal.style.position = 'absolute';
    modal.style.margin = 0;
    document.body.style.userSelect = 'none';
    const move = (ev) => {
        modal.style.left = `${rect.left + ev.clientX - startX}px`;
        modal.style.top = `${rect.top + ev.clientY - startY}px`;
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', () => {
        document.removeEventListener('mousemove', move);
        document.body.style.userSelect = '';
    }, { once: true });
});

function handleModal(modalId, linkId) {
    const modal = modalId;
    const openLink = linkId;
    if (modal && openLink) {
        const closeBtn = modal.querySelector('.close');
        openLink.addEventListener('click', (event) => {
            if (openLink.style.opacity === '0.5') {
                event.preventDefault();
            } else {
                modal.classList.add('active');
            }
        });
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                modal.classList.remove('active');
            });
        }
        window.addEventListener('click', (event) => {
            if (event.target === modal) {
                modal.classList.remove('active');
            }
        });
    }
}

onPage(function() {
    handleModal(document.getElementById('load_stats_modal'), document.getElementById('link_stats'));
});

onPage(function() {
    const rollers = document.querySelectorAll('.counter-roller');
    if (!rollers.length) return;
    
    const ITEM_HEIGHT = 75;
    
    const createDigitWheel = (digit) => {
        const wheel = document.createElement('div');
        wheel.className = 'digit-wheel';
        
        const wrapper = document.createElement('div');
        wrapper.className = 'digit-wrapper';
        
        for (let i = 0; i <= 9; i++) {
            const span = document.createElement('span');
            span.textContent = i;
            wrapper.appendChild(span);
        }
        
        wheel.appendChild(wrapper);
        return { wheel, wrapper };
    };
    
    const formatNumber = (num) => {
        return num.toString().split('');
    };
    
    rollers.forEach(roller => {
        const target = parseInt(roller.getAttribute('data-target'));
        if (isNaN(target)) return;
        
        const digits = formatNumber(target);
        const container = roller.querySelector('.digits-container');
        container.innerHTML = '';
        
        const wheels = [];
        
        digits.forEach((digit, index) => {
            const { wheel, wrapper } = createDigitWheel(parseInt(digit));
            container.appendChild(wheel);
            wheels.push({
                wrapper,
                targetDigit: parseInt(digit),
                currentDigit: 0
            });
        });
        
        roller.wheels = wheels;
        roller.targetValue = target;
    });
    
    let animated = false;
    const startAnimation = () => {
        if (animated) return;
        animated = true;
        
        setTimeout(() => {
            rollers.forEach((roller, rollerIndex) => {
                const wheels = roller.wheels;
                if (!wheels) return;
                
                wheels.forEach((wheel, wheelIndex) => {
                    setTimeout(() => {
                        const targetDigit = wheel.targetDigit;
                        const rotations = 2;
                        const totalSteps = rotations * 10 + targetDigit;
                        const offset = -(totalSteps % 10) * ITEM_HEIGHT;
                        
                        wheel.wrapper.style.transform = `translateY(${offset}px)`;
                    }, rollerIndex * 200 + wheelIndex * 150);
                });
            });
        }, 300);
    };
    
    const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) {
            startAnimation();
            observer.disconnect();
        }
    }, { threshold: 0.3 });
    
    const statsRow = document.querySelector('.statistics-row');
    statsRow ? observer.observe(statsRow) : startAnimation();
});

// Список отчётов организации: запоминаем сортировку, выбранную (или
// последнюю открытую) строку и прокрутку; восстанавливаем по кнопке
// «Вернуться к отчетам».
onPage(function() {
    if (window.location.pathname !== '/reports') return;
    var table = document.getElementById('report-table');
    if (!table) return;
    var KEY = 'er-return-reports';
    var lastRowId = null;

    document.addEventListener('click', function(e) {
        var row = e.target.closest && e.target.closest('.report_row');
        if (row) lastRowId = row.dataset.id;
    }, true);

    function save() {
        var sorted = table.querySelector('th[data-sort-direction]');
        var active = table.querySelector('.report_row.active-report');
        ReturnPoint.save(KEY, {
            sortCol: sorted ? sorted.getAttribute('data-sort-col') : null,
            sortDir: sorted ? sorted.getAttribute('data-sort-direction') : null,
            rowId: active ? active.dataset.id : lastRowId
        });
    }
    window.addEventListener('pagehide', save);
    document.addEventListener('page:leave', save);

    var state = ReturnPoint.take(KEY);
    if (!state) return;
    setTimeout(function() {
        if (state.sortCol) {
            var label = table.querySelector('th[data-sort-col="' + state.sortCol + '"] .sort-label');
            if (label) {
                label.click();
                if (state.sortDir === 'desc') label.click();
            }
        }
        var row = state.rowId ? table.querySelector('.report_row[data-id="' + state.rowId + '"]') : null;
        if (row && !row.classList.contains('active-report')) row.click();
        ReturnPoint.scroll(state, row);
    }, 0);
});
