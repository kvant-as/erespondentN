"""Модели erespondentN: отчёты, версии, разделы, квитанции, сообщения,
справочник продукции. Общие модели (пользователи, организации, справочники)
лежат в common_models и реэкспортируются отсюда, чтобы код приложения брал всё
из website.models."""
from sqlalchemy import Numeric
from sqlalchemy.orm import relationship, backref

from common_models import (
    db, current_utc_time,
    User, Organization, Region, Ministry, DirUnit, News,
)


class Message(db.Model):
    __tablename__ = 'message'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True)
    create_time = db.Column(db.DateTime, default=current_utc_time)
    sender_id = db.Column(db.Integer, db.ForeignKey('core.user.id'), nullable=True)
    recipient_id = db.Column(db.Integer, db.ForeignKey('core.user.id'), nullable=True)
    to_admin = db.Column(db.Boolean, default=False)
    is_read = db.Column(db.Boolean, default=False)
    read_time = db.Column(db.DateTime, nullable=True)
    text = db.Column(db.String(500))
    sender = db.relationship('User', foreign_keys=[sender_id], backref=backref('sent_messages', lazy=True, cascade="all, delete-orphan"))
    recipient = db.relationship('User', foreign_keys=[recipient_id], backref=backref('received_messages', lazy=True, cascade="all, delete-orphan"))

class Report(db.Model):
    __tablename__ = 'report'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True)
    org_id = db.Column(db.Integer, db.ForeignKey('core.organization.id'))  
    year = db.Column(db.Integer)
    quarter = db.Column(db.Integer)
    user_id = db.Column(db.Integer, db.ForeignKey('core.user.id'))  
    versions = db.relationship('Version_report', backref='report', cascade="all, delete-orphan")
    # Связи с общими моделями объявлены здесь: в common_models у User и
    # Organization нет ссылок на таблицы приложений (user.reports, organization.reports).
    user = db.relationship('User', backref=backref('reports', lazy=True, cascade="all, delete-orphan"))
    organization = db.relationship('Organization', backref=backref('reports', lazy=True))

class Version_report(db.Model):
    __tablename__ = 'version_report'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True)
    begin_time = db.Column(db.DateTime, default=current_utc_time)
    change_time = db.Column(db.DateTime)
    sent_time = db.Column(db.DateTime)
    audit_time = db.Column(db.DateTime)
    status = db.Column(db.String(20))
    hasNot = db.Column(db.Boolean, default=False)
    report_id = db.Column(db.Integer, db.ForeignKey('eresp.report.id'))
    sections = db.relationship('Sections', backref='version_report', lazy=True, cascade="all, delete-orphan")
    tickets = db.relationship('Ticket', back_populates='version_report', lazy=True, cascade="all, delete-orphan")

class Ticket(db.Model):
    __tablename__ = 'ticket'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True)
    begin_time = db.Column(db.DateTime, default=current_utc_time)
    luck = db.Column(db.Boolean, default=False)
    note = db.Column(db.String(500))
    version_report_id = db.Column(db.Integer, db.ForeignKey('eresp.version_report.id'))
    version_report = db.relationship("Version_report", back_populates="tickets")
    user_id = db.Column(db.Integer, db.ForeignKey('core.user.id', ondelete='SET NULL'), nullable=True, index=True)
    user = db.relationship('User', foreign_keys=[user_id], passive_deletes=True)

class DirProduct(db.Model):
    __tablename__ = 'DirProduct'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True)
    CodeProduct = db.Column(db.String(400))
    NameProduct = db.Column(db.String(400))
    IsFuel = db.Column(db.Boolean)
    IsHeat = db.Column(db.Boolean) 
    IsElectro = db.Column(db.Boolean)
    IdUnit = db.Column(db.Integer, db.ForeignKey('core.DirUnit.IdUnit'))
    DateStart = db.Column(db.DateTime)
    DateEnd = db.Column(db.DateTime)
    unit = relationship("DirUnit", foreign_keys=[IdUnit], backref="products")

    def __repr__(self):
        return str(self.NameProduct)

class Sections(db.Model):
    __tablename__ = 'sections'
    __table_args__ = {'schema': 'eresp'}
    id = db.Column(db.Integer, primary_key=True) 
    id_version = db.Column(db.Integer, db.ForeignKey('eresp.version_report.id'))
    id_product = db.Column(db.Integer, db.ForeignKey('eresp.DirProduct.id'))
    code_product = db.Column(db.String)
    section_number = db.Column(db.Integer)
    Oked = db.Column(db.String(20))
    produced = db.Column(Numeric(scale=2))
    Consumed_Quota = db.Column(Numeric(scale=2))
    Consumed_Fact = db.Column(Numeric(scale=2))
    Consumed_Total_Quota = db.Column(Numeric(scale=2))
    Consumed_Total_Fact = db.Column(Numeric(scale=2))
    total_differents = db.Column(Numeric(scale=2))
    note = db.Column(db.String(200))

    sort_order = db.Column(db.Integer, nullable=True)
    product = relationship("DirProduct", foreign_keys=[id_product], backref="sections")


__all__ = [
    'User', 'Organization', 'Region', 'Ministry',
    'Message', 'Report', 'Version_report', 'Ticket',
    'DirUnit', 'DirProduct', 'Sections', 'News',
]
