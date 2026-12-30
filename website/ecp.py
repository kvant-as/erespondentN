"""Проверка сертификата ЭЦП (.cer) перед отправкой отчёта: срок действия,
ФИО отправителя и УНП организации. Правила те же, что в enPlans
(website/ecp.py). Сам файл не сохраняется.

Чего эта проверка НЕ доказывает: файл .cer — открытая часть сертификата,
поэтому он не подтверждает, что у человека есть закрытый ключ, а подпись
удостоверяющего центра (СТБ 34.101.45) здесь не проверяется — библиотека
cryptography этот алгоритм не поддерживает. Для этого нужен плагин
криптопровайдера.
"""
import logging
import re
from datetime import datetime, timezone

from cryptography import x509
from cryptography.x509.oid import NameOID

logger = logging.getLogger(__name__)

MAX_CERTIFICATE_SIZE = 64 * 1024

# Ветка OID Республики Беларусь — там лежат УНП и другие данные владельца.
BY_OID_PREFIX = '1.2.112.'
_UNP_RE = re.compile(r'(?<!\d)\d{9}(?!\d)')
_PATRONYMIC_RE = re.compile(r'(ВИЧ|ЬИЧ|МИЧ|ВНА|ЧНА|ШНА|ОГЛЫ|КЫЗЫ)$')


class CertificateError(Exception):
    """Сертификат не прошёл проверку; текст показывается пользователю."""


# ------------------------------------------------------ чтение сертификата

def _naive_utc(dt):
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _der_strings(data, oid=None):
    """Пары (oid, текст) из произвольного DER. УНП в сертификате может
    лежать и в расширении с собственным OID, которое библиотека не
    разбирает, поэтому обходим структуру сами."""
    found, pos = [], 0
    while pos + 2 <= len(data):
        tag, length = data[pos], data[pos + 1]
        pos += 2
        if length & 0x80:
            size = length & 0x7F
            if not size or size > 4 or pos + size > len(data):
                break
            length = int.from_bytes(data[pos:pos + size], 'big')
            pos += size
        if pos + length > len(data):
            break
        value = data[pos:pos + length]
        pos += length
        if tag == 0x06:
            oid = _decode_oid(value)
        elif tag & 0x20 or tag == 0x04:
            found += _der_strings(value, oid)
        elif tag in (0x0C, 0x12, 0x13, 0x14, 0x16, 0x1A, 0x1E):
            encoding = 'utf-16-be' if tag == 0x1E else 'utf-8'
            found.append((oid, value.decode(encoding, 'ignore')))
    return found


