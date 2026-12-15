from sqlalchemy import inspect, select, text

from app import models  # noqa: F401  (registers ORM models with Base.metadata)
from app.core.config import get_settings
from app.database.base import Base
from app.database.session import SessionLocal, engine
from app.models.user import User


def _migrate_sqlite_schema() -> None:
    """Add columns introduced after the first release to existing SQLite DBs."""
    if engine.dialect.name != "sqlite":
        return
    inspector = inspect(engine)
    if "documents" not in inspector.get_table_names():
        return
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
    with engine.begin() as connection:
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


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    _migrate_sqlite_schema()

    with SessionLocal() as db:
        username = get_settings().default_username
        existing_user = db.scalar(select(User).where(User.username == username))
        if existing_user is None:
            db.add(User(username=username))
            db.commit()
