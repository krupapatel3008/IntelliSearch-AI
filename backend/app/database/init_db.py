from sqlalchemy import inspect, text

from app import models  # noqa: F401  (registers ORM models with Base.metadata)
from app.database.base import Base
from app.database.session import engine
from app.models.email_otp import EmailOtp


def _migrate_sqlite_email_otp_user_id(connection) -> None:
    table = EmailOtp.__table__
    old_table_name = "email_otps_before_pending_signup"
    for index in table.indexes:
        connection.exec_driver_sql(f'DROP INDEX IF EXISTS "{index.name}"')
    connection.exec_driver_sql(
        f"ALTER TABLE {table.name} RENAME TO {old_table_name}"
    )
    table.create(connection)
    columns = ", ".join(f'"{column.name}"' for column in table.columns)
    connection.exec_driver_sql(
        f"INSERT INTO {table.name} ({columns}) "
        f"SELECT {columns} FROM {old_table_name}"
    )
    connection.exec_driver_sql(f"DROP TABLE {old_table_name}")


def _migrate_sqlite_schema(target_engine=None) -> None:
    """Add authentication columns and legacy SQLite document columns."""
    migration_engine = target_engine or engine
    inspector = inspect(migration_engine)
    tables = set(inspector.get_table_names())
    with migration_engine.begin() as connection:
        if "users" in tables:
            user_columns = {
                column["name"] for column in inspector.get_columns("users")
            }
            if "password_hash" not in user_columns:
                connection.execute(
                    text("ALTER TABLE users ADD COLUMN password_hash VARCHAR(255)")
                )
            if "email" not in user_columns:
                connection.execute(
                    text("ALTER TABLE users ADD COLUMN email VARCHAR(254)")
                )
            if "email_verified" not in user_columns:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN email_verified "
                        "BOOLEAN NOT NULL DEFAULT FALSE"
                    )
                )
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email "
                    "ON users (email)"
                )
            )
        if "email_otps" in tables:
            otp_columns = {
                column["name"]: column
                for column in inspector.get_columns("email_otps")
            }
            user_id_column = otp_columns.get("user_id")
            if user_id_column is not None and not user_id_column["nullable"]:
                if migration_engine.dialect.name == "sqlite":
                    _migrate_sqlite_email_otp_user_id(connection)
                elif migration_engine.dialect.name == "postgresql":
                    connection.execute(
                        text(
                            "ALTER TABLE email_otps "
                            "ALTER COLUMN user_id DROP NOT NULL"
                        )
                    )
        if migration_engine.dialect.name != "sqlite":
            return

        if "documents" in tables:
            columns = {column["name"] for column in inspector.get_columns("documents")}
            additions = {
            "content_hash": "VARCHAR(64)",
            "error_message": "TEXT",
            "ocr_used": "BOOLEAN NOT NULL DEFAULT 0",
            "ocr_page_count": "INTEGER NOT NULL DEFAULT 0",
            "slide_count": "INTEGER",
            "ocr_status": "VARCHAR(20)",
            "ocr_confidence": "FLOAT",
            "extraction_method": "VARCHAR(32)",
            "original_path": "VARCHAR(512)",
            "source_url": "VARCHAR(2048)",
            "published_date": "VARCHAR(64)",
            "retrieved_at": "DATETIME",
            "graph_status": "VARCHAR(20) NOT NULL DEFAULT 'pending'",
            "graph_error": "TEXT",
            "graph_processed_at": "DATETIME",
            }
            for name, definition in additions.items():
                if name not in columns:
                    connection.execute(
                        text(f"ALTER TABLE documents ADD COLUMN {name} {definition}")
                    )
            connection.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_documents_content_hash "
                    "ON documents (content_hash)"
                )
            )

        graph_additions = {
            "graph_entities": {
                "aliases_json": "TEXT",
                "confidence": "FLOAT",
                "extraction_method": "VARCHAR(32)",
            },
            "graph_relationships": {
                "confidence": "FLOAT",
                "extraction_method": "VARCHAR(32)",
            },
            "graph_evidence": {
                "chunk_id": "VARCHAR(128)",
                "confidence": "FLOAT",
                "extraction_method": "VARCHAR(32)",
            },
        }
        for table_name, additions in graph_additions.items():
            if table_name not in tables:
                continue
            columns = {
                column["name"]
                for column in inspector.get_columns(table_name)
            }
            for name, definition in additions.items():
                if name not in columns:
                    connection.execute(
                        text(
                            f"ALTER TABLE {table_name} "
                            f"ADD COLUMN {name} {definition}"
                        )
                    )


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    _migrate_sqlite_schema()
