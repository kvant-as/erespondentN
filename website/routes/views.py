from decimal import Decimal
from io import BytesIO
import os
from flask import Blueprint, abort, current_app, make_response, render_template, redirect, url_for, flash, request, jsonify, session, get_flashed_messages
from flask_login import current_user, login_required

from website.ecp import check_certificate_expiry
from website.export import generate_excel_report

from website.report import (
    check_version_editable, 
    control_func, parse_int, 
    create_section, ZERO_DECIMAL,  
    get_organizations_with_reports_excel_xlsx, 
    process_section_calculations, 
    redirect_back, 
    subtract_from_aggregated_sections, 
    to_decimal, 
    update_aggregated_sections, 
    update_section_fields, 
    update_version_status,
    get_reports_by_status,
    ordered_section_rows,
    SERVICE_PRODUCT_CODES
    )

from website.organization import create_new_organization, get_current_quarter, update_organization_data_with_delay, validate_okpo, validate_ynp

from ..email import send_email
from website.sessions import session_required
from ..models import Region, User, Organization, Report, Version_report, Ticket, DirUnit, DirProduct, Sections, Message, News
from .. import db
from sqlalchemy import asc, case, desc
from functools import wraps

from datetime import datetime, timedelta
from common_models.timeutils import current_utc_time, get_previous_quarter, get_report_year
from common_models import get_current_application_id


views = Blueprint('views', __name__)

@views.context_processor
def inject_online_users():
    from common_models import count_online
    return dict(online_users_count=count_online(current_app.config.get('APP_NAME')))

@views.app_template_global()
def report_review_org(report):
    """Организация, которая проверяет отчёт, — региональное управление по
    надзору региона организации отчёта (для таблицы квитанций)."""
    from ..ticket_track import review_org_for
    return review_org_for(report)


@views.app_template_global()
def ticket_track_rows(version, tickets=None):
    """Строки таблицы квитанций (см. website/ticket_track.py)."""
    from ..ticket_track import track_rows
    return track_rows(version, tickets)


def _can_review_reports(user):
    return bool(user.is_admin or user.is_region_auditor or user.is_reader)


def _is_reviewer(user, report):
    """Отчёт открыл не автор, а проверяющий (аудитор, читатель, администратор):
    на тех же страницах разделов ему показываются свои кнопки и квитанции."""
    return report.user_id != user.id and _can_review_reports(user)


