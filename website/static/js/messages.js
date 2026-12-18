let messageUpdateInterval = null;
let isLoadingMessages = false;

function startMessageAutoUpdate() {
    if (messageUpdateInterval) {
        clearInterval(messageUpdateInterval);
    }

    messageUpdateInterval = setInterval(() => {
        loadMessages();
    }, 30000);

    loadMessages();
}

function stopMessageAutoUpdate() {
    if (messageUpdateInterval) {
        clearInterval(messageUpdateInterval);
        messageUpdateInterval = null;
    }
}

function showMessageLoading() {
    const container = document.getElementById('messagesContainer');
    if (!container) return;

    if (container.querySelector('.message-loader')) return;

    // Если сообщения уже показаны, обновляем их тихо: скелетон поверх
    // готового списка только заставил бы его прыгать.
    if (container.querySelector('.mes:not(.empty)')) return;

    const loaderDiv = document.createElement('div');
    loaderDiv.className = 'message-loader';
    loaderDiv.setAttribute('role', 'status');
    loaderDiv.setAttribute('aria-busy', 'true');
    loaderDiv.innerHTML = '<span class="visually-hidden">Загрузка сообщений…</span>' +
        Array.from({ length: 4 }, () => `
        <div class="mes mes-skeleton" aria-hidden="true">
            <div class="message_header">
                <div class="time_mes">
                    <span class="sk sk-date"></span>
                    <span class="sk sk-time"></span>
                </div>
            </div>
            <span class="sk sk-line"></span>
            <span class="sk sk-line sk-line-short"></span>
        </div>`).join('');

    container.innerHTML = '';
    container.appendChild(loaderDiv);
}

function hideMessageLoading() {
    const loader = document.querySelector('.message-loader');
    if (loader) {
        loader.remove();
    }
}

function loadMessages() {
    if (isLoadingMessages) return;

    isLoadingMessages = true;
    showMessageLoading();

    fetch('/api/messages', {
        method: 'GET',
        headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            updateMessagesContainer(data.messages, data.count);
        } else {
            console.error('Ошибка загрузки сообщений:', data.error);
        }
    })
    .catch(error => {
        console.error('Ошибка:', error);
    })
    .finally(() => {
        isLoadingMessages = false;
        hideMessageLoading();
    });
}

// Личный почтовый ящик — только на чтение. Переписка с администратором
// (обращения "к администратору" и ответы на них) ведётся в отдельной
// админ-панели (/admin, панель "Сообщения администратору"), здесь остаются
// только личные уведомления пользователю (смена статуса отчёта и т.п.).
function updateMessagesContainer(messages, totalCount) {
    const container = document.getElementById('messagesContainer');
    if (!container) return;

    if (messages.length === 0) {
        container.innerHTML = `
            <div class="mes empty">
                <div class="text_mes">Нет сообщений</div>
            </div>
        `;
        updateMessageCount(0);
        return;
    }

    const messagesHtml = messages.map(msg => {
        const dateParts = msg.create_time.split(' ');
        const date = dateParts[0] || '';
        const time = dateParts[1] || '';

        // Подпись отправителя показываем, только если сообщение реально от
        // кого-то (sender_id заполнен — старые ответы администратора; новые
        // обращения идут через чат поддержки common_models.assistant). Автоматические
        // уведомления (статус отчёта, "ваше сообщение отправлено" и т.п.)
        // отправляются без sender_id и подписи не имеют — это не от админа.
        let senderLabel = '';
        if (msg.sender_id && msg.sender) {
            senderLabel = msg.sender.is_admin ? 'Администратор' : (msg.sender.fio || msg.sender.email || '');
        }

        return `
        <div class="mes ${msg.is_read ? 'read' : 'unread'}" id="message-${msg.id}">
            <div class="message_header">
                <div class="time_mes">
                    <span class="msg-date">${date}</span>
                    <span class="msg-time">${time}</span>
                    ${senderLabel ? `<span class="sender">${escapeHtml(senderLabel)}</span>` : ''}
                </div>
            </div>
            <div class="text_mes">${escapeHtml(msg.text)}</div>
        </div>
    `}).join('');

    container.innerHTML = messagesHtml;
    updateMessageCount(totalCount);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateMessageCount(count) {
    const countElement = document.getElementById('messageCount');
    if (countElement) {
        countElement.textContent = count;
        if (count === 0) {
            countElement.style.display = 'none';
        } else {
            countElement.style.display = 'inline-flex';
        }
    }
}

document.addEventListener('DOMContentLoaded', function() {
    loadMessages();
});
