(function () {
class AuditModule {
    constructor() {
        this.currentStatus = document.getElementById('current-status')?.value || 'all_reports';
        this.yearFilter = document.getElementById('year-filter-value')?.value || '';
        this.quarterFilter = document.getElementById('quarter-filter-value')?.value || '';
        this.sortOrder = new URLSearchParams(window.location.search).get('sort') === 'desc' ? 'desc' : 'asc';
        this.previousReportRow = null;
        this.selectedReportId = null;
        this.longPressTimer = null;
        this.LONG_PRESS_DELAY = 500;
        this.isLongPress = false;
        
        this.returnKey = 'er-return-audit';
        // Ушли со страницы (page-nav.js) — ответы сервера больше не нужны.
        this.pageSignal = window.PageScope.signal();
        this.searchMode = 'name';
        this.currentPage = 1;
        this.pageSize = 50;
        this.totalPages = 1;
        this.totalReports = 0;
        this.allReports = [];
        this.isLoading = false;
        
        this.init();
    }

    async init() {
        const restore = window.ReturnPoint ? window.ReturnPoint.take(this.returnKey) : null;
        if (restore) {
            this.setSearchMode(restore.searchMode || 'name');
            const input = document.getElementById('audit-search');
            if (input && restore.searchText) input.value = restore.searchText;
        }
        // Регион проверяющего выставляется до первой загрузки, чтобы список
        // грузился один раз (и не сбрасывал восстановленную страницу).
        this.initCustomDropdown();
        this.initSortDropdown();
        this.updateDropdownFromUrl();
        this.setDefaultRegionForAuthor(false);
        await this.loadData(restore && restore.page ? restore.page : 1);
        if (this.pageSignal.aborted) return;
        window.PageScope.runInPage(() => {
            this.attachEventListeners();
            this.attachGlobalEventListeners();
            this.setupPagination();
            this.setupReturnPoint(restore);
        });
    }

    // «Вернуться к отчетам» со страницы отчёта: список запоминает фильтры
    // (они в адресе), страницу, поиск, выбранную строку и прокрутку.
    setupReturnPoint(restore) {
        if (!window.ReturnPoint) return;
        let lastRowId = null;
        document.addEventListener('click', (e) => {
            const row = e.target.closest && e.target.closest('.report_row');
            if (row) lastRowId = row.dataset.id;
        }, true);
        const save = () => {
            const active = document.querySelector('.report_row.active-report');
            window.ReturnPoint.save(this.returnKey, {
                page: this.currentPage,
                searchMode: this.searchMode,
                searchText: document.getElementById('audit-search')?.value || '',
                rowId: active ? active.dataset.id : lastRowId
            });
        };
        window.addEventListener('pagehide', save);
        document.addEventListener('page:leave', save);
        if (!restore) return;
        const row = restore.rowId ? document.querySelector(`.report_row[data-id="${restore.rowId}"]`) : null;
        if (row && !row.classList.contains('active-report')) row.click();
        window.ReturnPoint.scroll(restore, row);
    }

    attachGlobalEventListeners() {
        const rollbackButton = document.getElementById('rollbackButton');
        if (rollbackButton) {
            rollbackButton.addEventListener('click', (event) => this.handleRollback(event));
        }

        window.addEventListener('scroll', () => this.handleScroll());
        
        const contextMenuReport = document.getElementById('contextMenu_report');
        if (contextMenuReport) {
            document.addEventListener('click', (event) => this.hideContextMenu(event));
            document.addEventListener('touchstart', (event) => this.hideContextMenu(event));
        }
        
        this.setupNavigationItems();
        this.setupModals();
        this.setupDownloadLinks();
    }

    // Страницы списка: панель под таблицей (вне горизонтальной прокрутки),
    // номера страниц с пропусками «…»; при одной странице панель скрыта.
    setupPagination() {
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        const pages = document.getElementById('pagerPages');
        if (prevBtn) prevBtn.addEventListener('click', () => this.goToPage(this.currentPage - 1));
        if (nextBtn) nextBtn.addEventListener('click', () => this.goToPage(this.currentPage + 1));
        if (pages) {
            pages.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-page]');
                if (btn) this.goToPage(Number(btn.dataset.page));
            });
        }
    }

    async goToPage(page) {
        if (this.isLoading || page < 1 || page > this.totalPages || page === this.currentPage) return;
        await this.loadData(page);
        const list = document.querySelector('.report-list');
        if (list) {
            const top = list.getBoundingClientRect().top + window.scrollY - 90;
            window.scrollTo({ top: Math.max(top, 0), behavior: 'smooth' });
        }
    }

    pageWindow(current, total) {
        const pages = new Set([1, total, current - 1, current, current + 1]);
        if (current <= 3) [2, 3, 4].forEach(p => pages.add(p));
        if (current >= total - 2) [total - 1, total - 2, total - 3].forEach(p => pages.add(p));
        const sorted = [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
        const out = [];
        sorted.forEach((p, i) => {
            if (i && p - sorted[i - 1] > 1) out.push(null);
            out.push(p);
        });
        return out;
    }

    updatePaginationButtons() {
        const pager = document.getElementById('auditPager');
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        const pages = document.getElementById('pagerPages');
        const totalPages = Math.max(this.totalPages || 1, 1);
        if (pager) pager.hidden = totalPages <= 1;
        if (prevBtn) prevBtn.disabled = this.currentPage <= 1;
        if (nextBtn) nextBtn.disabled = this.currentPage >= totalPages;
        if (!pages) return;
        pages.innerHTML = '';
        if (totalPages <= 1) return;
        this.pageWindow(this.currentPage, totalPages).forEach(p => {
            if (p === null) {
                const gap = document.createElement('span');
                gap.className = 'audit-pager-gap';
                gap.textContent = '…';
                pages.appendChild(gap);
                return;
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'audit-pager-btn' + (p === this.currentPage ? ' is-current' : '');
            btn.dataset.page = p;
            btn.textContent = p;
            btn.setAttribute('aria-label', 'Страница ' + p);
            if (p === this.currentPage) btn.setAttribute('aria-current', 'page');
            pages.appendChild(btn);
        });
    }

    async loadData(page = 1) {
        this.isLoading = true;
        const loadingSpinner = document.getElementById('loading-spinner');
        const reportsContent = document.getElementById('reports-content');
        const emptyState = document.getElementById('empty-state');
        const paginationContainer = document.getElementById('auditPager');
        
        if (loadingSpinner) loadingSpinner.style.display = 'flex';
        if (reportsContent) reportsContent.style.display = 'none';
        if (emptyState) emptyState.style.display = 'none';
        if (paginationContainer) paginationContainer.hidden = true;

        this.animateStatsLoading();
        this.currentPage = page;
        this.allReports = [];

        try {
            const data = await this.fetchAuditData(page);
            if (this.pageSignal.aborted) return;
            if (data.success) {
                this.allReports = data.reports;
                this.totalReports = data.total;
                this.totalPages = Math.ceil(data.total / this.pageSize);
                
                this.updateStatsWithAnimation(data.stats);
                this.renderReports(this.allReports, false);
                
                if (loadingSpinner) loadingSpinner.style.display = 'none';
                
                
                this.updatePaginationButtons();
                this.attachRowEventListeners();
            }
        } catch (error) {
            if (this.pageSignal.aborted) return;
            console.error('Error loading data:', error);
            if (loadingSpinner) loadingSpinner.style.display = 'none';
            this.showError('Ошибка загрузки данных');
        } finally {
            this.isLoading = false;
        }
    }

    async fetchAuditData(page = 1) {
        const params = new URLSearchParams({
            status: this.currentStatus,
            year: this.yearFilter,
            quarter: this.quarterFilter,
            page: page,
            per_page: this.pageSize,
            sort: this.sortOrder
        });
        
        
        let regionFilter = 'all';
        
        const selectedItem = document.querySelector('#region-menu .dropdown-item.selected');
        if (selectedItem && selectedItem.dataset.value && selectedItem.dataset.value !== '') {
            regionFilter = selectedItem.dataset.value;
        } else {
            const urlParams = new URLSearchParams(window.location.search);
            regionFilter = urlParams.get('region') || 'all';
        }
        
        const search = this.searchParam();
        if (search) params.append(search[0], search[1]);
        const onlyReport = new URLSearchParams(window.location.search).get('report');
        if (onlyReport) params.append('report', onlyReport);
        if (regionFilter && regionFilter !== '' && regionFilter !== 'all') {
            params.append('region', regionFilter);
        }
        
        const response = await fetch(`/api/audit-data?${params}`);
        const data = await response.json();
        
        return data;
    }

    attachRowEventListeners() {
        const reportRows = document.querySelectorAll('.report_row');
        
        reportRows.forEach((row) => {
            row.removeEventListener('click', this.handleRowClick);
            row.removeEventListener('contextmenu', this.handleContextMenu);
            row.removeEventListener('touchstart', this.handleTouchStart);
            row.removeEventListener('touchmove', this.handleTouchMove);
            row.removeEventListener('touchend', this.handleTouchEnd);
            row.removeEventListener('touchcancel', this.handleTouchCancel);
            row.removeEventListener('dragstart', this.handleDragStart);
            row.removeEventListener('dragend', this.handleDragEnd);
            
            this.handleRowClick = this.handleRowClick.bind(this);
            this.handleContextMenu = this.handleContextMenu.bind(this);
            this.handleTouchStart = this.handleTouchStart.bind(this);
            this.handleTouchMove = this.handleTouchMove.bind(this);
            this.handleTouchEnd = this.handleTouchEnd.bind(this);
            this.handleTouchCancel = this.handleTouchCancel.bind(this);
            this.handleDragStart = this.handleDragStart.bind(this);
            this.handleDragEnd = this.handleDragEnd.bind(this);
            
            row.addEventListener('click', this.handleRowClick);
            row.addEventListener('contextmenu', this.handleContextMenu);
            row.addEventListener('touchstart', this.handleTouchStart);
            row.addEventListener('touchmove', this.handleTouchMove);
            row.addEventListener('touchend', this.handleTouchEnd);
            row.addEventListener('touchcancel', this.handleTouchCancel);
            row.addEventListener('dragstart', this.handleDragStart);
            row.addEventListener('dragend', this.handleDragEnd);
        });
        
        this.setupDropTargets();
    }

    handleRowClick(event) {
        const row = event.currentTarget;
        if (this.isLongPress) {
            this.isLongPress = false;
            return;
        }
        
        if (row.dataset.id) {
            this.selectedReportId = row.dataset.id;
            if (row.classList.contains('active-report')) {
                row.classList.remove('active-report');
                this.previousReportRow = null;
            } else {
                if (this.previousReportRow) {
                    this.previousReportRow.classList.remove('active-report');
                }
                row.classList.add('active-report');
                this.previousReportRow = row;
            }
            this.hideContextMenu();
        }
    }

    handleContextMenu(event) {
        event.preventDefault();
        this.showContextMenu(event, event.currentTarget);
    }

    handleTouchStart(event) {
        // К срабатыванию таймера event.currentTarget уже пуст — берём строку сразу.
        const row = event.currentTarget;
        clearTimeout(this.longPressTimer);
        this.isLongPress = false;
        this.longPressTimer = setTimeout(() => {
            this.isLongPress = true;
            this.showContextMenu(event, row);
        }, this.LONG_PRESS_DELAY);
    }

    handleTouchMove(event) {
        clearTimeout(this.longPressTimer);
    }

    handleTouchEnd(event) {
        clearTimeout(this.longPressTimer);
        // Без клика вслед за удержанием: он закрыл бы только что открытое меню.
        if (this.isLongPress) {
            event.preventDefault();
            this.isLongPress = false;
        }
    }

    handleTouchCancel(event) {
        clearTimeout(this.longPressTimer);
    }

    handleDragStart(event) {
        const row = event.currentTarget;
        const reportId = row.dataset.id;
        
        const statusCell = row.children[9];
        const statusBadge = statusCell?.querySelector('.status-badge');
        const statusText = statusBadge?.querySelector('span:last-child')?.textContent.trim() || '';
        
        if (statusText === 'Непросмотренный') {
            event.dataTransfer.setData('text/plain', reportId);
            event.dataTransfer.effectAllowed = 'move';
            this.dragHasTicket = row.dataset.hasTicket === 'true';
            this.setDragGhost(event, row);
            row.classList.add('dragging');
            this.setDraggingState(true);
        } else {
            event.preventDefault();
        }
        
        if (this.previousReportRow) {
            this.previousReportRow.classList.remove('active-report');
        }
        row.classList.add('active-report');
        this.previousReportRow = row;
    }

    setDragGhost(event, row) {
        // Своя карточка вместо стандартного «призрака» строки: название
        // организации и подсказка, куда её можно бросить.
        if (!event.dataTransfer || !event.dataTransfer.setDragImage) return;
        const name = row.querySelector('td:nth-child(4) input')?.value || 'Отчёт';
        const ghost = document.createElement('div');
        ghost.className = 'report-drag-ghost';
        const title = document.createElement('span');
        title.className = 'report-drag-ghost-title';
        title.textContent = name;
        const hint = document.createElement('span');
        hint.className = 'report-drag-ghost-hint';
        hint.textContent = this.dragHasTicket
            ? 'Перенесите на статус в меню'
            : 'Можно только одобрить: для замечаний сначала напишите сообщение';
        ghost.append(title, hint);
        document.body.appendChild(ghost);
        event.dataTransfer.setDragImage(ghost, 18, 18);
        setTimeout(() => ghost.remove(), 0);
    }

    handleDragEnd(event) {
        const row = event.currentTarget;
        row.classList.remove('dragging');
        this.setDraggingState(false);
    }

    showContextMenu(event, row) {
        if (event.cancelable) event.preventDefault();
        const contextMenuReport = document.getElementById('contextMenu_report');
        if (!contextMenuReport) return;
        
        if (row.dataset.id) {
            this.selectedReportId = row.dataset.id;
            
            if (this.previousReportRow) {
                this.previousReportRow.classList.remove('active-report');
            }
            row.classList.add('active-report');
            this.previousReportRow = row;
            
            let pageX, pageY;
            if (event.touches) {
                pageX = event.touches[0].pageX;
                pageY = event.touches[0].pageY;
            } else {
                pageX = event.pageX;
                pageY = event.pageY;
            }
            
            contextMenuReport.style.top = pageY + 'px';
            contextMenuReport.style.display = 'flex';
            // Не выпускаем меню за правый край экрана.
            const maxLeft = window.scrollX + document.documentElement.clientWidth - contextMenuReport.offsetWidth - 8;
            contextMenuReport.style.left = Math.max(8, Math.min(pageX, maxLeft)) + 'px';
            
            if (navigator.vibrate) {
                navigator.vibrate(50);
            }
        }
    }

    hideContextMenu(event) {
        const contextMenuReport = document.getElementById('contextMenu_report');
        if (contextMenuReport && (!event || !contextMenuReport.contains(event.target))) {
            contextMenuReport.style.display = 'none';
        }
    }

    setDraggingState(isDragging) {
        const menu = document.querySelector('.menu_audit');
        if (!menu) return;
        menu.classList.toggle('is-drop-mode', isDragging);
        // «Удал.» и «Замеч.» доступны только отчётам с квитанцией (синяя точка):
        // без сообщения аудитора сервер такую смену статуса не примет.
        const allowed = this.dragHasTicket ? ['remarks', 'to_download', 'to_delete'] : ['to_download'];
        menu.querySelectorAll('li[data-action]').forEach(item => {
            const isTarget = allowed.includes(item.dataset.action);
            item.classList.toggle('drop-target', isDragging && isTarget);
            if (!isDragging) item.classList.remove('is-drop-hover');
        });
    }

    setupDropTargets() {
        const navigationItems = document.querySelectorAll('.menu_audit li');
        
        navigationItems.forEach((item) => {
            const action = item.dataset.action;
            if (['remarks', 'to_download', 'to_delete'].includes(action)) {
                item.removeEventListener('dragover', this.handleDragOver);
                item.removeEventListener('dragenter', this.handleDragEnter);
                item.removeEventListener('dragleave', this.handleDragLeave);
                item.removeEventListener('drop', this.handleDrop);
                
                this.handleDragOver = this.handleDragOver.bind(this);
                this.handleDragEnter = this.handleDragEnter.bind(this);
                this.handleDragLeave = this.handleDragLeave.bind(this);
                this.handleDrop = this.handleDrop.bind(this);
                
                item.addEventListener('dragover', this.handleDragOver);
                item.addEventListener('dragenter', this.handleDragEnter);
                item.addEventListener('dragleave', this.handleDragLeave);
                item.addEventListener('drop', this.handleDrop);
            }
        });
    }

    handleDragOver(event) {
        if (!event.currentTarget.classList.contains('drop-target')) return;
        event.preventDefault();
    }

    handleDragEnter(event) {
        if (!event.currentTarget.classList.contains('drop-target')) return;
        event.preventDefault();
        event.currentTarget.classList.add('is-drop-hover');
    }

    handleDragLeave(event) {
        event.preventDefault();
        const item = event.currentTarget;
        if (!event.relatedTarget || !item.contains(event.relatedTarget)) {
            item.classList.remove('is-drop-hover');
        }
    }

    async handleDrop(event) {
        const targetItem = event.currentTarget;
        if (!targetItem.classList.contains('drop-target')) return;
        event.preventDefault();
        targetItem.classList.remove('is-drop-hover');
        this.setDraggingState(false);
        const reportId = event.dataTransfer.getData('text/plain');
        const action = targetItem.dataset.action;

        const form = document.getElementById('change-category-form');
        const reportIdInput = document.getElementById('report-id-input');
        const actionInput = document.getElementById('action-input');

        const activeReport = document.querySelector('.active-report');
        const previousRow = this.previousReportRow;
        this.previousReportRow = null;
        if (activeReport && activeReport.dataset.id === reportId && form) {
            const statuses = {
                to_download: { title: 'Одобрить отчёт?', status: 'Одобрен', confirm: 'Одобрить', variant: 'success' },
                remarks: { title: 'Вернуть отчёт с замечаниями?', status: 'Есть замечания', confirm: 'Вернуть с замечаниями', variant: 'warning' },
                to_delete: { title: 'Отметить отчёт к удалению?', status: 'Готов к удалению', confirm: 'К удалению', variant: 'danger' },
            };
            const info = statuses[action];
            if (info) {
                const name = activeReport.querySelector('td:nth-child(4) input')?.value || '';
                let text = 'Отчёт' + (name ? ' «' + name + '»' : '') + ' получит статус «' + info.status + '», организации придёт уведомление.';
                if (action === 'to_delete') text += ' Исправить такой отчёт организация не сможет — нужно будет создать новый.';
                const ok = window.appConfirm
                    ? await window.appConfirm({ title: info.title, text: text, confirmText: info.confirm, variant: info.variant, icon: false })
                    : window.confirm(text);
                if (!ok) {
                    if (previousRow) previousRow.classList.remove('active-report');
                    return;
                }
            }
            if (reportIdInput) reportIdInput.value = reportId;
            if (actionInput) actionInput.value = action;
            PageNav.submit(form, null, { refresh: true });
        }

        if (previousRow) previousRow.classList.remove('active-report');
    }

    setupNavigationItems() {
        const navItems = document.querySelectorAll('.menu_audit li[data-action]');

        navItems.forEach(item => {
            item.addEventListener('click', () => {
                const action = item.getAttribute('data-action');
                if (action === this.currentStatus || this.isLoading) return;
                this.switchStatus(action, true);
            });
        });

        window.addEventListener('popstate', () => {
            if (!/^\/audit-area\/[a-z_]+\/?$/.test(window.location.pathname)) return;
            const action = window.location.pathname.split('/').pop();
            this.sortOrder = new URLSearchParams(window.location.search).get('sort') === 'desc' ? 'desc' : 'asc';
            this.updateSortUi();
            if (action && action !== this.currentStatus) {
                this.switchStatus(action, false);
            } else {
                this.loadData(1);
            }
        });

        this.highlightActiveStatus();
    }

    switchStatus(action, pushHistory) {
        // Раздел меню переключается без перезагрузки страницы: меняются
        // статус, адрес в строке браузера, таблица и счётчики (loadData).
        this.currentStatus = action;
        const statusInput = document.getElementById('current-status');
        const exportStatusInput = document.getElementById('status-audit');
        if (statusInput) statusInput.value = action;
        if (exportStatusInput) exportStatusInput.value = action;

        if (pushHistory) {
            const url = new URL(window.location);
            url.pathname = `/audit-area/${action}`;
            window.history.pushState({ status: action }, '', url);
        }
        this.highlightActiveStatus();
        if (this.previousReportRow) {
            this.previousReportRow = null;
        }
        this.loadData(1);
    }

    highlightActiveStatus() {
        document.querySelectorAll('.menu_audit li[data-action]').forEach(item => {
            item.classList.toggle('active_functions_menu', item.getAttribute('data-action') === this.currentStatus);
        });
    }

    initSortDropdown() {
        const dropdown = document.getElementById('sort-dropdown');
        const trigger = document.getElementById('sort-trigger');
        const menu = document.getElementById('sort-menu');
        if (!dropdown || !trigger || !menu) return;

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            dropdown.classList.toggle('open');
        });
        menu.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                dropdown.classList.remove('open');
                const value = item.dataset.value === 'desc' ? 'desc' : 'asc';
                if (value === this.sortOrder) return;
                this.sortOrder = value;
                this.updateSortUi();
                const url = new URL(window.location);
                if (value === 'desc') {
                    url.searchParams.set('sort', 'desc');
                } else {
                    url.searchParams.delete('sort');
                }
                window.history.replaceState(window.history.state, '', url);
                this.loadData(1);
            });
        });
        document.addEventListener('click', () => dropdown.classList.remove('open'));
        this.updateSortUi();
    }

    updateSortUi() {
        const menu = document.getElementById('sort-menu');
        const text = document.querySelector('#sort-trigger .dropdown-text');
        if (!menu) return;
        menu.querySelectorAll('.dropdown-item').forEach(item => {
            const selected = item.dataset.value === this.sortOrder;
            item.classList.toggle('selected', selected);
            if (selected && text) text.textContent = item.textContent;
        });
    }

    async handleRollback(event) {
        event.preventDefault();
        const activeRow = document.querySelector('.report_row.active-report');
        if (activeRow === null) {
            alert('Выберите отчет для отката');
            return;
        }
        const ReportId = activeRow.dataset.id;
        const deleteForm = document.getElementById('deleteReport');
        if (!ReportId || !deleteForm) return;
        this.hideContextMenu();

        const name = activeRow.querySelector('td:nth-child(4) input')?.value || '';
        const text = 'Решение по отчёту' + (name ? ' «' + name + '»' : '') +
            ' будет отменено: отчёт вернётся в статус «На рассмотрении», организации придёт уведомление.';
        const ok = window.appConfirm
            ? await window.appConfirm({ title: 'Отменить решение?', text: text, confirmText: 'Отменить решение', icon: false })
            : window.confirm(text);
        if (!ok) return;

        deleteForm.action = '/rollbackreport/' + ReportId;
        PageNav.submit(deleteForm, null, { refresh: true });
    }

    handleScroll() {
        const menu = document.querySelector('.sticky_menu');
        if (menu) {
            if (window.scrollY > 60) {
                menu.classList.add('shadow');
            } else {
                menu.classList.remove('shadow');
            }
        }
    }

    setupModals() {
        const ChooseAudit_modal = document.getElementById('ChooseAuditModal');
        if (ChooseAudit_modal) {
            const close_ChooseAudit_modal = ChooseAudit_modal.querySelector('.close');
            if (close_ChooseAudit_modal) {
                close_ChooseAudit_modal.addEventListener('click', () => {
                    ChooseAudit_modal.style.display = 'none';
                });
            }
            ChooseAudit_modal.addEventListener('click', (event) => {
                if (event.target === ChooseAudit_modal) {
                    ChooseAudit_modal.style.display = 'none';
                }
            });
        }
        
        this.handleModal('period_modal', 'link_period');
        this.handleModal('load_reports_modal', 'link_load');
    }

    handleModal(modalId, linkId) {
        const modal = document.getElementById(modalId);
        const openLink = document.getElementById(linkId);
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

    setupDownloadLinks() {
        const form = document.getElementById('export_form');
        if (!form) return;

        const btn = document.getElementById('export_submit_btn');
        const btnLabel = btn?.querySelector('span');
        const radios = form.querySelectorAll('input[name="format"]');
        const regionPicker = this.setupRegionPicker(() => {
            if (!busy && progress && progress.dataset.state) progress.hidden = true;
        });
        const progress = document.getElementById('export-progress');
        const statusEl = progress?.querySelector('.export-progress-status');
        const percentEl = progress?.querySelector('.export-progress-percent');
        const trackEl = progress?.querySelector('.export-progress-track');
        const barEl = progress?.querySelector('.export-progress-bar');
        const messageEl = progress?.querySelector('.export-progress-message');
        const sceneEl = progress?.querySelector('.export-progress-scene');
        let busy = false;

        const selectedFormat = () => form.querySelector('input[name="format"]:checked')?.value;

        const setProgress = (value, status, state = '', message = '') => {
            if (!progress) return;
            const pct = Math.max(0, Math.min(100, Math.round(value)));
            progress.hidden = false;
            progress.dataset.state = state;
            sceneEl?.firstElementChild?.classList.toggle('is-done', state === 'success');
            if (statusEl) statusEl.textContent = status;
            if (percentEl) percentEl.textContent = `${pct}%`;
            if (barEl) barEl.style.width = `${pct}%`;
            if (trackEl) trackEl.setAttribute('aria-valuenow', pct);
            if (messageEl) messageEl.textContent = message;
        };

        const updateButton = () => {
            if (!btn) return;
            const format = selectedFormat();
            btn.disabled = busy || !format;
            if (btnLabel) {
                btnLabel.textContent = busy
                    ? 'Идёт экспорт...'
                    : (format ? `Экспортировать в .${format.toLowerCase()}` : 'Выберите формат');
            }
        };

        const setBusy = (on) => {
            busy = on;
            form.classList.toggle('is-busy', on);
            radios.forEach(r => { r.disabled = on; });
            regionPicker?.setDisabled(on);
            updateButton();
        };

        radios.forEach(radio => radio.addEventListener('change', () => {
            // Новый выбор — прячем результат прошлого экспорта
            if (!busy && progress && progress.dataset.state) progress.hidden = true;
            updateButton();
        }));
        updateButton();

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (busy || !selectedFormat()) return;

            // FormData собираем до блокировки полей: disabled-поля в неё не попадают
            const formData = new FormData(form);
            setBusy(true);
            // Сцена своя у каждого формата (scenes.js).
            if (sceneEl) sceneEl.innerHTML = Scenes.html(formData.get('format').toLowerCase());
            const shown = new Promise(resolve => setTimeout(resolve, 2400));
            setProgress(0, 'Запуск экспорта...');

            try {
                const startResponse = await fetch('/api/export/start', { method: 'POST', body: formData });
                const startData = await startResponse.json();
                if (!startData.success) {
                    throw new Error(startData.error || 'Не удалось запустить экспорт');
                }

                const taskId = startData.task_id;
                let status = 'processing';

                while (status === 'processing') {
                    await new Promise(resolve => setTimeout(resolve, 700));
                    const statusResponse = await fetch(`/api/export/status/${taskId}`);
                    const statusData = await statusResponse.json();
                    if (!statusData.success) {
                        throw new Error(statusData.error || 'Не удалось получить статус экспорта');
                    }
                    status = statusData.status;
                    if (status === 'error') {
                        throw new Error(statusData.message || 'Ошибка при создании архива');
                    }
                    setProgress(statusData.progress || 0, 'Формирование архива...');
                }

                if (status === 'completed') {
                    await shown;
                    setProgress(100, 'Архив готов', 'success', 'Скачивание началось');
                    window.location.href = `/api/export/download/${taskId}`;
                }
            } catch (error) {
                console.error('Export error:', error);
                const current = parseInt(percentEl?.textContent, 10) || 0;
                setProgress(current, 'Ошибка при экспорте', 'error', error.message);
            } finally {
                setBusy(false);
            }
        });
    }

    // Всплывающий выбор региона в окне экспорта. Значение пишется в скрытое
    // поле export_region, поэтому сервер получает его как раньше от <select>.
    setupRegionPicker(onChange) {
        const picker = document.getElementById('region_picker');
        if (!picker) return null;

        const input = picker.querySelector('#export_region');
        const trigger = picker.querySelector('.region-picker-trigger');
        const valueEl = picker.querySelector('.region-picker-value');
        const popover = picker.querySelector('.region-picker-popover');
        const options = Array.from(picker.querySelectorAll('.region-option'));

        const isOpen = () => !popover.hidden;

        const open = () => {
            if (trigger.disabled || isOpen()) return;
            popover.hidden = false;
            trigger.setAttribute('aria-expanded', 'true');
            (options.find(o => o.getAttribute('aria-selected') === 'true') || options[0]).focus();
        };

        const close = (focusTrigger = false) => {
            if (!isOpen()) return;
            popover.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            if (focusTrigger) trigger.focus();
        };

        const select = (option) => {
            const changed = input.value !== option.dataset.value;
            options.forEach(o => o.setAttribute('aria-selected', o === option ? 'true' : 'false'));
            input.value = option.dataset.value;
            valueEl.textContent = option.textContent.trim();
            close(true);
            if (changed && onChange) onChange(input.value);
        };

        trigger.addEventListener('click', () => (isOpen() ? close() : open()));
        trigger.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                open();
            }
        });

        options.forEach(option => option.addEventListener('click', () => select(option)));

        popover.addEventListener('keydown', (e) => {
            const idx = options.indexOf(document.activeElement);
            const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
            if (move) {
                e.preventDefault();
                options[(idx + move + options.length) % options.length].focus();
            } else if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                options[e.key === 'Home' ? 0 : options.length - 1].focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close(true);
            } else if (e.key === 'Tab') {
                close();
            }
        });

        // Клик мимо списка закрывает его
        document.addEventListener('click', (e) => {
            if (!picker.contains(e.target)) close();
        });

        return {
            setDisabled(on) {
                if (on) close();
                trigger.disabled = on;
            }
        };
    }

    getQueryParam(param) {
        const urlParams = new URLSearchParams(window.location.search);
        return urlParams.get(param) || '';
    }

    animateStatsLoading() {
        // Пока грузятся новые данные, числа остаются на месте (только слегка
        // пульсируют) — иначе «...» меняет ширину плиток и меню прыгает.
        document.querySelectorAll('.menu_audit .count-reports span').forEach(element => {
            if (!/^\d+$/.test(element.textContent.trim())) {
                element.textContent = '...';
            }
            element.classList.add('stat-loading');
        });
    }

    updateStatsWithAnimation(stats) {
        const statElements = {
            'not_viewed': document.querySelector('[data-action="not_viewed"] .count-reports span'),
            'to_delete': document.querySelector('[data-action="to_delete"] .count-reports span'),
            'remarks': document.querySelector('[data-action="remarks"] .count-reports span'),
            'to_download': document.querySelector('[data-action="to_download"] .count-reports span'),
            'all_reports': document.querySelector('[data-action="all_reports"] .count-reports span'),
            // вкладки читателя: отчёты до отправки (есть только у читателя)
            'filling': document.querySelector('[data-action="filling"] .count-reports span'),
            'control_passed': document.querySelector('[data-action="control_passed"] .count-reports span'),
            'agreed': document.querySelector('[data-action="agreed"] .count-reports span')
        };
        
        for (const [key, element] of Object.entries(statElements)) {
            if (element && stats[key] !== undefined) {
                element.classList.remove('stat-loading');
                element.classList.add('stat-updated');
                this.animateNumber(element, element.textContent, stats[key]);
                setTimeout(() => {
                    element.classList.remove('stat-updated');
                }, 500);
            }
        }
    }

    animateNumber(element, oldValue, newValue) {
        const start = parseInt(oldValue) || 0;
        const end = parseInt(newValue) || 0;
        const duration = 500;
        const startTime = performance.now();
        
        const updateNumber = (currentTime) => {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);
            const current = Math.floor(start + (end - start) * this.easeOutCubic(progress));
            element.textContent = current;
            
            if (progress < 1) {
                requestAnimationFrame(updateNumber);
            } else {
                element.textContent = end;
            }
        };
        
        requestAnimationFrame(updateNumber);
    }

    easeOutCubic(x) {
        return 1 - Math.pow(1 - x, 3);
    }

    renderReports(reports, append = false) {
        const tbody = document.getElementById('reports-tbody');
        const reportsContent = document.getElementById('reports-content');
        const emptyState = document.getElementById('empty-state');
        
        if (!tbody) return;

        if (!reports || reports.length === 0) {
            if (tbody) tbody.innerHTML = '';
            if (reportsContent) reportsContent.style.display = 'none';
            if (emptyState) emptyState.style.display = 'flex';
            return;
        }

        if (emptyState) emptyState.style.display = 'none';
        if (reportsContent) reportsContent.style.display = 'block';

        // Порядок задаёт сервер (параметр sort, по дате поступления) —
        // здесь строки не пересортировываются, иначе порядок ломался бы
        // между страницами пагинации.
        const rows = reports.map(report => this.getReportRowHTML(report)).join('');
        if (append) {
            tbody.innerHTML += rows;
        } else {
            tbody.innerHTML = rows;
        }
    }

    formatDate(dateString) {
        if (!dateString) return '';
        
        const date = new Date(dateString);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        
        return `${day}-${month}-${year}`;
    }

    getReportRowHTML(report) {
        const formattedDate = this.formatDate(report.sent_time);
        return `
            <tr class="report_row" data-id="${report.id}" data-has-ticket="${report.has_not ? 'true' : 'false'}" draggable="true">
                <td class="report-ticket-cell">
                    ${report.has_not ? '<span class="report-ticket-dot" title="Есть квитанция — отчёт можно перенести в другой статус" aria-label="Есть квитанция"></span>' : ''}
                </td>
                <td style="padding: 4px;">
                    <button class="open-report-btn" data-nav-href="/audit-area/fuel/${report.version_id}">   
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                        <span>Просмотр</span>
                    </button>
                </td>
                <td style="display: none;">
                    <input type="text" id="report_id" value="${report.id}" readonly>
                </td>
                <td data-full='${this.escapeHtml(report.organization_name)}'>
                    <input type="text" value='${this.escapeHtml(report.organization_name).toUpperCase()}' readonly style="width: 100%; border: none; background: transparent; text-transform: uppercase;">
                </td>
                <td>
                    <input type="text" value="${report.okpo}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
                <td>
                    <input type="text" value="${report.ynp || ''}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
                <td>
                    <input type="text" value="${report.year}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
                <td>
                    <input type="text" value="${report.quarter}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
                <td>
                    <input type="text" value="${report.region_name}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
                <td>
                    ${this.getStatusBadge(report.status)}
                </td>
                <td>
                    <input type="text" value="${formattedDate}" readonly style="width: 100%; border: none; background: transparent;">
                </td>
            </tr>
        `;
    }

    getStatusBadge(status) {
        const badges = {
            'Одобрен': {
                class: 'status-approved',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />',
                text: 'Одобрен'
            },
            'Отправлен': {
                class: 'status-pending',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />',
                text: 'Непросмотренный'
            },
            'Есть замечания': {
                class: 'status-warning',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />',
                text: 'Есть замечания'
            },
            'Готов к удалению': {
                class: 'status-delete',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />',
                text: 'Готов к удалению'
            },
            // статусы до отправки (видит только читатель) — как в макросе
            // status_report (templates/macros/content.html)
            'Заполнение': {
                class: 'status-draft',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" />',
                text: 'Заполнение'
            },
            'Контроль пройден': {
                class: 'status-control',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />',
                text: 'Контроль пройден'
            },
            'Согласовано': {
                class: 'status-agreed',
                icon: '<path stroke-linecap="round" stroke-linejoin="round" d="M3 3v1.5M3 21v-6m0 0l2.77-.693a9 9 0 016.208.682l.108.054a9 9 0 006.086.71l3.114-.732a48.524 48.524 0 01-.005-10.499l-3.11.732a9 9 0 01-6.085-.711l-.108-.054a9 9 0 00-6.208-.682L3 4.5M3 15V4.5" />',
                text: 'Согласовано'
            }
        };

        const badge = badges[status];
        if (badge) {
            return `
                <span class="status-badge ${badge.class}">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        ${badge.icon}
                    </svg>
                    <span>${badge.text}</span>
                </span>
            `;
        }
        return `<span class="status-badge status-default"><span>${status}</span></span>`;
    }

    initCustomDropdown() {
        const dropdown = document.getElementById('region-dropdown');
        const trigger = document.getElementById('region-trigger');
        const menu = document.getElementById('region-menu');
        const dropdownText = trigger.querySelector('.dropdown-text');
        
        if (!dropdown || !trigger || !menu) return;
        
        const isAuditor = menu.dataset.isAuditor === 'true';
        const userRegionDigit = menu.dataset.userRegionDigit;

        if (isAuditor && userRegionDigit) {
            const items = menu.querySelectorAll('.dropdown-item');
            items.forEach(item => {
                if (item.dataset.value !== '' && item.dataset.value !== userRegionDigit) {
                    item.style.display = 'none';
                }
            });
            
            const targetItem = menu.querySelector(`.dropdown-item[data-value="${userRegionDigit}"]`);
            if (targetItem) {
                items.forEach(i => i.classList.remove('selected'));
                targetItem.classList.add('selected');
                dropdownText.textContent = targetItem.textContent;
            }
            
            trigger.style.cursor = 'default';
            trigger.style.opacity = '0.7';
            trigger.style.pointerEvents = 'none';
            
            const arrow = trigger.querySelector('.dropdown-arrow');
            if (arrow) {
                arrow.style.opacity = '0.3';
            }
        }
        
        trigger.addEventListener('click', (e) => {
            if (isAuditor) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.stopPropagation();
            dropdown.classList.toggle('open');
        });

        menu.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', (e) => {
                if (isAuditor) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                e.stopPropagation();
                const value = item.dataset.value;
                const text = item.textContent;
                
                dropdownText.textContent = text;
                menu.querySelectorAll('.dropdown-item').forEach(i => i.classList.remove('selected'));
                item.classList.add('selected');
                
                dropdown.classList.remove('open');
                this.filterReports();
            });
        });
        
        document.addEventListener('click', () => {
            dropdown.classList.remove('open');
        });
    }

    updateDropdownFromUrl() {
        const urlParams = new URLSearchParams(window.location.search);
        const regionFromUrl = urlParams.get('region');
        const regionMenu = document.getElementById('region-menu');
        const isAuditor = regionMenu?.dataset?.isAuditor === 'true';
        const userRegionDigit = regionMenu?.dataset?.userRegionDigit;

        document.querySelectorAll('#region-menu .dropdown-item').forEach(i => i.classList.remove('selected'));

        if (isAuditor && userRegionDigit) {
            const targetItem = document.querySelector(`#region-menu .dropdown-item[data-value="${userRegionDigit}"]`);
            const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
            if (targetItem && dropdownText) {
                targetItem.classList.add('selected');
                dropdownText.textContent = targetItem.textContent;
            }
            return true;
        }

        if (regionFromUrl && regionFromUrl !== '' && regionFromUrl !== 'all') {
            const targetItem = document.querySelector(`#region-menu .dropdown-item[data-value="${regionFromUrl}"]`);
            if (targetItem) {
                targetItem.classList.add('selected');
                const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
                if (dropdownText) {
                    dropdownText.textContent = targetItem.textContent;
                }
                return true;
            }
        }
        
        const allItem = document.querySelector('#region-menu .dropdown-item[data-value=""]');
        if (allItem) {
            allItem.classList.add('selected');
            const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
            if (dropdownText) {
                dropdownText.textContent = 'Все регионы';
            }
        }
        return false;
    }

    setDefaultRegionForAuthor(reload = true) {
        const regionMenu = document.getElementById('region-menu');
        if (!regionMenu) return;
        
        const isAuditor = regionMenu.dataset.isAuditor === 'true';
        const userRegionDigit = regionMenu.dataset.userRegionDigit;

        const urlParams = new URLSearchParams(window.location.search);
        const regionFromUrl = urlParams.get('region');

        document.querySelectorAll('#region-menu .dropdown-item').forEach(i => i.classList.remove('selected'));

        if (isAuditor && userRegionDigit) {
            const targetItem = document.querySelector(`#region-menu .dropdown-item[data-value="${userRegionDigit}"]`);
            const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
            
            if (targetItem && dropdownText) {
                targetItem.classList.add('selected');
                dropdownText.textContent = targetItem.textContent;
                
                const url = new URL(window.location);
                url.searchParams.set('region', userRegionDigit);
                window.history.replaceState({}, '', url);

                if (reload) this.filterReports();
            }
            return;
        }
        
        if (regionFromUrl && regionFromUrl !== '' && regionFromUrl !== 'all') {
            const urlTargetItem = document.querySelector(`#region-menu .dropdown-item[data-value="${regionFromUrl}"]`);
            if (urlTargetItem) {
                urlTargetItem.classList.add('selected');
                const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
                if (dropdownText) {
                    dropdownText.textContent = urlTargetItem.textContent;
                }
                return;
            }
        }
        
        const allItem = document.querySelector('#region-menu .dropdown-item[data-value=""]');
        if (allItem) {
            allItem.classList.add('selected');
            const dropdownText = document.querySelector('#region-dropdown .dropdown-text');
            if (dropdownText) {
                dropdownText.textContent = 'Все регионы';
            }
        }
    }

    async filterReports() {

        const selectedItem = document.querySelector('#region-menu .dropdown-item.selected');
        let regionFilter = selectedItem?.dataset.value || 'all';
        
        const loadingSpinner = document.getElementById('loading-spinner');
        const reportsContent = document.getElementById('reports-content');
        const emptyState = document.getElementById('empty-state');
        const paginationContainer = document.getElementById('auditPager');
        
        if (loadingSpinner) loadingSpinner.style.display = 'flex';
        if (reportsContent) reportsContent.style.display = 'none';
        if (emptyState) emptyState.style.display = 'none';
        if (paginationContainer) paginationContainer.hidden = true;

        this.currentPage = 1;
        this.allReports = [];

        try {
            const params = new URLSearchParams({
                status: this.currentStatus,
                year: this.yearFilter,
                quarter: this.quarterFilter,
                page: 1,
                per_page: this.pageSize,
                sort: this.sortOrder
            });
            
            if (regionFilter && regionFilter !== '' && regionFilter !== 'all') {
                params.append('region', regionFilter);
            }
            const search = this.searchParam();
            if (search) params.append(search[0], search[1]);
            const onlyReportParam = new URLSearchParams(window.location.search).get('report');
            if (onlyReportParam) params.append('report', onlyReportParam);
            
            const response = await fetch(`/api/audit-data?${params}`);
            const data = await response.json();
            if (this.pageSignal.aborted) return;
            
            if (data.success) {
                this.allReports = data.reports;
                this.totalReports = data.total;
                this.totalPages = Math.ceil(data.total / this.pageSize);
                
                this.updateStatsWithAnimation(data.stats);
                this.renderReports(this.allReports, false);
                
                if (loadingSpinner) loadingSpinner.style.display = 'none';
                
                
                this.updatePaginationButtons();
                this.attachRowEventListeners();
                
                const url = new URL(window.location);
                if (regionFilter && regionFilter !== '' && regionFilter !== 'all') {
                    url.searchParams.set('region', regionFilter);
                } else {
                    url.searchParams.set('region', 'all');
                }
                window.history.replaceState({}, '', url);
                
                this.updateDropdownFromUrl();
            }
        } catch (error) {
            if (this.pageSignal.aborted) return;
            console.error('Error filtering reports:', error);
            if (loadingSpinner) loadingSpinner.style.display = 'none';
            this.showError('Ошибка фильтрации');
        }
    }

    showError(message) {
        const reportsContent = document.getElementById('reports-content');
        const emptyState = document.getElementById('empty-state');
        
        if (reportsContent) reportsContent.style.display = 'none';
        if (emptyState) {
            emptyState.style.display = 'flex';
            emptyState.innerHTML = `
                <div class="empty-state">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                    </svg>
                    <h3>Ошибка</h3>
                    <p>${message}</p>
                </div>
            `;
        }
    }

    // Поиск: одно поле и выбор, по чему искать — наименование, ОКПО или УНП.
    searchParam() {
        const value = (document.getElementById('audit-search')?.value || '').trim();
        if (!value) return null;
        const names = { name: 'search_name', okpo: 'search_okpo', unp: 'search_unp' };
        return [names[this.searchMode] || 'search_name', value];
    }

    setSearchMode(mode) {
        let placeholder = '';
        document.querySelectorAll('.af-mode-btn').forEach(btn => {
            const active = btn.dataset.searchMode === mode;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-checked', active ? 'true' : 'false');
            if (active) placeholder = btn.dataset.placeholder || '';
        });
        this.searchMode = mode;
        const input = document.getElementById('audit-search');
        if (input) {
            input.placeholder = placeholder;
            input.inputMode = mode === 'name' ? 'text' : 'numeric';
        }
    }

    attachEventListeners() {
        if (this.searchBound) return;
        this.searchBound = true;
        const input = document.getElementById('audit-search');
        let searchTimeout;
        const handleSearch = () => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => this.filterReports(), 300);
        };
        if (input) input.addEventListener('input', handleSearch);
        document.querySelectorAll('.af-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.dataset.searchMode === this.searchMode) return;
                this.setSearchMode(btn.dataset.searchMode);
                if (input) {
                    input.focus();
                    if (input.value.trim()) this.filterReports();
                }
            });
        });
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML.replace(/'/g, '&#39;').replace(/"/g, '&quot;');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new AuditModule();
});
})();
