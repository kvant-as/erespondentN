"""Миграции схемы eresp (таблицы erespondentN). Схема core — flask core-db."""
from common_models.migrating import run_env

run_env('eresp')
