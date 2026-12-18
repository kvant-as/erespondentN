import os
from datetime import datetime, timedelta
from importlib.resources import files

from flask import Flask, redirect, render_template, request, send_from_directory, session, url_for
from flask_login import LoginManager
from flask_babel import Babel
from flask_migrate import Migrate
from common_models.migrating import init_migrations
from flask_bcrypt import Bcrypt
from flask_wtf.csrf import CSRFProtect
from dotenv import load_dotenv

from common_models import db
from common_models.logs import setup_logging

load_dotenv()

babel = Babel()
migrate = Migrate()
csrf = CSRFProtect()
bcrypt = Bcrypt()


def _notify_support_reply(chat, content):
    """Ответ поддержки в чате → сообщение в «Сообщения» профиля (в
    erespondentN уведомления — это Message, а не колокольчик enPlans).
    Текст ответа не повторяем — он читается в самом чате."""
    from common_models import current_utc_time
    from .models import Message
    from common_models.assistant import _topic
    from common_models import db
    topic = _topic(chat.chat_type)
    title = topic.title if topic else 'Обращение'
    db.session.add(Message(
        recipient_id=chat.created_by_id,
        text=f'Новый ответ в чате поддержки по обращению «{title}»',
        create_time=current_utc_time(),
    ))


def create_app():
    app = Flask(__name__, static_url_path='/static')

    app.config['SECRET_KEY'] = os.getenv('SECRET_KEY')
    app.config['SESSION_TYPE'] = 'sqlalchemy'
    app.config['SESSION_SQLALCHEMY'] = db
    app.config['SESSION_PERMANENT'] = True
    app.config['FLASK_ADMIN_SWATCH'] = 'cosmo'
    app.config['BABEL_DEFAULT_LOCALE'] = 'ru'
    app.config['SQLALCHEMY_DATABASE_URI'] = f"postgresql://{os.getenv('postrgeuser')}:{os.getenv('postrgepass')}@localhost:5432/{os.getenv('postrgedbname')}"
    app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
    app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(days=7)
    app.config['TESTING'] = False
    app.config['APP_NAME'] = os.getenv('APP_NAME', 'erespondentn')
    app.config['SESSION_COOKIE_NAME'] = os.getenv('SESSION_COOKIE_NAME', 'erespondentn-session')

    app.config['LOG_LEVEL'] = os.getenv('LOG_LEVEL', 'INFO')
    app.config['LOG_JSON'] = os.getenv('LOG_JSON')
    app.config['LOG_STATIC_REQUESTS'] = os.getenv('LOG_STATIC_REQUESTS')
    app.config['LOG_TO_FILE'] = os.getenv('LOG_TO_FILE')
    app.config['LOG_DIR'] = os.getenv('LOG_DIR', '../uploads/erespondentn/logs')
    app.config['LOG_FILE'] = os.getenv('LOG_FILE', 'erespondentn.json')

    # common_models.sessions
    app.config['SESSION_TOKEN_COOKIE'] = 'erespondent_session'
    app.config['SESSION_TOKEN_COOKIE_SECURE'] = os.getenv('SESSION_COOKIE_SECURE', '').lower() in ('1', 'true', 'yes')
    app.config['SESSION_TIMEOUT_PRIVILEGED'] = timedelta(hours=9)
    app.config['SESSION_TIMEOUT_DEFAULT'] = timedelta(minutes=30)
    # Роли в erespondentN: администратор и читатель — роли пользователя
    # (user_roles), аудитор — любой аккаунт регионального управления по
    # надзору (Organization.is_region_management, см. User.is_region_auditor).
    app.config['SESSION_PRIVILEGED_ATTRS'] = ('is_admin', 'is_region_auditor')
    app.config['SESSION_ROLE_LABELS'] = (
        ('is_admin', 'Администратор'),
        ('is_reader', 'Читатель'),
        ('is_region_auditor', 'Аудитор'),
    )
    app.config['SESSION_DEFAULT_REDIRECT'] = 'views.profile'

    # ЕГР (egr.gov.by) — организация при регистрации и обновление её данных
    # по УНП (common_models.egr). EGR_API_KEY — ключ доступа, если ЕГР его выдал.
    app.config['EGR_API_BASE'] = os.getenv('EGR_API_BASE', 'https://egr.gov.by/api/v2/egr')
    app.config['EGR_API_KEY'] = os.getenv('EGR_API_KEY')
    app.config['EGR_TIMEOUT'] = float(os.getenv('EGR_TIMEOUT', 15))
    app.config['SESSION_ENFORCE_IN_DEBUG'] = True

    # Загружаемые файлы — вне кода приложения, в uploads/erespondentn рядом
    # с папкой проекта. Относительный путь считается от папки проекта.
    app.config['ATTACHMENTS_UPLOAD_FOLDER'] = os.path.normpath(os.path.join(
        os.path.dirname(app.root_path),
        os.getenv('ATTACHMENTS_UPLOAD_FOLDER', '../uploads/erespondentn')))
    app.config['NEWS_IMG_FOLDER'] = os.path.join(app.config['ATTACHMENTS_UPLOAD_FOLDER'], 'news', 'img')
    os.makedirs(app.config['NEWS_IMG_FOLDER'], exist_ok=True)

    @app.route('/news/img/<path:filename>')
    def news_img(filename):
        return send_from_directory(app.config['NEWS_IMG_FOLDER'], filename)

    db.init_app(app)
    # Модели приложения (отчёты / планы) объявляют связи общих моделей
    # (user.reports, user.plans …) через backref — регистрируем их сразу.
    from . import models  # noqa: F401
    babel.init_app(app)
    bcrypt.init_app(app)
    # Своя схема «eresp» и своя история миграций (migrations/ приложения);
    # общая схема core — команды `flask core-db …`, всё сразу — `flask upgrade-all`.
    init_migrations(app, db, migrate, schema='eresp',
                    directory=os.path.join(app.root_path, '..', 'migrations'))
    csrf.init_app(app) 
       
    setup_logging(app)
    
    from .routes.views import views
    from .routes.auth import auth
    from .routes.dbs import dbs
    from .routes.api import api

    app.register_blueprint(views, url_prefix='/')
    app.register_blueprint(auth, url_prefix='/')
    app.register_blueprint(dbs, url_prefix='/')
    app.register_blueprint(api, url_prefix='/api')

    # Чат поддержки — общий компонент common_models.assistant (как в enPlans):
    # API /api/chat, обращения в админке /admin/support-chats. Заменил
    # прежнюю форму обратной связи и «Сообщения администратору».
    # Тексты help — короткий пересказ разделов FAQ (templates/FAQ.html);
    # при правке FAQ стоит обновить и их.
    from common_models.assistant import Topic, init_assistant
    init_assistant(app, topics=[
        Topic(
            'report-fill', 'Заполнение отчёта', 'продукция, контроль, отправка',
            help=(
                'Продукция добавляется в меню над таблицей отчёта: раздел '
                '«Продукция» → «Добавить».\n\n'
                'Чтобы пройти контроль, в строке «Прочее потребление» '
                '(код 9010) заполните «Примечание» в каждом разделе: '
                'Топливо, Тепло, Электро. Если прочего потребления не было, '
                'напишите «Отсутствует».\n\n'
                'Порядок: «Контроль» → «Согласовать» → «Отправить» с файлом '
                'сертификата ЭЦП.'
            ),
            help_url='/FAQ#report-filling',
        ),
        Topic(
            'org-edit', 'Данные организации', 'наименование, адрес, регион',
            help=(
                'Данные организации загружаются из ЕГР по УНП — вручную '
                'их менять не нужно.\n\n'
                '1. Откройте профиль, раздел «Организация».\n'
                '2. Нажмите «Обновить данные организации».\n'
                '3. Появится список изменившихся полей или сообщение, что '
                'данные совпадают с ЕГР.\n\n'
                'Сменить организацию, выбранную при регистрации, нельзя.'
            ),
            help_url='/FAQ#update-organization',
        ),
        Topic('dif', 'Другое', 'все остальные вопросы'),
    ], login_endpoint='views.login', notify=_notify_support_reply)

    # schema is managed by Alembic (common_models/migrations); run `flask db upgrade`

    from .admin import init_admin
    init_admin(app)

    from common_models.assets import init_assets
    init_assets(app)

    from common_models.session_ui import init_session_ui
    init_session_ui(app)

    from common_models.forms_ui import init_forms_ui
    init_forms_ui(app)

    login_manager = LoginManager()
    login_manager.login_view = 'auth.login'
    login_manager.init_app(app)
    login_manager.login_message = "Пожалуйста, авторизуйтесь для доступа к этой странице."
    login_manager.login_view = "views.login"

    # «Запомнить меня» убрано: вход держится на токене сессии
    # (common_models.sessions). Оставшийся у пользователей cookie
    # remember_token штатно сбрасываем средствами Flask-Login: при
    # _remember == 'clear' он не восстанавливает вход по cookie и
    # удаляет его в ответе.
    @app.before_request
    def _drop_remember_cookie():
        if app.config.get('REMEMBER_COOKIE_NAME', 'remember_token') in request.cookies:
            session['_remember'] = 'clear'

    from common_models.sessions import enforce_idle_timeout
    enforce_idle_timeout(app)
    
    @app.errorhandler(404)
    def page_not_found(e):
        return render_template('404.html'), 404
    
    @app.errorhandler(401)
    def unauthorized_handler(error):
        return redirect(url_for("views.login", next=request.url))
 
    @app.template_filter('ru_date')
    def ru_date(date):
        months = {
            1: 'Января', 2: 'Февраля', 3: 'Марта',
            4: 'Апреля', 5: 'Мая', 6: 'Июня',
            7: 'Июля', 8: 'Августа', 9: 'Сентября',
            10: 'Октября', 11: 'Ноября', 12: 'Декабря'
        }
        return f"{date.day} {months[date.month]} {date.year}"

    @app.template_filter('ru_timeago')
    def ru_timeago(date):
        """Относительное время по-русски: «3 часа назад», «2 дня назад».
        Старше недели — обычная дата."""
        if not date:
            return ''

        def plural(n, one, few, many):
            n = abs(n) % 100
            if 11 <= n <= 14:
                return many
            n %= 10
            if n == 1:
                return one
            if 2 <= n <= 4:
                return few
            return many

        delta = datetime.utcnow() - date
        seconds = delta.total_seconds()
        if seconds < 0:
            seconds = 0

        if seconds < 60:
            return 'только что'
        minutes = int(seconds // 60)
        if minutes < 60:
            return f"{minutes} {plural(minutes, 'минуту', 'минуты', 'минут')} назад"
        hours = int(seconds // 3600)
        if hours < 24:
            return f"{hours} {plural(hours, 'час', 'часа', 'часов')} назад"
        days = int(seconds // 86400)
        if days < 7:
            return f"{days} {plural(days, 'день', 'дня', 'дней')} назад"
        return ru_date(date)
 
    common_templates = str(files('common_models') / 'templates')

    app.jinja_loader.searchpath = [
        os.path.join(app.root_path, 'templates'),
        common_templates
    ]
 
    @login_manager.user_loader
    def load_user(user_id):
        from common_models import User
        return User.query.get(int(user_id))
    
    return app