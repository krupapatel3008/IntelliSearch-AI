from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from app.database.init_db import _migrate_sqlite_schema


def test_graph_migration_is_additive_idempotent_and_preserves_rows(tmp_path):
    db_path = tmp_path / "previous-graph.db"
    engine = create_engine(f"sqlite:///{db_path}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE graph_entities ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id INTEGER NOT NULL, "
                "name VARCHAR(200) NOT NULL, "
                "normalized_name VARCHAR(200) NOT NULL, "
                "entity_type VARCHAR(32) NOT NULL, "
                "created_at DATETIME)"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE graph_relationships ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id INTEGER NOT NULL, "
                "source_entity_id VARCHAR(36) NOT NULL, "
                "target_entity_id VARCHAR(36) NOT NULL, "
                "relation VARCHAR(120) NOT NULL, "
                "created_at DATETIME)"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE graph_evidence ("
                "id VARCHAR(36) PRIMARY KEY, "
                "relationship_id VARCHAR(36) NOT NULL, "
                "document_id VARCHAR(36) NOT NULL, "
                "chunk_index INTEGER NOT NULL, "
                "page INTEGER, "
                "sentence TEXT NOT NULL)"
            )
        )
        connection.execute(
            text(
                "INSERT INTO graph_entities "
                "(id,user_id,name,normalized_name,entity_type) "
                "VALUES ('entity-1',1,'RAG','rag','technology')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO graph_relationships "
                "(id,user_id,source_entity_id,target_entity_id,relation) "
                "VALUES ('rel-1',1,'entity-1','entity-1','related_to')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO graph_evidence "
                "(id,relationship_id,document_id,chunk_index,sentence) "
                "VALUES ('ev-1','rel-1','doc-1',0,'RAG is a technology.')"
            )
        )

    _migrate_sqlite_schema(engine)
    _migrate_sqlite_schema(engine)

    inspector = inspect(engine)
    entity_columns = {row["name"] for row in inspector.get_columns("graph_entities")}
    relationship_columns = {
        row["name"] for row in inspector.get_columns("graph_relationships")
    }
    evidence_columns = {
        row["name"] for row in inspector.get_columns("graph_evidence")
    }
    assert {"aliases_json", "confidence", "extraction_method"} <= entity_columns
    assert {"confidence", "extraction_method"} <= relationship_columns
    assert {"chunk_id", "confidence", "extraction_method"} <= evidence_columns

    with engine.connect() as connection:
        assert connection.execute(
            text("SELECT name FROM graph_entities WHERE id='entity-1'")
        ).scalar_one() == "RAG"
        assert connection.execute(
            text("SELECT sentence FROM graph_evidence WHERE id='ev-1'")
        ).scalar_one() == "RAG is a technology."
        assert connection.execute(
            text("SELECT aliases_json FROM graph_entities WHERE id='entity-1'")
        ).scalar_one() is None
        assert connection.execute(
            text("SELECT confidence FROM graph_relationships WHERE id='rel-1'")
        ).scalar_one() is None
        assert connection.execute(
            text("SELECT chunk_id FROM graph_evidence WHERE id='ev-1'")
        ).scalar_one() is None
    engine.dispose()