def _decode_oid(data):
    numbers, value = [], 0
    for byte in data:
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            numbers.append(value)
            value = 0
    if not numbers:
        return None
    first = min(numbers[0] // 40, 2)
    return '.'.join(map(str, [first, numbers[0] - first * 40] + numbers[1:]))


def _find_unps(cert):
    """УНП владельца: девятизначные числа из полей субъекта и из
    расширений с белорусскими OID. Издателя не смотрим — там УНП самого
    удостоверяющего центра."""
    texts = [str(a.value) for a in cert.subject]
    try:
        for ext in cert.extensions:
            texts += [text for oid, text in _der_strings(ext.value.public_bytes(), ext.oid.dotted_string)
                      if (oid or '').startswith(BY_OID_PREFIX)]
    except Exception as exc:
        logger.warning('ЭЦП: расширения сертификата не разобраны: %s', type(exc).__name__)
    return set(_UNP_RE.findall('\n'.join(texts)))


def read_certificate(file_storage):
    """Данные сертификата из загруженного файла или CertificateError."""
    raw = file_storage.read(MAX_CERTIFICATE_SIZE + 1)
    if not raw:
        raise CertificateError('Файл сертификата пуст.')
    if len(raw) > MAX_CERTIFICATE_SIZE:
        raise CertificateError('Файл слишком большой для сертификата. Выберите файл .cer.')

    try:
        if b'-----BEGIN CERTIFICATE-----' in raw:
            cert = x509.load_pem_x509_certificate(raw)
        else:
            cert = x509.load_der_x509_certificate(raw)

        def attr(oid):
            values = cert.subject.get_attributes_for_oid(oid)
            return str(values[0].value).strip() if values else ''

        return {
            'valid_from': _naive_utc(cert.not_valid_before_utc),
            'valid_to': _naive_utc(cert.not_valid_after_utc),
            'self_signed': cert.issuer == cert.subject,
            'common_name': attr(NameOID.COMMON_NAME),
            'surname': attr(NameOID.SURNAME),
            'given_name': attr(NameOID.GIVEN_NAME),
            'unps': _find_unps(cert),
        }
    except Exception as exc:
        logger.info('ЭЦП: файл не разобран: %s', type(exc).__name__)
        raise CertificateError(
            'Не удалось разобрать файл — убедитесь, что это корректный файл сертификата (.cer).') from exc


# ---------------------------------------------------------------- сверка

def _words(text):
    return re.findall(r'[^\W\d_]+(?:-[^\W\d_]+)*', (text or '').upper().replace('Ё', 'Е'))


def _match_name(info, last_name, first_name, patronymic_name):
    """True — ФИО совпало, False — в сертификате другой человек, None —
    ФИО в сертификате нет (например, указано только название организации)."""
    last, first, patronymic = _words(last_name), _words(first_name), _words(patronymic_name)

    if info['surname']:
        if _words(info['surname']) != last:
            return False
        # Имя и отчество обычно лежат вместе в одном поле; если его нет —
        # берём из общего имени, а если и там пусто, хватает фамилии.
        given = _words(info['given_name']) or [w for w in _words(info['common_name']) if w not in last]
        if not given or (not info['given_name'] and not _looks_like_person(info['common_name'])):
            return True
    else:
        given = _words(info['common_name'])
        if not all(w in given for w in last) or not last:
            return False if _looks_like_person(info['common_name']) else None
        if not _looks_like_person(info['common_name']) and not all(w in given for w in first):
            # Фамилия встретилась в названии организации.
            return None

    if not first or not all(w in given for w in first):
        return False
    other_patronymic = [w for w in given if _PATRONYMIC_RE.search(w) and w not in last + first]
    return not (patronymic and other_patronymic and patronymic[-1] not in other_patronymic)


def _looks_like_person(common_name):
    words = _words(common_name)
    return 3 <= len(words) <= 4 and '"' not in common_name and bool(_PATRONYMIC_RE.search(words[-1]))


def _match_unp(info, organization):
    """True / False / None (сверить не с чем)."""
    unp = re.sub(r'\D', '', (organization.ynp if organization else None) or '')
    if len(unp) != 9 or not info['unps']:
        return None
    return unp in info['unps']


def check_certificate(file_storage, *, last_name, first_name, patronymic_name, organization):
    """Возвращает владельца и срок сертификата либо бросает CertificateError."""
    info = read_certificate(file_storage)

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if now < info['valid_from']:
        raise CertificateError('Срок действия сертификата ещё не наступил.')
    if now > info['valid_to']:
        raise CertificateError(f"Срок действия сертификата истёк {info['valid_to']:%d.%m.%Y}.")
    if info['self_signed']:
        raise CertificateError('Это самоподписанный или корневой сертификат. '
                               'Нужен личный сертификат, выданный удостоверяющим центром.')

    unp_matched = _match_unp(info, organization)
    if unp_matched is False:
        raise CertificateError('УНП в сертификате не совпадает с УНП вашей организации.')
    name_matched = _match_name(info, last_name, first_name, patronymic_name)
    if name_matched is False:
        raise CertificateError('ФИО в сертификате не совпадает с вашими данными.')
    if not unp_matched and not name_matched:
        raise CertificateError('Не удалось сверить сертификат: в нём не найдены ни ваши ФИО, '
                               'ни УНП вашей организации.')

    owner = ' '.join(p for p in (info['surname'], info['given_name']) if p) or info['common_name']
    return {'owner': owner, 'valid_to': info['valid_to'].strftime('%d.%m.%Y')}
