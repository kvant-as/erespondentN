"""eresp.message -> core.notifications

Сообщения пользователям переносятся в общую таблицу уведомлений
(core.notifications, нужна ревизия core_0002 — текст до 500 символов).
Записи без получателя (старые обращения к администратору) не переносятся.

Revision ID: eresp_0002
Revises: eresp_0001
Create Date: 2026-12-18 12:00:00

"""
from alembic import op
import sqlalchemy as sa


revision = 'eresp_0002'
down_revision = 'eresp_0001'
branch_labels = None
depends_on = None


def upgrade():
    width = op.get_bind().execute(sa.text(
        "SELECT character_maximum_length FROM information_schema.columns "
        "WHERE table_schema = 'core' AND table_name = 'notifications' "
        "AND column_name = 'message'")).scalar()
    if width is not None and width < 500:
        raise RuntimeError("Сначала примените миграции core (core_0002): "
                           "flask core-db upgrade или flask upgrade-all")

    op.execute("""
        INSERT INTO core.notifications (user_id, message, is_read, created_at)
        SELECT recipient_id, text, coalesce(is_read, false), create_time
        FROM eresp.message
        WHERE recipient_id IS NOT NULL AND coalesce(text, '') <> ''
        ORDER BY id
    """)
    op.drop_table('message', schema='eresp')


def downgrade():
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
    # Уведомления пользователей erespondentN возвращаются в message.
    op.execute("""
        INSERT INTO eresp.message (recipient_id, text, is_read, create_time, to_admin)
        SELECT n.user_id, n.message, n.is_read, n.created_at, false
        FROM core.notifications n
        JOIN core."user" u ON u.id = n.user_id
        JOIN core.applications a ON a.id = u.application_id
        WHERE lower(a.name) = 'erespondentn'
        ORDER BY n.id
    """)
    op.execute("""
        DELETE FROM core.notifications n
        USING core."user" u, core.applications a
        WHERE u.id = n.user_id AND a.id = u.application_id
          AND lower(a.name) = 'erespondentn'
    """)
