"""baseline eresp

Revision ID: eresp_0001
Revises: 
Create Date: 2026-12-17 15:47:51.445099

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'eresp_0001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('DirProduct',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('CodeProduct', sa.String(length=400), nullable=True),
    sa.Column('NameProduct', sa.String(length=400), nullable=True),
    sa.Column('IsFuel', sa.Boolean(), nullable=True),
    sa.Column('IsHeat', sa.Boolean(), nullable=True),
    sa.Column('IsElectro', sa.Boolean(), nullable=True),
    sa.Column('IdUnit', sa.Integer(), nullable=True),
    sa.Column('DateStart', sa.DateTime(), nullable=True),
    sa.Column('DateEnd', sa.DateTime(), nullable=True),
    sa.ForeignKeyConstraint(['IdUnit'], ['core.DirUnit.IdUnit'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_table('message',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('create_time', sa.DateTime(), nullable=True),
    sa.Column('sender_id', sa.Integer(), nullable=True),
    sa.Column('recipient_id', sa.Integer(), nullable=True),
    sa.Column('to_admin', sa.Boolean(), nullable=True),
    sa.Column('is_read', sa.Boolean(), nullable=True),
    sa.Column('read_time', sa.DateTime(), nullable=True),
    sa.Column('text', sa.String(length=500), nullable=True),
    sa.ForeignKeyConstraint(['recipient_id'], ['core.user.id'], ),
    sa.ForeignKeyConstraint(['sender_id'], ['core.user.id'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_table('report',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('org_id', sa.Integer(), nullable=True),
    sa.Column('year', sa.Integer(), nullable=True),
    sa.Column('quarter', sa.Integer(), nullable=True),
    sa.Column('user_id', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['org_id'], ['core.organization.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['core.user.id'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_table('version_report',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('begin_time', sa.DateTime(), nullable=True),
    sa.Column('change_time', sa.DateTime(), nullable=True),
    sa.Column('sent_time', sa.DateTime(), nullable=True),
    sa.Column('audit_time', sa.DateTime(), nullable=True),
    sa.Column('status', sa.String(length=20), nullable=True),
    sa.Column('hasNot', sa.Boolean(), nullable=True),
    sa.Column('report_id', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['report_id'], ['eresp.report.id'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_table('sections',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('id_version', sa.Integer(), nullable=True),
    sa.Column('id_product', sa.Integer(), nullable=True),
    sa.Column('code_product', sa.String(), nullable=True),
    sa.Column('section_number', sa.Integer(), nullable=True),
    sa.Column('Oked', sa.String(length=20), nullable=True),
    sa.Column('produced', sa.Numeric(scale=2), nullable=True),
    sa.Column('Consumed_Quota', sa.Numeric(scale=2), nullable=True),
    sa.Column('Consumed_Fact', sa.Numeric(scale=2), nullable=True),
    sa.Column('Consumed_Total_Quota', sa.Numeric(scale=2), nullable=True),
    sa.Column('Consumed_Total_Fact', sa.Numeric(scale=2), nullable=True),
    sa.Column('total_differents', sa.Numeric(scale=2), nullable=True),
    sa.Column('note', sa.String(length=200), nullable=True),
    sa.Column('sort_order', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['id_product'], ['eresp.DirProduct.id'], ),
    sa.ForeignKeyConstraint(['id_version'], ['eresp.version_report.id'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_table('ticket',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('begin_time', sa.DateTime(), nullable=True),
    sa.Column('luck', sa.Boolean(), nullable=True),
    sa.Column('note', sa.String(length=500), nullable=True),
    sa.Column('version_report_id', sa.Integer(), nullable=True),
    sa.Column('user_id', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['user_id'], ['core.user.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['version_report_id'], ['eresp.version_report.id'], ),
    sa.PrimaryKeyConstraint('id'),
    schema='eresp'
    )
    op.create_index(op.f('ix_ticket_user_id'), 'ticket', ['user_id'], unique=False, schema='eresp')
    # ### end Alembic commands ###


def downgrade():
    # Базовая ревизия: откат удалил бы все таблицы схемы вместе с данными.
    raise RuntimeError('Базовую ревизию не откатывают.')
