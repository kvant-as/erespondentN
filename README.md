# erespondentN

![Python](https://img.shields.io/badge/python-3.12-blue)
![Framework](https://img.shields.io/badge/framework-Flask-blue)
![Database](https://img.shields.io/badge/db-PostgreSQL-blue)

Web application for respondents' quarterly departmental reports "Information on
consumption rates and (or) marginal levels of consumption of fuel and energy
resources": filling in and checking reports, review and approval, messages,
admin panel.

[erespondentn.energoeffect.gov.by](https://erespondentn.energoeffect.gov.by/)

## Requirements

- Python 3.12
- PostgreSQL 17+
- [common-models](../common-models) and [eres-admin](../eres-admin) next to the app:

```
eres/
├─ common-models/
├─ eres-admin/
├─ erespondentN/
└─ enPlans/
```

## Install

```bash
python -m venv .venv
.venv\Scripts\activate          # Linux: source .venv/bin/activate
pip install -r requirements.txt # also installs ../eres-admin
pip install -e ../common-models
```

Settings are read from `website/.env`: the PostgreSQL connection
(`postrgeuser`, `postrgepass`, `postrgedbname`), `SECRET_KEY`, `PORT`, mail and
other service keys.

## Database

PostgreSQL database shared with enPlans. App tables are in the `eresp` schema
(models in `website/models.py`, migrations in `migrations/`); shared tables are
in the `core` schema (common-models).

```bash
flask --app main upgrade-all              # create / update: core, then eresp
flask --app main db migrate -m "..."      # after changing website/models.py
flask --app main db current               # current revision of eresp
```

More on schemas and migrations in the common-models README.

## Run

```bash
python main.py
```

## Layout

| Path | Contents |
|---|---|
| `website/models.py` | app models (`eresp` schema) |
| `website/routes/` | pages and API |
| `website/admin.py` | admin panel sections (eres-admin) |
| `website/templates/`, `website/static/` | templates, JS, CSS, images |
| `migrations/` | migration history of the `eresp` schema |

## License

Proprietary software, see [LICENSE](LICENSE).