def owner_only(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        version_id = kwargs.get('id')
        version = Version_report.query.get(version_id)
        if version is None:
            flash('Версия отчета не найдена', 'error')
            return redirect(url_for('views.report_area', user=current_user))
        report = version.report
        if report.user_id != current_user.id and not _can_review_reports(current_user):
            flash('Недостаточно прав для доступа к этому отчёту', 'error')
            return redirect(url_for('views.report_area', user=current_user))
        return f(*args, **kwargs)
    return decorated_function

def profile_complete(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not current_user.is_authenticated:
            flash('Требуется авторизация', 'error')
            return redirect(url_for('views.login'))  
          
        if not current_user.last_name or not current_user.first_name or not current_user.telephone:
            flash('Пожалуйста, заполните личные данные в профиле', 'error')
            return redirect(url_for('views.profile_common'))
        if not current_user.organization_id:
            flash('Укажите организацию по УНП', 'error')
            return redirect(url_for('views.profile_org'))

        return f(*args, **kwargs)

    return decorated_function


def _needs_okpo(user):
    """ЕГР отдаёт организацию без ОКПО, а без него отчёт не выгрузить (имена
    файлов, DBF/XML). Код нужен всем, кто сдаёт отчёты от своей организации,
    в том числе администратору. Аудитор и читатель своих отчётов не сдают."""
    if user.is_region_auditor or user.is_reader:
        return False
    org = user.organization
    return bool(org) and not (org.okpo or '').strip()


def okpo_required(f):
    """Только для страниц своих отчётов (/reports…). Раздел проверки
    (/audit-area…) не закрывается: там ОКПО своей организации не нужен."""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if _needs_okpo(current_user):
            flash('Укажите код ОКПО организации — без него работа с отчётами недоступна', 'error')
            return redirect(url_for('views.profile_org') + '#okpo')
        return f(*args, **kwargs)
    return decorated_function

def auditors_only(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not (current_user.is_admin or current_user.is_region_auditor or current_user.is_reader):
            flash('Недостаточно прав для доступа', 'error')
            return redirect(url_for('views.profile_common'))
        if not current_user.last_name or not current_user.first_name or not current_user.telephone:
            flash('Пожалуйста, заполните ФИО и номер телефона в профиле', 'error')
            return redirect(url_for('views.profile_common'))
        return f(*args, **kwargs)
    return decorated_function


def _wants_json():
    """AJAX-запросы от таблиц (report.js / base.js) присылают этот заголовок.
    В этом случае действие Добавить/Изменить/Удалить/Копировать отвечает JSON,
    а не redirect — чтобы страница целиком не перезагружалась, а обновлялась
    только сама таблица с сохранением позиции прокрутки (как в enPlans)."""
    return request.headers.get('X-Requested-With') == 'XMLHttpRequest'


def ajax_aware(f):
    """Для обычной отправки формы поведение маршрута прежнее (flash + redirect).
    Для AJAX (заголовок X-Requested-With) redirect отбрасывается, а последнее
    flash-сообщение возвращается как JSON {success, message} — страница не
    перезагружается, таблицу обновляет уже сам JS."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        resp = f(*args, **kwargs)
        if not _wants_json():
            return resp
        msgs = get_flashed_messages(with_categories=True)
        category, message = (msgs[-1] if msgs else ('success', 'Готово'))
        ok = category != 'error'
        return jsonify({'success': ok, 'message': message}), (200 if ok else 400)
    return wrapper


@views.route('/', methods=['GET'])
def beginPage():
    # Только аккаунты ЭТОГО приложения — таблица User общая с enPlans,
    # без фильтра сюда попадали бы и его пользователи тоже.
    user_data = User.query.filter(User.application_id == get_current_application_id()).count()
    organization_data = Organization.query.count()
    report_data = Report.query.count()
    latest_news = News.query.filter(News.application_id == get_current_application_id()).order_by(desc(News.id)).first()

    regions = Region.query.order_by(Region.number).all()

    # Для формы обратной связи ("Изменить данные организации") — данные
    # организации, уже привязанной к профилю, чтобы форма сразу показывала
    # её реквизиты на редактирование, без отдельного шага поиска.
    user_org = None
    if current_user.is_authenticated and current_user.organization:
        org = current_user.organization
        user_org = {
            'id': org.id,
            'full_name': org.full_name,
            'okpo': org.okpo,
            'ynp': org.ynp,
            'region_id': org.region_id,
        }

    return render_template('begin_page.html',
                           latest_news=latest_news,
                           user=current_user,
                           user_data = user_data,
                           organization_data = organization_data,
                           report_data = report_data,
                           previous_quarter = get_previous_quarter(),
                           previous_year=get_report_year(),
                           regions=regions,
                           user_org=user_org
                           )

@views.route('/sign', methods=['GET'])
def sign():
    return render_template('sign.html', 
                           user=current_user
                           )

@views.route('/login', methods=['GET'])
def login():
    return render_template('login.html', user=current_user
            )

@views.route('/forgot-password', methods=['GET'])
def forgot_password():
    return render_template('forgot-password.html', user=current_user
            )


@views.route('/code', methods=['GET'])
def code():
    return render_template('code.html', user=current_user, email=(session.get('temp_user') or {}).get('email')
            )
    
@views.route('/test', methods=['GET'])
def test():
    return render_template('test.html', user=current_user
            )

@views.route('/profile', methods=['GET'])
@login_required
@session_required
def profile():
    return render_template('profile.html',
                           previous_quarter = get_previous_quarter(),
                           previous_year=get_report_year(),
                           current_user=current_user)


# @views.route('/delete_message/<int:message_id>', methods=['DELETE'])
# @login_required
# def delete_message(message_id):
#     try:
#         message = Message.query.filter_by(
#             id=message_id, 
#             recipient_id=current_user.id
#         ).first()
        
#         if not message:
#             return jsonify({
#                 'success': False, 
#                 'error': 'Сообщение не найдено или у вас нет прав на его удаление'
#             }), 404
        
#         db.session.delete(message)
#         db.session.commit()
        
#         remaining_messages = Message.query.filter_by(
#             recipient_id=current_user.id
#         ).order_by(Message.id.desc()).all()
        
#         return jsonify({
#             'success': True, 
#             'message': 'Сообщение удалено',
#             'remaining_count': len(remaining_messages)
#         })
            
#     except Exception as e:
#         db.session.rollback()
#         current_app.logger.error(f"Ошибка при удалении сообщения: {str(e)}")
#         return jsonify({'success': False, 'error': 'Внутренняя ошибка сервера'}), 500

# @views.route('/delete_all_message', methods=['POST'])
# @login_required
# def delete_all_message():
#     try:
#         messages = Message.query.filter_by(
#             recipient_id=current_user.id
#         ).all()
        
#         if not messages:
#             flash('Нет сообщений для удаления', 'error')
#             return redirect(url_for('views.profile'))
        
#         for message in messages:
#             db.session.delete(message)
        
#         db.session.commit()
#         flash('Все сообщения успешно удалены', 'success')
#         current_app.logger.debug("Все сообщения удалены")
            
#     except Exception as e:
#         db.session.rollback()
#         current_app.logger.error(f"Ошибка при удалении сообщений: {str(e)}")
#         flash('Ошибка при удалении сообщений', 'error')
        
#     return redirect(url_for('views.profile'))


# @views.route('/get_messages_count')
# @login_required
# def get_messages_count():
#     count = Message.query.filter_by(recipient_id=current_user.id).count()
#     return jsonify({'count': count})

# /reply_to_message — старый способ ответа администратора на обращения
# (форма прямо на /profile) удалён: переписка с пользователями теперь
# ведётся в админ-панели, см. routes/admin_messages.py.

@views.route('/profile/common', methods=['GET'])
@login_required
@session_required
def profile_common():
    return render_template('profile_common.html',
                        user=current_user,
                        active_tab = 'common'
                        )


@views.route('/profile/organization', methods=['GET'])
@login_required
@session_required
def profile_org():
    """Раздел «Организация» профиля — данные организации из ЕГР, обновление и смена по УНП."""
    return render_template('profile_org.html',
                        user=current_user,
                        can_change_org=_can_change_org(current_user),
                        needs_okpo=_needs_okpo(current_user),
                        active_tab = 'org'
                        )


@views.route('/profile/organization/okpo', methods=['POST'])
@login_required
@session_required
def profile_org_okpo():
    """Ввод кода ОКПО, если у организации его нет (ЕГР ОКПО не отдаёт).
    Уже заполненный код пользователь не меняет — только администратор."""
    org = current_user.organization
    if not org:
        flash('Сначала укажите организацию по УНП', 'error')
        return redirect(url_for('views.profile_org'))
    if (org.okpo or '').strip():
        flash('Код ОКПО уже указан. Изменить его может только администратор', 'error')
        return redirect(url_for('views.profile_org'))

    okpo = (request.form.get('okpo') or '').strip()
    if not okpo.isdigit():
        flash('Код ОКПО должен состоять только из цифр', 'error')
        return redirect(url_for('views.profile_org'))
    is_valid, error = validate_okpo(okpo)
    if not is_valid:
        flash(error, 'error')
        return redirect(url_for('views.profile_org'))
    other = Organization.query.filter(Organization.okpo == okpo, Organization.id != org.id).first()
    if other:
        flash('Этот код ОКПО уже закреплён за другой организацией. Проверьте код или обратитесь к администратору', 'error')
        return redirect(url_for('views.profile_org'))

    org.okpo = okpo
    db.session.commit()
    current_app.logger.info(f'OKPO set for org {org.id} (УНП {org.ynp}) by user {current_user.id}: {okpo}')
    flash('Код ОКПО сохранён — раздел отчётов доступен', 'success')
    return redirect(url_for('views.report_area'))


def _can_change_org(user):
    """Организация выбирается при регистрации; сменить её может только администратор."""
    return bool(user.is_admin)


@views.route('/register/personal', methods=['GET'])
def register_personal():
    """Шаг 3 регистрации — личные данные (см. auth.register_personal)."""
    temp_user = session.get('temp_user') or {}
    if current_user.is_authenticated:
        return redirect(url_for('views.profile'))
    if not temp_user.get('email_verified'):
        flash('Сначала подтвердите электронную почту', 'error')
        return redirect(url_for('views.sign'))
    return render_template('register_personal.html', user=current_user, email=temp_user.get('email'),
                           personal=temp_user.get('personal') or {})


@views.route('/register/organization', methods=['GET'])
def register_org():
    """Шаг 4 регистрации — организация по УНП из ЕГР (см. auth.register_organization)."""
    temp_user = session.get('temp_user') or {}
    if current_user.is_authenticated:
        return redirect(url_for('views.profile'))
    if not temp_user.get('email_verified'):
        flash('Сначала подтвердите электронную почту', 'error')
        return redirect(url_for('views.sign'))
    if not temp_user.get('personal_done'):
        return redirect(url_for('views.register_personal'))
    return render_template('register_org.html', user=current_user, email=temp_user.get('email'))


@views.route('/profile/organization/refresh', methods=['POST'])
@login_required
@session_required
def profile_org_refresh():
    """Кнопка «Обновить данные организации» — данные привязанной организации из ЕГР по её УНП."""
    from ..egr_org import EgrError, refresh_from_egr

    org = current_user.organization
    if not org:
        return jsonify({'success': False, 'error': 'Организация не выбрана'}), 400
    try:
        changes = refresh_from_egr(org)
    except EgrError as exc:
        db.session.rollback()
        return jsonify({'success': False, 'error': str(exc)}), 502
    db.session.commit()
    current_app.logger.info(f'EGR refresh org {org.id} (УНП {org.ynp}) by user {current_user.id}: {len(changes)} changes')
    return jsonify({'success': True, 'changes': [{'field': f, 'old': o, 'new': n} for f, o, n in changes]})


@views.route('/profile/organization/change', methods=['POST'])
@login_required
@session_required
def profile_org_change():
    """Выбор организации по УНП из ЕГР: смена — только администратором,
    первичный выбор — у старых аккаунтов, созданных без организации."""
    from ..egr_org import EgrError, upsert_from_egr

    if current_user.organization_id and not _can_change_org(current_user):
        flash('Сменить организацию может только администратор', 'error')
        return redirect(url_for('views.profile_org'))
    try:
        organization, created = upsert_from_egr(request.form.get('unp', ''))
    except EgrError as exc:
        db.session.rollback()
        flash(str(exc), 'error')
        return redirect(url_for('views.profile_org'))
    current_user.organization = organization
    db.session.commit()
    flash(f'Организация изменена: {organization.short_name or organization.full_name}', 'success')
    return redirect(url_for('views.profile_org'))

@views.route('/profile/session', methods=['GET'])
@login_required
@session_required
def profile_session():
    # current_token = request.cookies.get('session_token')
    # sessions = UserSession.query.filter_by(user_id=current_user.id).all()

    # current_session = None
    # other_sessions = []

    # for sess in sessions:
    #     if sess.session_token == current_token:
    #         current_session = sess
    #     else:
    #         other_sessions.append(sess)

    return render_template(
        'profile_session.html',
        # current_session=current_session,
        # other_sessions=other_sessions,
        active_tab = 'session'
    )

@views.route('/profile/password', methods=['GET'])
@login_required
@session_required
def profile_password():
    return render_template('profile_password.html', 
                    user=current_user, 
                    active_tab  = 'pass')

@views.route('/reports', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
def report_area():
    report = Report.query.filter_by(user_id=current_user.id).order_by(
        Report.year.desc(), 
        Report.quarter.desc()
    ).all()
    version = Version_report.query.all()

    for rep in report:
        rep.versions = Version_report.query.filter_by(report_id=rep.id).all()
        for version in rep.versions:
            version.tickets = Ticket.query.filter_by(version_report_id=version.id).all()

    organization = Organization.query.filter_by(id=current_user.organization.id).first()
    
    return render_template('report_area.html',
                           previous_quarter = get_previous_quarter(),
                           previous_year=get_report_year(),
                           report=report,
                           user=current_user,
                           organization=organization,
                           version=version,
                           SentModal = True
                           )


@views.route('/reports/partial/rows', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
def report_area_rows():
    """Только строки таблицы отчётов — для обновления таблицы без полной
    перезагрузки страницы после Добавить/Изменить период/Копировать/Удалить."""
    report = Report.query.filter_by(user_id=current_user.id).order_by(
        Report.year.desc(),
        Report.quarter.desc()
    ).all()
    for rep in report:
        rep.versions = Version_report.query.filter_by(report_id=rep.id).all()
    return render_template('partials/_report_rows.html', report=report)


def get_auditor_info_by_user(current_user):
    if not current_user.organization or not current_user.organization.region:
        return None
    
    region_id = current_user.organization.region.id
    
    region_management_org = Organization.query.filter(
        Organization.region_id == region_id,
        Organization.is_region_management == True
    ).first()
    
    if not region_management_org:
        return None
    
    # Аккаунт читателя тоже может быть привязан к региональному
    # управлению — проверяющим показываем только "чистого" аудитора.
    candidates = User.query.filter(
        User.organization_id == region_management_org.id,
        User.application_id == get_current_application_id()
    ).order_by(User.id).all()
    auditor = next((u for u in candidates if not (u.is_reader or u.is_admin)), None)
    
    if not auditor:
        return None
    
    return {
        'fio': f"{auditor.last_name or ''} {auditor.first_name or ''} {auditor.patronymic_name or ''}".strip() or 'Не указано',
        'telephone': auditor.telephone or 'Не указан',
        'organization': region_management_org.full_name or 'Не указано',
    }

_section_rows = ordered_section_rows


def _can_reorder(version, report):
    """Менять порядок строк может только автор и только пока отчёт можно
    редактировать (не отправлен и не одобрен)."""
    return bool(version and report and report.user_id == current_user.id
                and version.status not in ('Отправлен', 'Одобрен'))


@views.route('/reports/<string:report_type>/<int:id>', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
@owner_only
def report_section(report_type, id):
    """Раздел отчёта у автора. Проверяющий (аудитор, читатель, администратор
    на чужом отчёте) работает с тем же разделом по /audit-area/<раздел>/<id>."""
    current_version = Version_report.query.filter_by(id=id).first()
    if _is_reviewer(current_user, current_version.report):
        return redirect(url_for('views.audit_section', report_type=report_type, id=id, **request.args))
    return _render_report_section(report_type, id)


@views.route('/audit-area/<string:report_type>/<int:id>', methods=['GET'])
@profile_complete
@login_required
@session_required
@owner_only
def audit_section(report_type, id):
    """Раздел отчёта у проверяющего: те же таблицы, свои кнопки и квитанции."""
    current_version = Version_report.query.filter_by(id=id).first()
    if not _is_reviewer(current_user, current_version.report):
        return redirect(url_for('views.report_section', report_type=report_type, id=id, **request.args))
    return _render_report_section(report_type, id)


def _render_report_section(report_type, id):
    current_version = Version_report.query.filter_by(id=id).first()
    current_report = Report.query.filter_by(id=current_version.report_id).first()
    is_reviewer = _is_reviewer(current_user, current_report)

    auditor_info = None if is_reviewer else get_auditor_info_by_user(current_user)

    report_config = {
        'fuel': {'section_number': 1, 'product_filter': DirProduct.IsFuel},
        'heat': {'section_number': 2, 'product_filter': DirProduct.IsHeat},
        'electro': {'section_number': 3, 'product_filter': DirProduct.IsElectro},
    }

    if report_type not in report_config:
        return render_template('404.html')

    config = report_config[report_type]
    section_number = config['section_number']
    product_filter = config['product_filter']

    dirProduct = [] if is_reviewer else DirProduct.query.filter(
        product_filter == True,
        ~DirProduct.CodeProduct.in_(['9001', '9010', '9100']),
        DirProduct.DateEnd.is_(None)
    ).order_by(asc(DirProduct.CodeProduct)).all()

    sections = _section_rows(current_version.id, section_number)
    return render_template('report_table.html', 
        id_report = id,
        section_number=section_number,
        sections=sections,              
        dirProduct=dirProduct,
        current_user=current_user, 
        current_report=current_report,
        current_version=current_version,
        SentModal = not is_reviewer,
        auditor_info=auditor_info,
        report_type=report_type,
        is_reviewer=is_reviewer,
        can_reorder=_can_reorder(current_version, current_report)
    )


@views.route('/reports/<string:report_type>/<int:id>/partial/status', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
@owner_only
def report_status_partial(report_type, id):
    """Статус отчёта и кнопки раздела «Статус» — после правки данных статус
    меняется (например, на «Заполнение»), и страница обновляет их без перезагрузки."""
    report_config = {'fuel': 1, 'heat': 2, 'electro': 3}
    if report_type not in report_config:
        return render_template('404.html'), 404
    current_version = Version_report.query.filter_by(id=id).first()
    if current_version is None:
        return render_template('404.html'), 404
    return render_template('partials/_report_status.html',
                           current_version=current_version,
                           section_number=report_config[report_type])


@views.route('/reports/<string:report_type>/<int:id>/partial/rows', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
@owner_only
def report_section_rows(report_type, id):
    """Только строки таблицы раздела — для обновления таблицы без полной
    перезагрузки страницы после Добавить/Редактировать/Удалить продукцию."""
    report_config = {'fuel': 1, 'heat': 2, 'electro': 3}
    if report_type not in report_config:
        return render_template('404.html'), 404

    section_number = report_config[report_type]
    current_version = Version_report.query.filter_by(id=id).first()

    sections = _section_rows(current_version.id, section_number)
    return render_template('partials/_section_rows.html',
                           sections=sections,
                           section_number=section_number,
                           can_reorder=_can_reorder(current_version, current_version.report))


@views.route('/reports/<string:report_type>/<int:id>/reorder', methods=['POST'])
@login_required
@session_required
@owner_only
def report_section_reorder(report_type, id):
    """Сохраняет порядок строк раздела, заданный перетаскиванием. Приходит
    список id строк сверху вниз; служебные строки (9001/9010/9100) в нём не
    участвуют — они всегда внизу."""
    report_config = {'fuel': 1, 'heat': 2, 'electro': 3}
    if report_type not in report_config:
        return jsonify({'success': False, 'message': 'Неизвестный раздел'}), 404
    current_version = Version_report.query.get(id)
    if not _can_reorder(current_version, current_version.report):
        return jsonify({'success': False, 'message': 'Порядок строк этого отчёта сейчас изменить нельзя'}), 403

    payload = request.get_json(silent=True) or {}
    try:
        ordered_ids = [int(x) for x in payload.get('ids', [])]
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Некорректные данные'}), 400

    rows = Sections.query.filter(
        Sections.id_version == current_version.id,
        Sections.section_number == report_config[report_type],
        ~Sections.code_product.in_(SERVICE_PRODUCT_CODES)
    ).all()
    by_id = {row.id: row for row in rows}
    if len(ordered_ids) != len(set(ordered_ids)) or set(ordered_ids) != set(by_id):
        return jsonify({'success': False, 'message': 'Список строк устарел, обновите страницу'}), 409

    for position, row_id in enumerate(ordered_ids, start=1):
        by_id[row_id].sort_order = position
    db.session.commit()
    return jsonify({'success': True})


@views.route('/reports/report-info/<int:id>', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
@owner_only
def report_info(id):
    """Отдельной страницы квитанций больше нет: у автора они открываются
    модальным окном, у проверяющего — под таблицей раздела. Старый адрес
    ведёт туда же."""
    current_version = Version_report.query.filter_by(id=id).first()
    if _is_reviewer(current_user, current_version.report):
        return redirect(url_for('views.audit_section', report_type='fuel', id=id, tickets_cont='true'))
    return redirect(url_for('views.report_section', report_type='fuel', id=id, tickets='1'))


@views.route('/reports/<int:id>/tickets', methods=['GET'])
@profile_complete
@okpo_required
@login_required
@session_required
@owner_only
def report_tickets(id):
    """Содержимое модального окна «Квитанции отчета» (подгружается через fetch)."""
    current_version = Version_report.query.filter_by(id=id).first()
    return render_template('partials/_tickets_modal.html', version=current_version)


@views.route('/audit-area/<status>', methods=['GET'])
@login_required
@profile_complete
@session_required
@auditors_only
def audit_area(status):
    year_filter = request.args.get('year', '')
    quarter_filter = request.args.get('quarter', '')
    region_filter = request.args.get('region', '')
    single_report = None
    report_param = request.args.get('report', type=int)
    if report_param:
        single_report = Report.query.get(report_param)

    return render_template('audit_area.html',
                           current_user=current_user,
                           year_filter=year_filter,
                           quarter_filter=quarter_filter,
                           region_filter=region_filter,
                           single_report=single_report,
                           previous_quarter=get_previous_quarter(),
                           previous_year=get_report_year(),
                           status_reports=status)

@views.route('/api/audit-data', methods=['GET'])
@login_required
@profile_complete
@session_required
@auditors_only
def api_audit_data():
    status = request.args.get('status', 'all_reports')
    year_filter = request.args.get('year')
    quarter_filter = request.args.get('quarter')
    search_name = request.args.get('search_name')
    search_okpo = request.args.get('search_okpo')
    region_filter = request.args.get('region')
    
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 50, type=int)
    sort = 'desc' if request.args.get('sort') == 'desc' else 'asc'

    reports = get_reports_by_status(status, year_filter, quarter_filter, region_filter, sort)

    only_report = request.args.get('report', type=int)
    if only_report:
        reports = [r for r in reports if r.id == only_report]

    search_unp = (request.args.get('search_unp') or '').strip()
    search_name = (search_name or '').strip()
    search_okpo = (search_okpo or '').strip()
    if search_name or search_okpo or search_unp:
        filtered_reports = []
        for report in reports:
            org = report.organization
            if org is None:
                continue
            if search_name and search_name.lower() not in (org.full_name or '').lower():
                continue
            if search_okpo and search_okpo not in (org.okpo or ''):
                continue
            if search_unp and search_unp not in (org.ynp or ''):
                continue
            filtered_reports.append(report)
        reports = filtered_reports
    
    total_count = len(reports)
    start = (page - 1) * per_page
    end = start + per_page
    paginated_reports = reports[start:end]
    
    reports_data = []
    for row in paginated_reports:
        for version in row.versions:
            reports_data.append({
                'id': row.id,
                'version_id': version.id,
                'organization_name': row.organization.full_name,
                'okpo': row.organization.okpo,
                'region_name': row.organization.region.name if row.organization.region else 'Не указан',
                'year': row.year,
                'quarter': row.quarter,
                'sent_time': version.sent_time.strftime('%Y-%m-%d') if version.sent_time else '',
                'sent_datetime': version.sent_time.strftime('%Y-%m-%d %H:%M:%S') if version.sent_time else '',
                'status': version.status,
                'has_not': version.hasNot if hasattr(version, 'hasNot') else False
            })

    stats = {
        'not_viewed': len(get_reports_by_status('not_viewed', year_filter, quarter_filter, region_filter)),
        'to_delete': len(get_reports_by_status('to_delete', year_filter, quarter_filter, region_filter)),
        'remarks': len(get_reports_by_status('remarks', year_filter, quarter_filter, region_filter)),
        'to_download': len(get_reports_by_status('to_download', year_filter, quarter_filter, region_filter)),
        'all_reports': len(get_reports_by_status('all_reports', year_filter, quarter_filter, region_filter))
    }
    
    return jsonify({
        'success': True,
        'reports': reports_data,
        'stats': stats,
        'total': total_count,
        'page': page,
        'per_page': per_page,
        'has_more': end < total_count,
        'count': len(reports_data),
        'sort': sort
    })  

@views.route('/FAQ', methods=['GET'])
def FAQ():
    return render_template('FAQ.html', 
        current_user=current_user
    )

@views.route('/news/<int:id>', methods=['GET'])
def news_post(id):
    post = News.query.filter_by(id=id, application_id=get_current_application_id()).first()
    if not post:
        abort(404)
    return render_template(f'news_id.html',
        current_user=current_user,
        post=post
    )

NEWS_PER_PAGE = 10


def _pager_range(page, total_pages, edge=1, around=1):
    """Номера страниц для пейджера, None — многоточие."""
    if total_pages <= 1:
        return []
    keep = set(range(1, edge + 1))
    keep.update(range(total_pages - edge + 1, total_pages + 1))
    keep.update(range(page - around, page + around + 1))
    ordered = sorted(p for p in keep if 1 <= p <= total_pages)
    result, prev = [], 0
    for p in ordered:
        if p - prev > 1:
            result.append(None)
        result.append(p)
        prev = p
    return result


@views.route('/news', methods=['GET'])
def news():
    page = request.args.get('page', 1, type=int) or 1
    if page < 1:
        page = 1

    base_query = News.query.filter(News.application_id == get_current_application_id()).order_by(News.created_time.desc())
    total = base_query.count()
    total_pages = max(1, (total + NEWS_PER_PAGE - 1) // NEWS_PER_PAGE)
    if page > total_pages:
        page = total_pages

    all_news = base_query.offset((page - 1) * NEWS_PER_PAGE).limit(NEWS_PER_PAGE).all()

    return render_template('news.html',
        current_user=current_user,
        all_news=all_news,
        page=page,
        total_pages=total_pages,
        total_news=total,
        pager_pages=_pager_range(page, total_pages),
    )

@views.route('/contacts', methods=['GET'])
def contacts():
    return render_template('contacts.html', 
        current_user=current_user
    )
    
@views.route('/create-report', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def create_report():
    if request.method == 'POST': 
        year =  parse_int(request.form.get('modal_add_year'))
        quarter =  parse_int(request.form.get('modal_add_quarter'))
        
        organization = current_user.organization
        
        has_report = Report.query.filter_by(
            org_id=organization.id, 
            year = year, 
            quarter=quarter,
            user_id = current_user.id).first()
        
        if not has_report:
            new_report = Report(
                org_id=organization.id,
                year=year,
                quarter=quarter,
                user_id = current_user.id
            )
            db.session.add(new_report)
            db.session.commit()
            new_version_report = Version_report(
                begin_time = current_utc_time(), 
                status = "Заполнение",
                report=new_report
            )
            db.session.add(new_version_report)
            db.session.commit() 

            sections = Sections.query.filter_by(id_version=new_version_report.id).all()
            if not sections:
                id = new_version_report.id
                is9010productFuel = DirProduct.query.filter_by(CodeProduct='9010', IsFuel = True, DateEnd = None).first()
                is9010productHeat = DirProduct.query.filter_by(CodeProduct='9010', IsHeat = True, DateEnd = None).first()
                is9010productElectro = DirProduct.query.filter_by(CodeProduct='9010', IsElectro = True, DateEnd = None).first()
                is9001productFuel = DirProduct.query.filter_by(CodeProduct='9001', IsFuel = True, DateEnd = None).first()
                is9001productHeat = DirProduct.query.filter_by(CodeProduct='9001', IsHeat = True, DateEnd = None).first()
                is9001productElectro = DirProduct.query.filter_by(CodeProduct='9001', IsElectro = True, DateEnd = None).first()
                
                sections_data = [
                    (is9010productFuel.id, is9010productFuel.CodeProduct, 1),
                    (is9001productFuel.id, is9001productFuel.CodeProduct, 1),
                    
                    (is9010productElectro.id, is9010productElectro.CodeProduct, 2),
                    (is9001productElectro.id, is9001productElectro.CodeProduct, 2),
                    
                    (is9010productHeat.id, is9010productHeat.CodeProduct, 3),
                    (is9001productHeat.id, is9001productHeat.CodeProduct, 3),
                
                ]
                for data in sections_data:
                    section = Sections(
                        id_version=id,
                        id_product=data[0],
                        code_product=data[1],
                        section_number=data[2],
                        produced=Decimal('0.00'),
                        Consumed_Quota=Decimal('0.00'),
                        Consumed_Fact=Decimal('0.00'),
                        Consumed_Total_Quota=Decimal('0.00'),
                        Consumed_Total_Fact=Decimal('0.00'),
                        total_differents=Decimal('0.00'),
                        Oked='',
                        note=''
                    )
                    db.session.add(section)
                db.session.commit()
            flash(f'Отчет {year}/{quarter} успешно создан', 'success')
        else:
            flash(f'Отчет {year} года {quarter} квартала уже существует', 'error')
    return redirect(url_for('views.report_area'))

@views.route('/change-period-report', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def change_period_report():
    if request.method == 'POST':
        id = int(request.form.get('modal_change_report_id'))
        year = request.form.get('modal_change_report_year')
        quarter = request.form.get('modal_change_report_quarter')  
         
        current_report = Report.query.filter_by(id=id).first()
        versions = Version_report.query.filter_by(report_id=id).all()

        if current_report:
            existing_report = Report.query.filter_by(
                user_id=current_user.id,
                year=year,
                quarter=quarter
            ).first()

            sent_version_exists = any(version.status == 'Отправлен' for version in versions)
            if sent_version_exists:
                flash('После отправки изменение отчета недоступно', 'error')
                return redirect(url_for('views.report_area'))
            
            confirmed_version_exists = any(version.status == 'Одобрен' for version in versions)
            if confirmed_version_exists:
                flash('Одобренные отчеты не подлежат редактированию', 'error')
                return redirect(url_for('views.report_area'))
            
            if existing_report and existing_report.id != id:
                flash('Отчет с таким годом и кварталом уже существует', 'error')
                return redirect(url_for('views.report_area'))

            current_report.year = year
            current_report.quarter = quarter
            db.session.commit()
            flash('Параметры обновлены', 'success')
        else:
            flash('Отчет не найден', 'error')

        return redirect(url_for('views.report_area'))
  
@views.route('/copy-report', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def copy_report():
    if request.method == 'POST':
        try:
            copy_report_id = parse_int(request.form.get('modal_copy_report_id'))
            new_year = parse_int(request.form.get('modal_copy_report_year'))
            new_quarter = parse_int(request.form.get('modal_copy_report_quarter'))
            
            if not all([copy_report_id, new_year, new_quarter]):
                flash('Не все данные заполнены', 'error')
                return redirect(url_for('views.report_area'))

            original_report = Report.query.get(copy_report_id)
            if not original_report:
                flash('Исходный отчет не найден', 'error')
                return redirect(url_for('views.report_area'))
            
            existing_report = Report.query.filter_by(
                org_id=current_user.organization.id,
                year=new_year,
                quarter=new_quarter,
                user_id=current_user.id
            ).first()
            
            if existing_report:
                flash(f'Отчет {new_year} года {new_quarter} квартала уже существует', 'error')
                return redirect(url_for('views.report_area'))
            
            original_version = Version_report.query.filter_by(
                report_id=copy_report_id
            ).order_by(Version_report.begin_time.desc()).first()
            
            if not original_version:
                flash('Версия исходного отчета не найдена', 'error')
                return redirect(url_for('views.report_area'))
            
            new_report = Report(
                org_id=current_user.organization.id,
                year=new_year,
                quarter=new_quarter,
                user_id=current_user.id
            )
            db.session.add(new_report)
            db.session.flush()
            
            new_version = Version_report(
                begin_time=current_utc_time(),
                status="Заполнение",
                report_id=new_report.id
            )
            db.session.add(new_version)
            db.session.flush()
            
            specific_codes = ['9001', '9010', '9100']
            
            original_sections = Sections.query.filter_by(
                id_version=original_version.id
            ).filter(
                ~Sections.code_product.in_(specific_codes)
            ).order_by(Sections.id.asc()).all()
            
            copied_count = 0
            skipped_count = 0
            
            for section in original_sections:
                if not section.product:
                    skipped_count += 1
                    continue
                
                current_product = DirProduct.query.filter_by(
                    CodeProduct=section.product.CodeProduct
                ).first()
                
                if not current_product:
                    skipped_count += 1
                    continue
                
                if current_product.DateEnd is not None:
                    current_product = DirProduct.query.filter_by(
                        CodeProduct=section.product.CodeProduct,
                        DateEnd=None
                    ).first()
                    
                    if not current_product:
                        skipped_count += 1
                        continue
                
                new_section = Sections(
                    id_version=new_version.id,
                    id_product=current_product.id,
                    code_product=current_product.CodeProduct,
                    section_number=section.section_number,
                    Oked=section.Oked,
                    produced=section.produced,
                    Consumed_Quota=section.Consumed_Quota,
                    Consumed_Fact=section.Consumed_Fact,
                    Consumed_Total_Quota=section.Consumed_Total_Quota,
                    Consumed_Total_Fact=section.Consumed_Total_Fact,
                    total_differents=section.total_differents,
                    note=section.note
                )
                db.session.add(new_section)
                copied_count += 1
            
            is9010productFuel = DirProduct.query.filter_by(CodeProduct='9010', IsFuel=True, DateEnd=None).first()
            is9010productHeat = DirProduct.query.filter_by(CodeProduct='9010', IsHeat=True, DateEnd=None).first()
            is9010productElectro = DirProduct.query.filter_by(CodeProduct='9010', IsElectro=True, DateEnd=None).first()
            is9001productFuel = DirProduct.query.filter_by(CodeProduct='9001', IsFuel=True, DateEnd=None).first()
            is9001productHeat = DirProduct.query.filter_by(CodeProduct='9001', IsHeat=True, DateEnd=None).first()
            is9001productElectro = DirProduct.query.filter_by(CodeProduct='9001', IsElectro=True, DateEnd=None).first()
            
            sections_data = [
                (is9010productFuel.id, is9010productFuel.CodeProduct, 1),
                (is9001productFuel.id, is9001productFuel.CodeProduct, 1),
                (is9010productElectro.id, is9010productElectro.CodeProduct, 2),
                (is9001productElectro.id, is9001productElectro.CodeProduct, 2),
                (is9010productHeat.id, is9010productHeat.CodeProduct, 3),
                (is9001productHeat.id, is9001productHeat.CodeProduct, 3),
            ]
            
            for data in sections_data:
                section = Sections(
                    id_version=new_version.id,
                    id_product=data[0],
                    code_product=data[1],
                    section_number=data[2],
                    produced=Decimal('0.00'),
                    Consumed_Quota=Decimal('0.00'),
                    Consumed_Fact=Decimal('0.00'),
                    Consumed_Total_Quota=Decimal('0.00'),
                    Consumed_Total_Fact=Decimal('0.00'),
                    total_differents=Decimal('0.00'),
                    Oked='',
                    note=''
                )
                db.session.add(section)
            
            db.session.commit()
            
            for section_number in [1, 2, 3]:
                update_aggregated_sections(new_version.id, section_number)
            
            message = f'Отчет успешно скопирован'
            if skipped_count > 0:
                message += f', пропущено продуктов: {skipped_count}'
            
            flash(message, 'success')
            
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f'Ошибка при копировании отчета: {str(e)}')
            flash(f'Ошибка при копировании: {str(e)}', 'error')
            
        return redirect(url_for('views.report_area'))

@views.route('/delete-report/<report_id>', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def delete_report(report_id):
    if request.method == 'POST':
        try:
            current_report = Report.query.filter_by(id=report_id).first()
            if not current_report:
                flash('Отчет не найден', 'error')
                return redirect(url_for('views.report_area'))
            
            versions = Version_report.query.filter_by(report_id=report_id).all()
            tickets = Ticket.query.filter_by(version_report_id=report_id).all()
            
            sent_version_exists = any(version.status == 'Отправлен' for version in versions)
            if sent_version_exists:
                flash('Отправленный отчет не подлежит удалению', 'error')
                return redirect(url_for('views.report_area'))
            
            confirmed_version_exists = any(version.status == 'Одобрен' for version in versions)
            if confirmed_version_exists:
                flash('Данный отчет не подлежит удалению', 'error')
                return redirect(url_for('views.report_area'))
            
            for ticket in tickets:
                db.session.delete(ticket)
            
            for version in versions:
                sections = Sections.query.filter_by(id_version=version.id).all()
                for section in sections:
                    db.session.delete(section)
                db.session.delete(version)
            
            db.session.delete(current_report)
            db.session.commit()
            flash('Отчет удален', 'success')
            
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f'Ошибка при удалении отчета {report_id}: {str(e)}', exc_info=True)
            flash('Произошла ошибка при удалении отчета', 'error')
        
        return redirect(url_for('views.report_area'))


@views.route('/add-section', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def add_section():
    if request.method == 'POST':
        try:
            data = {
                'current_version_id': request.form.get('current_version'),
                'add_id_product': request.form.get('add_id_product'),
                'oked': request.form.get('oked_add'),
                'produced': to_decimal(request.form.get('produced_add')),
                'Consumed_Quota': to_decimal(request.form.get('Consumed_Quota_add')),
                'Consumed_Fact': to_decimal(request.form.get('Consumed_Fact_add')),
                'Consumed_Total_Quota': to_decimal(request.form.get('Consumed_Total_Quota_add')),
                'Consumed_Total_Fact': to_decimal(request.form.get('Consumed_Total_Fact_add')),
                'note': request.form.get('note_add'),
                'section_number': request.form.get('section_number')
            }
            
            current_product = DirProduct.query.filter_by(id=data['add_id_product']).first()
            if not current_product:
                flash('Продукт не найден в справочнике', 'error')
                return redirect(request.referrer)
            
            current_version = Version_report.query.filter_by(id=data['current_version_id']).first()
            if not check_version_editable(current_version):
                return redirect(request.referrer)
            
            product_unit = DirUnit.query.filter_by(IdUnit=current_product.IdUnit).first()
            
            existing = Sections.query.filter_by(
                id_version=data['current_version_id'],
                section_number=data['section_number'],
                id_product=current_product.id
            ).first()
            
            if existing and not data['note']:
                flash('«Примечание» обязательно для заполнения, так как такая продукция уже есть', 'error')
                return redirect(request.referrer)
            
            new_section = create_section(data, current_product.id, current_product.CodeProduct)
            db.session.add(new_section)
            db.session.commit()
            
            if current_product.CodeProduct == "7000":
                new_section.total_differents = new_section.Consumed_Total_Fact - new_section.Consumed_Total_Quota
            else:
                process_section_calculations(new_section, product_unit)
            
            db.session.commit()
            
            update_aggregated_sections(data['current_version_id'], data['section_number'])
            update_version_status(current_version)
            
            flash('Продукция была добавлена', 'success')
            
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(
                f'Ошибка при добавлении секции. Version: {data.get("current_version_id")}, '
                f'Product: {data.get("add_id_product")}, Error: {str(e)}',
                exc_info=True
            )
            flash('Произошла ошибка при добавлении продукции', 'error')
        
        return redirect(request.referrer)


@views.route('/change-section', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def change_section():
    if request.method == 'POST':
        try:
            id_version = request.form.get('current_version')
            id_section = request.form.get('id')
            
            current_version = Version_report.query.filter_by(id=id_version).first()
            if not check_version_editable(current_version):
                return redirect_back(current_version)
            
            current_section = Sections.query.filter_by(id=id_section).first()
            if not current_section:
                flash('Ошибка при обновлении', 'error')
                return redirect_back(current_version)
            
            current_product = DirProduct.query.filter_by(id=current_section.id_product).first()
            product_unit = DirUnit.query.filter_by(IdUnit=current_product.IdUnit).first() if current_product else None
            
            update_section_fields(current_section, request.form, product_unit)
            
            update_aggregated_sections(id_version, current_section.section_number)
            update_version_status(current_version)
            
            db.session.commit()
            flash('Параметры обновлены', 'success')
            
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(
                f'Ошибка при обновлении секции. Section: {id_section}, '
                f'Version: {id_version}, Error: {str(e)}',
                exc_info=True
            )
            flash('Произошла ошибка при обновлении параметров', 'error')
        
        return redirect_back(current_version, current_section.section_number if current_section else None)


@views.route('/remove_section/<id>', methods=['POST'])
@login_required 
@session_required
@ajax_aware
def remove_section(id):
    if request.method == 'POST':
        try:
            delete_section = Sections.query.filter_by(id=id).first()
            if not delete_section:
                flash('Ошибка при удалении', 'error')
                return redirect(request.referrer)
            
            current_version = Version_report.query.filter_by(id=delete_section.id_version).first()
            if not check_version_editable(current_version):
                return redirect(request.referrer)
            
            subtract_from_aggregated_sections(delete_section)
            
            db.session.delete(delete_section)
            db.session.commit()
            
            update_version_status(current_version)
            flash('Продукция была удалена', 'success')
            
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(
                f'Ошибка при удалении секции. Section: {id}, '
                f'Version: {delete_section.id_version if delete_section else "Unknown"}, '
                f'Error: {str(e)}',
                exc_info=True
            )
            flash('Произошла ошибка при удалении продукции', 'error')
        
        return redirect_back(current_version, delete_section.section_number if delete_section else None)

@views.route('/control-version/<id>', methods=['POST'])
@login_required 
@session_required
def control_version(id):
    if request.method == 'POST':
        return control_func(id)

@views.route('/agreed-version/<id>', methods=['POST'])
@login_required 
@session_required
def agreed_version(id):
    if request.method == 'POST':
        current_version = Version_report.query.filter_by(id=id).first()
        if current_version.status == 'Контроль пройден':     
            current_version.status = 'Согласовано'
            db.session.commit()
            flash('Отчет согласован.', 'successful')
        elif current_version.status == 'Согласовано': 
            flash('Отчет уже согласован.', 'succeful')
        else:
            flash('Необходимо пройти контроль', 'error')
        return redirect(request.referrer)

@views.route('/send-version/<id>', methods=['POST'])
@login_required 
@session_required
def sent_version(id):
    if request.method == 'POST':
        uploaded_file = request.files.get('certificate')
        current_version = Version_report.query.filter_by(id=id).first()
        if current_version is None:
            abort(404)
        # Отправить отчёт может только его владелец.
        if current_version.report is None or current_version.report.user_id != current_user.id:
            current_app.logger.warning(f'Send denied: user {current_user.id} tried to send version {current_version.id}')
            flash('Отправить можно только свой отчёт', 'error')
            return redirect(request.referrer or url_for('views.report_area'))

        if current_version.status == 'Отправлен':
            flash('Отчет уже отправлен', 'error')
            return redirect(request.referrer)

        if current_version.status != 'Согласовано':
            flash('Необходимо согласовать', 'error')
            return redirect(request.referrer)

        ALLOWED_EXTENSIONS = {'cer'}
        def allowed_file(filename):
            return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

        if not uploaded_file:
            flash('Файл сертификата обязателен', 'error')
            return redirect(request.referrer)

        if not allowed_file(uploaded_file.filename):
            flash('Неверный формат файла. Загрузите файл в формате .cer', 'error')
            return redirect(request.referrer)

        if not check_certificate_expiry(uploaded_file):
            flash('Срок действия сертификата истёк или файл некорректен', 'error')
            return redirect(request.referrer)

        current_version.status = 'Отправлен'
        current_version.hasNot = False
        # Дата отправки обновляется при каждой отправке: квитанция проверки
        # относится к последней отправке (см. report.current_review_ticket).
        # Каждая отправка записывается квитанцией SENT_NOTE с автором — так в
        # таблице квитанций видны все отправки, а не только последняя.
        from ..report import SENT_NOTE
        sent_at = current_utc_time()
        current_version.sent_time = sent_at
        db.session.add(Ticket(version_report_id=current_version.id, luck=False, note=SENT_NOTE,
                              begin_time=sent_at, user_id=current_user.id))
        db.session.commit()

        flash('Сертификат валидный, отчет отправлен на проверку.', 'successful')
        return redirect(request.referrer)

@views.route('/cancel-sent-version/<id>', methods=['POST'])
@login_required 
@session_required
def cancle_sent_version(id):
    from ..report import cancel_sending
    return cancel_sending(id)

STATUS_TABS = {'Отправлен': 'not_viewed', 'Есть замечания': 'remarks',
               'Одобрен': 'to_download', 'Готов к удалению': 'to_delete'}


def apply_review_decision(version, status_itog, note=None, replace_note=False):
    """Решение проверяющего по отчёту: записывается в квитанцию проверки
    (последнюю после отправки), меняет статус версии и уведомляет
    организацию сообщением и письмом. note — замечания проверяющего, они
    попадают в квитанцию и в уведомление; replace_note — текст формы
    заменяет текст квитанции, даже пустой. Возвращает False, если письмо
    отправить не удалось (сам статус при этом уже сохранён)."""
    from ..report import current_review_ticket, APPROVED_NOTE, ROLLBACK_NOTE
    report = version.report
    review_ticket = current_review_ticket(version, create=True)
    review_ticket.user_id = current_user.id
    if note or replace_note:
        review_ticket.note = note[:500] if note else None
    if status_itog == 'Одобрен':
        review_ticket.luck = True
        if not review_ticket.note or review_ticket.note == ROLLBACK_NOTE:
            review_ticket.note = APPROVED_NOTE
    else:
        review_ticket.luck = False
        if review_ticket.note == APPROVED_NOTE:
            review_ticket.note = None

    version.hasNot = False
    version.status = status_itog
    version.audit_time = current_utc_time()

    text = (f"Статус вашего отчета за {report.year} год {report.quarter} квартал был изменен "
            f"на «{status_itog}». Дополнительные сведения можно просмотреть в квитанции.")
    if note and status_itog != 'Одобрен':
        text += f" Замечания проверяющего: {note}"
    recipient = report.user
    if recipient is not None:
        db.session.add(Message(text=text, recipient_id=recipient.id))
    db.session.commit()

    if recipient is None or not recipient.email:
        return True
    try:
        send_email(text, recipient.email, 'notification')
    except Exception as e:
        current_app.logger.warning(f'Review decision email failed for version {version.id}: {e}')
        return False
    return True


@views.route('/review-decision', methods=['POST'])
@login_required
@session_required
def review_decision():
    """Форма «Решение по отчёту»: замечания и статус за одно действие.
    Без текста отчёт можно только одобрить; с текстом — вернуть с ошибками
    или отметить к удалению (текст уходит в квитанцию и организации)."""
    back = request.referrer or url_for('views.audit_area', status='not_viewed')
    if current_user.is_reader or not _can_review_reports(current_user):
        flash('У вас нет доступа к этому действию', 'error')
        return redirect(back)

    version = Version_report.query.filter_by(id=request.form.get('version_id')).first()
    if version is None:
        flash('Отчет не найден', 'error')
        return redirect(back)
    if version.status != 'Отправлен':
        flash('Решение по этому отчёту уже принято. Чтобы изменить его, сначала отмените решение в списке проверки', 'error')
        return redirect(back)

    status_itog = {'approve': 'Одобрен', 'remarks': 'Есть замечания',
                   'delete': 'Готов к удалению'}.get(request.form.get('decision'))
    if status_itog is None:
        flash('Неизвестное действие', 'error')
        return redirect(back)

    text = ' '.join((request.form.get('text') or '').split())
    if status_itog == 'Одобрен' and text:
        flash('Отчёт с замечаниями нельзя одобрить: очистите поле или выберите «Есть ошибки»', 'error')
        return redirect(back)
    if status_itog != 'Одобрен' and not text:
        flash('Опишите ошибки в отчёте — без них организация не поймёт, что исправить', 'error')
        return redirect(back)

    report = version.report
    try:
        email_ok = apply_review_decision(version, status_itog, text or None, replace_note=True)
    except Exception as e:
        db.session.rollback()
        flash(f'Не удалось сохранить решение: {e}', 'error')
        return redirect(back)

    org_name = report.organization.full_name if report.organization else 'организации'
    flash(f'Отчёт «{org_name}» за {report.year} год {report.quarter} квартал: «{status_itog}»', 'success')
    if not email_ok:
        flash('Решение сохранено, но письмо организации отправить не удалось', 'warning')
    # Назад в список проверки, из которого открыли отчёт (адрес с фильтрами
    # передаёт форма); принимается только локальный адрес списка.
    return_to = (request.form.get('return_to') or '').strip()
    if return_to.startswith('/audit-area/') and '//' not in return_to and '\\' not in return_to:
        return redirect(return_to)
    return redirect(url_for('views.audit_area', status='not_viewed', year=report.year, quarter=report.quarter))


@views.route('/change-category-report', methods=['POST'])
@login_required 
@session_required
def change_category_report():
    try:
        if current_user.is_reader:
            flash('У вас нет доступа к этому действию', 'error')
            return redirect(request.referrer)
        
        action = request.form.get('action')
        report_id = request.form.get('reportId')
        
        if not action or not report_id:
            flash('Недостаточно данных для выполнения операции', 'error')
            return redirect(request.referrer)
        
        try:
            current_version = Version_report.query.filter_by(report_id=report_id).first()
            if current_version is None:
                flash(f'Версия отчета с ID {report_id} не найдена', 'error')
                return redirect(request.referrer)
        except Exception as e:
            flash(f'Ошибка при поиске версии отчета: {str(e)}', 'error')
            return redirect(request.referrer)
        
        try:
            # Раньше тут был повторный поиск того же пользователя по email —
            # избыточно (он уже доступен через report.user) и после
            # разделения аккаунтов по приложениям неоднозначно, т.к. email
            # больше не уникален глобально.
            recipient_user = current_version.report.user
            if recipient_user is None:
                flash(f'Пользователь с email {current_version.report.user.email} не найден', 'error')
                return redirect(request.referrer or url_for('views.index'))
        except Exception as e:
            flash(f'Ошибка при поиске пользователя: {str(e)}', 'error')
            return redirect(request.referrer or url_for('views.index'))
        
        try:
            report = Report.query.filter_by(id=current_version.report_id).first()
            if report is None:
                flash(f'Отчет с ID {current_version.report_id} не найден', 'error')
                return redirect(request.referrer or url_for('views.index'))
        except Exception as e:
            flash(f'Ошибка при поиске отчета: {str(e)}', 'error')
            return redirect(request.referrer or url_for('views.index'))
        
        organization_name = report.organization.full_name if report and report.organization else "Неизвестная организация"
        
        if not current_version.hasNot and action != 'to_download':
            flash('Необходимо уточнить о каких ошибках идет речь', 'error')
            return redirect(url_for('views.audit_section', report_type='fuel', id=current_version.id, tickets_cont='true'))
        
        status_itog = None
        
        if action == 'not_viewed':
            status_itog = 'Отправлен'
        elif action == 'remarks':
            status_itog = 'Есть замечания'
        elif action == 'to_download':
            status_itog = 'Одобрен'
        elif action == 'to_delete':
            status_itog = 'Готов к удалению'
        else:
            flash('Неизвестное действие', 'error')
            return redirect(request.referrer or url_for('views.index'))

        try:
            email_ok = apply_review_decision(current_version, status_itog)
        except Exception as e:
            db.session.rollback()
            flash(f'Ошибка при обновлении статуса версии отчета: {str(e)}', 'error')
            return redirect(request.referrer or url_for('views.index'))
        if not email_ok:
            flash('Статус изменен, но возникла ошибка при отправке уведомления на email.', 'warning')
        
        flash(f'Статус отчета "{organization_name}" за {report.year} год {report.quarter} квартал был изменен на «{status_itog}»', 'success')
        return redirect(request.referrer or url_for('views.index'))
        
    except Exception as e:
        db.session.rollback()
        flash(f'Произошла ошибка: {str(e)}', 'error')
        return redirect(request.referrer or url_for('views.index'))
        
@views.route('/rollbackreport/<id>', methods=['POST'])
@login_required 
@session_required
def rollbackreport(id):
    if request.method == 'POST':        
        if current_user.is_reader:
            flash('У вас нет доступа к этому действию', 'error')
            return redirect(request.referrer)
        
        current_version = Version_report.query.filter_by(report_id=id).first()
        recipient_user = current_version.report.user
        if current_version:
            if current_version.status != 'Отправлен':
                if isinstance(current_version.audit_time, datetime):
                    audit_time = current_version.audit_time
                else:
                    audit_time = datetime.combine(current_version.audit_time, datetime.min.time())

                if audit_time + timedelta(days=92) <= current_utc_time():
                    flash('Прошло больше 3-ех месяцев, статус отчета изменить нельзя', 'error')
                else:
                    from ..report import current_review_ticket, APPROVED_NOTE
                    current_version.status = "Отправлен"
                    # Квитанция проверки остаётся той же: решение снимается,
                    # сообщение проверяющего (если было) сохраняется, и
                    # статус можно сразу выбрать заново без нового сообщения.
                    review_ticket = current_review_ticket(current_version)
                    if review_ticket is not None:
                        review_ticket.user_id = current_user.id
                        review_ticket.luck = False
                        if review_ticket.note == APPROVED_NOTE:
                            review_ticket.note = None
                    current_version.hasNot = bool(review_ticket is not None and review_ticket.note)

                    user_message = Message(
                        text = f"Статус отчета был изменен аудитором на «Отправлен».",
                        recipient_id = recipient_user.id
                    )
                    db.session.add(user_message)
                    db.session.commit()
                    flash('Статус отчёта был изменён на «Непросмотренный»', 'success')
                    referrer = request.referrer or ''
                    if 'report=' in referrer and '/audit-area/' in referrer:
                        rep = current_version.report
                        return redirect(url_for('views.audit_area', status='not_viewed', year=rep.year,
                                                quarter=rep.quarter, report=rep.id))
            else:
                flash('Статус отчёта уже установлен как «Непросмотренный»', 'error')
            return redirect(request.referrer)
        else:
            flash('Отчет не найден', 'error')
    return redirect(request.referrer)

@views.route('/send-comment', methods=['POST'])
@login_required 
@session_required
def send_comment():
    if request.method == 'POST':        
        if current_user.is_reader:
            flash('У вас нет доступа к этому действию', 'error')
            return redirect(request.referrer)
        
        version_id = request.form.get('version_id')
        text = request.form.get('text')

        if not text or text.strip() == '':
            flash("Необходимо ввести текст.", "error")
            return redirect(request.referrer)
        
        cleaned_text = ' '.join(text.split())
        current_version = Version_report.query.filter_by(id=version_id).first()
        current_report = current_version.report if current_version else None

        if current_version and current_version.hasNot:
            flash('Сообщение по этому отчёту уже отправлено. Смените статус отчёта, прежде чем писать снова', 'error')
            return redirect(request.referrer or url_for('views.audit_area', status='not_viewed'))

        if current_version:
            from ..report import current_review_ticket
            review_ticket = current_review_ticket(current_version, create=True)
            review_ticket.user_id = current_user.id
            review_ticket.note = cleaned_text[:500]
            review_ticket.luck = False
            current_version.hasNot = True
            db.session.commit()
            flash('Сообщение записано в квитанцию проверки. Теперь выберите статус отчёта', 'success')

            status_mapping = {
                'Отправлен': 'not_viewed',
                'Есть замечания': 'remarks',
                'Одобрен': 'to_download',
                'Готов к удалению': 'to_delete'
            }
            url_status = status_mapping.get(current_version.status, 'all_reports')

            # На странице проверки — только этот отчёт, чтобы сразу сменить статус.
            return redirect(url_for('views.audit_area',
                                status=url_status,
                                year=current_report.year,
                                quarter=current_report.quarter,
                                report=current_report.id))
        else:
            flash('Отчет не найден', 'error') 
            return redirect(request.referrer)

@views.route('/export-table', methods=['POST'])
@login_required 
@session_required
def export_table():
    version_id = int(request.form.get('version_id'))
    return generate_excel_report(version_id)

@views.route('/export-version/<id>', methods=['POST'])
@login_required 
@session_required
def export_version(id):
    return generate_excel_report(id)


@views.route('/print-version-tickets', methods=['POST'])
@login_required
@session_required
def print_version_tickets():
    """Квитанции отчёта в PDF — те же строки, что в таблице квитанций
    (website/ticket_pdf.py). Печатать может владелец отчёта и проверяющие."""
    back = request.referrer or url_for('views.report_area')
    version = Version_report.query.filter_by(id=request.form.get('version_id')).first()
    if version is None or version.report is None:
        flash('Отчёт не найден', 'error')
        return redirect(back)
    report = version.report
    if report.user_id != current_user.id and not _can_review_reports(current_user):
        flash('Нет доступа к квитанциям этого отчёта', 'error')
        return redirect(back)
    if not version.sent_time and not version.tickets:
        flash('Квитанции не найдены.', 'error')
        return redirect(back)

    from ..ticket_pdf import build_tickets_pdf
    pdf = build_tickets_pdf(version)
    okpo = (report.organization.okpo if report.organization else None) or report.id
    response = make_response(pdf)
    response.headers['Content-Type'] = 'application/pdf'
    response.headers['Content-Disposition'] = f'attachment; filename=kvitancii_{okpo}_{report.year}_{report.quarter}.pdf'
    return response


@views.route('/send-for-admin', methods=['POST'])
@login_required 
@session_required
def send_for_admin():
    if request.method == 'POST':
        question_type = request.form.get('askquestion_type')
        problem_description = request.form.get('problem_description', '')
        organization_name = request.form.get('organization_name', '')
        organization_okpo = request.form.get('organization_okpo', '')
        organization_ynp = request.form.get('organization_ynp', '')
        organization_region = request.form.get('organization_region', '')
        
        new_organization_name = request.form.get('new_organization_name', '')
        new_organization_okpo = request.form.get('new_organization_okpo', '')
        new_organization_ynp = request.form.get('new_organization_ynp', '')
        new_organization_region = request.form.get('new_organization_region', '')

        if not question_type:
            flash('Выберите тип вопроса', 'error')
            return redirect(url_for('views.beginPage'))

        # Организация теперь выбирается и обновляется по УНП из ЕГР
        # (регистрация и профиль → «Организация»), заявки администратору
        # на добавление или изменение организации больше не принимаются.
        if question_type in ('organization-none', 'organization-edit'):
            flash('Данные организации загружаются из ЕГР по УНП: обновите их в профиле, раздел «Организация»', 'error')
            return redirect(url_for('views.profile_org') if current_user.organization_id else url_for('views.beginPage'))
        
        if question_type == 'organization-none':
            if not organization_name or not organization_okpo or not organization_ynp or not organization_region:
                flash('Заполните все поля (название, УНП, ОКПО, регион)', 'error')
                return redirect(url_for('views.beginPage'))
            
            is_valid_okpo, okpo_error = validate_okpo(organization_okpo)
            if not is_valid_okpo:
                flash(okpo_error, 'error')
                return redirect(url_for('views.beginPage'))
            
            is_valid_ynp, ynp_error = validate_ynp(organization_ynp)
            if not is_valid_ynp:
                flash(ynp_error, 'error')
                return redirect(url_for('views.beginPage'))
            
            create_new_organization(
                organization_name, 
                organization_okpo, 
                organization_ynp, 
                organization_region, 
                current_user
            )
            
            flash('Ваш запрос на добавление организации отправлен.', 'success')
            
        elif question_type == 'organization-edit':
            # Редактируется только организация, уже привязанная к профилю —
            # поиск и выбор организации из списка больше не нужен.
            organization = current_user.organization
            if not organization:
                flash('У вас не привязана организация для редактирования', 'error')
                return redirect(url_for('views.beginPage'))

            current_quarter, current_year = get_current_quarter()
            
            has_approved_reports = Report.query.join(Version_report).filter(
                Report.org_id == organization.id,
                Report.year == current_year,
                Report.quarter == current_quarter,
                Version_report.status.in_(["Отправлен", "Одобрен", "Есть замечания", "Готов к удалению"])
            ).first()
            
            if has_approved_reports:
                flash('Нельзя изменить данные организации, так как есть отправленные отчеты за текущий квартал', 'error')
                return redirect(url_for('views.beginPage'))
            
            has_changes = False
            
            if new_organization_okpo and new_organization_okpo != organization.okpo:
                is_valid, error_msg = validate_okpo(new_organization_okpo)
                if not is_valid:
                    flash(error_msg, 'error')
                    return redirect(url_for('views.beginPage'))
                
                existing_org = Organization.query.filter_by(okpo=new_organization_okpo).first()
                if existing_org and existing_org.id != organization.id:
                    flash('Организация с таким ОКПО уже существует', 'error')
                    return redirect(url_for('views.beginPage'))
                has_changes = True
                
            if new_organization_ynp and new_organization_ynp != organization.ynp:
                is_valid, error_msg = validate_ynp(new_organization_ynp)
                if not is_valid:
                    flash(error_msg, 'error')
                    return redirect(url_for('views.beginPage'))
                has_changes = True
            
            if new_organization_name and new_organization_name != organization.full_name:
                has_changes = True
            
            if new_organization_region and str(new_organization_region) != str(organization.region_id):
                region = Region.query.get(new_organization_region)
                if not region:
                    flash('Выбранный регион не найден', 'error')
                    return redirect(url_for('views.beginPage'))
                has_changes = True
            
            if not has_changes:
                flash('Не обнаружено изменений в данных организации', 'error')
                return redirect(url_for('views.beginPage'))
            
            # new_message = Message(
            #     text=f"Ваше сообщение на редактирование организации было отправлено.",
            #     recipient_id=current_user.id,
            #     create_time=current_utc_time()
            # )
            # db.session.add(new_message)
            # db.session.commit()
            
            update_organization_data_with_delay(
                organization_id=organization.id,
                new_name=new_organization_name if new_organization_name else None,
                new_okpo=new_organization_okpo if new_organization_okpo else None,
                new_ynp=new_organization_ynp if new_organization_ynp else None,
                new_region_id=new_organization_region if new_organization_region else None,
                user_id=current_user.id,
                delay_seconds=10
            )
            
            flash('Ваш запрос на редактирование организации отправлен.', 'success')
            
        elif question_type == 'other':
            if not problem_description:
                flash('Опишите ваш вопрос', 'error')
                return redirect(url_for('views.beginPage'))
            
            new_message = Message(
                sender_id=current_user.id,
                text=problem_description,
                to_admin=True,
                create_time=current_utc_time()
            )
            db.session.add(new_message)
            db.session.commit()
            
            new_message = Message(
                text=f"Ваше сообщение «{problem_description}» было отправлено.",
                recipient_id=current_user.id,
                create_time=current_utc_time()
            )
            db.session.add(new_message)
            db.session.commit()
            
            flash('Сообщение отправлено администратору', 'success')
            
        else:
            flash('Неверный тип вопроса', 'error')
            return redirect(url_for('views.beginPage'))
        
    return redirect(url_for('views.profile'))

@views.route('/load-respondent-stats', methods=['POST'])
@login_required 
@session_required
def load_org_stat():
    year_filter = request.form.get('modal_add_year')
    quarter_filter = request.form.get('modal_add_quarter')

    if not year_filter or not quarter_filter:
        flash('Не указан год или квартал', 'error')
        return redirect(request.referrer)

    if not (current_user.is_admin or current_user.is_region_auditor):
        flash('У вас нет доступа к отчетам', 'error')
        return redirect(request.referrer)

    allowed_statuses = ["Отправлен", "Одобрен", "Есть замечания", "Готов к удалению"]
    file_data = get_organizations_with_reports_excel_xlsx(
        int(year_filter), int(quarter_filter), allowed_statuses
    )

    if not file_data:
        flash('Нет организаций с отправленными отчётами за выбранный период', 'error')
        return redirect(request.referrer)

    response = make_response(file_data)
    response.headers['Content-Type'] = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    response.headers['Content-Disposition'] = f'attachment; filename=orgs_{year_filter}_{quarter_filter}.xlsx'
    return response